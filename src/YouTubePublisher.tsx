import { useEffect, useState } from "react";
import { ExternalLink, LoaderCircle, Youtube, ShieldCheck, Unplug } from "lucide-react";

type YoutubeStatus = { configured: boolean; connected: boolean; channelTitle?: string; channelId?: string; message?: string };
type Props = { videoUrl: string; title: string; productName: string; asin: string };
const trackingStorageKey = "picksy-amazon-tracking-id";
const defaultTrackingId = "betastore03-20";
const isValidTrackingId = (value: string) => /^[a-z0-9][a-z0-9-]*-20$/i.test(value.trim());

export default function YoutubePublisher({ videoUrl, title, productName, asin }: Props) {
  const [status, setStatus] = useState<YoutubeStatus>({ configured: false, connected: false, message: "YouTube 연결 상태 확인 중" });
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [trackingId, setTrackingId] = useState(() => {
    try { return localStorage.getItem(trackingStorageKey) || defaultTrackingId; } catch { return defaultTrackingId; }
  });
  const [uploadTitle, setUploadTitle] = useState(title);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [uploadedUrl, setUploadedUrl] = useState("");

  const normalizedAsin = asin.trim().toUpperCase();
  const normalizedTrackingId = trackingId.trim();
  const affiliateLink = /^[A-Z0-9]{10}$/.test(normalizedAsin) && isValidTrackingId(normalizedTrackingId)
    ? `https://www.amazon.com/dp/${normalizedAsin}?tag=${encodeURIComponent(normalizedTrackingId)}`
    : "";

  const refreshStatus = async (): Promise<YoutubeStatus | null> => {
    try {
      const response = await fetch("/api/youtube/status", { cache: "no-store" });
      const data = await response.json() as YoutubeStatus;
      setStatus(data);
      return data;
    } catch {
      setStatus(current => ({ ...current, message: "PICKSY 로컬 서버에 연결할 수 없습니다." }));
      return null;
    }
  };
  useEffect(() => { void refreshStatus(); }, []);
  useEffect(() => { setUploadTitle(title); }, [title]);
  useEffect(() => {
    try { localStorage.setItem(trackingStorageKey, normalizedTrackingId); } catch { /* local storage may be unavailable */ }
  }, [normalizedTrackingId]);
  useEffect(() => {
    setDescription(`A closer look at ${productName}.

Product link: ${affiliateLink || "[Valid ASIN and Amazon Tracking ID required]"}

As an Amazon Associate, I earn from qualifying purchases.

#AmazonFinds #KitchenGadgets #KitchenEssentials #Shorts`);
  }, [productName, normalizedAsin, affiliateLink]);

  const saveConfig = async () => {
    setSaving(true); setMessage("");
    try {
      const response = await fetch("/api/youtube/config", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret })
      });
      const data = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error || "OAuth 설정 저장 실패");
      setClientSecret("");
      setMessage(data.message || "OAuth 설정 저장 완료");
      await refreshStatus();
    } catch (error) { setMessage(error instanceof Error ? error.message : "OAuth 설정 저장 실패"); }
    finally { setSaving(false); }
  };

  const connect = () => {
    setConnecting(true); setMessage("");
    const popup = window.open("/api/youtube/connect", "picksy-youtube-oauth", "width=620,height=760");
    if (!popup) {
      setConnecting(false);
      setMessage("팝업이 차단되었습니다. 브라우저에서 PICKSY 팝업을 허용하세요.");
      return;
    }
    let attempts = 0;
    const timer = window.setInterval(async () => {
      attempts += 1;
      const latest = await refreshStatus();
      if (latest?.connected) {
        window.clearInterval(timer);
        setConnecting(false);
        setMessage("YouTube 채널 연결이 완료되었습니다.");
      } else if (attempts >= 40) {
        window.clearInterval(timer);
        setConnecting(false);
        setMessage("인증 대기 시간이 끝났습니다. Google 인증 창을 확인한 뒤 다시 상태를 확인하세요.");
      }
    }, 2000);
  };

  const upload = async () => {
    if (!videoUrl || !status.connected || uploading) return;
    if (!affiliateLink) {
      setMessage("유효한 10자리 ASIN과 Amazon Tracking ID를 확인하세요.");
      return;
    }
    if (!uploadTitle.trim() || !description.trim()) { setMessage("영상 제목과 설명을 확인하세요."); return; }
    if (!description.includes(affiliateLink)) { setMessage("영상 설명에서 자동 생성된 상품 제휴 링크가 삭제되거나 변경되었습니다. 설명을 다시 확인하세요."); return; }
    setUploading(true); setMessage("YouTube에 비공개 업로드 중입니다. 영상 크기에 따라 시간이 걸릴 수 있습니다."); setUploadedUrl("");
    try {
      const videoResponse = await fetch(videoUrl);
      if (!videoResponse.ok) throw new Error("완성된 MP4를 읽을 수 없습니다. 영상을 다시 렌더링하세요.");
      const blob = await videoResponse.blob();
      if (!blob.size) throw new Error("MP4 파일이 비어 있습니다.");
      const metadata = {
        title: uploadTitle.trim(),
        description,
        tags: ["Amazon Finds", "Kitchen Gadgets", "Kitchen Essentials", "Product Review", "Shorts"],
        privacyStatus: "private"
      };
      const response = await fetch("/api/youtube/upload", {
        method: "POST",
        headers: { "Content-Type": "video/mp4", "X-Picksy-Metadata": encodeURIComponent(JSON.stringify(metadata)) },
        body: blob
      });
      const data = await response.json() as { url?: string; error?: string; videoId?: string };
      if (!response.ok || !data.url) throw new Error(data.error || "YouTube 업로드에 실패했습니다.");
      setUploadedUrl(data.url);
      setMessage("업로드 완료 · 비공개 상태로 저장했습니다. YouTube Studio에서 처리 상태를 확인하세요.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "YouTube 업로드 실패"); }
    finally { setUploading(false); }
  };

  const disconnect = async () => {
    if (!window.confirm("PICKSY에 저장된 YouTube 인증을 해제할까요?")) return;
    await fetch("/api/youtube/disconnect", { method: "POST" });
    await refreshStatus();
    setMessage("YouTube 인증을 해제했습니다.");
  };

  return <section className="planner-panel youtube-publish-panel">
    <div className="planner-panel-head"><div><span>04 · YOUTUBE PUBLISHING</span><h2>YouTube API upload</h2></div><Youtube size={19}/></div>
    <p className="render-note">완성된 MP4를 YouTube Data API로 직접 올립니다. 기본 공개 상태는 비공개이며, 공개 전 YouTube Studio에서 최종 확인하세요.</p>
    <div className="scene-generation-done" role="status">
      <b>{status.connected ? "연결됨 · " + (status.channelTitle || "YouTube channel") : status.configured ? "Google 계정 인증 필요" : "Google Cloud OAuth 설정 필요"}</b>
      <p>{status.message}</p>
      {status.channelId && <small>Channel ID: {status.channelId}</small>}
    </div>
    {!status.configured && <div className="youtube-setup-fields">
      <p><b>최초 1회 설정</b> · Google Cloud Console에서 YouTube Data API v3를 활성화하고 OAuth 동의 화면을 설정한 뒤 OAuth Client ID를 만드세요. 앱 유형은 Web application입니다. 테스트 상태라면 본인 Google 계정을 Test users에 추가하세요. 승인된 리디렉션 URI는 아래 주소입니다.</p>
      <code>http://127.0.0.1:5173/api/youtube/oauth/callback</code>
      <label>OAuth Client ID<input value={clientId} onChange={event => setClientId(event.target.value)} placeholder="123456789-xxxxx.apps.googleusercontent.com" autoComplete="off"/></label>
      <label>OAuth Client Secret<input type="password" value={clientSecret} onChange={event => setClientSecret(event.target.value)} placeholder="Google Cloud에서 발급한 Client Secret" autoComplete="new-password"/></label>
      <button className="secondary" type="button" disabled={saving || !clientId.trim() || !clientSecret.trim()} onClick={saveConfig}>{saving ? "Saving..." : "Save OAuth settings"}</button>
    </div>}
    {status.configured && !status.connected && <button className="primary" type="button" disabled={connecting} onClick={connect}><ShieldCheck size={15}/>{connecting ? "Waiting for Google authorization..." : "Connect Google / YouTube account"}</button>}
    {status.connected && <div className="youtube-setup-fields">
      <label>Amazon Associates Tracking ID<input value={trackingId} onChange={event => setTrackingId(event.target.value)} placeholder="yourstore-20" autoComplete="off"/></label>
      <p className="render-note">Tracking ID는 이 브라우저에 저장되며 다음 상품에도 자동 적용됩니다. 현재 상품 ASIN: {normalizedAsin || "없음"}</p>
      <label>Automatically generated Amazon product link<input type="url" value={affiliateLink} readOnly placeholder="유효한 ASIN과 Tracking ID가 필요합니다."/></label>
      <label>YouTube title<input value={uploadTitle} onChange={event => setUploadTitle(event.target.value)} maxLength={100}/></label>
      <label>Video description<textarea value={description} onChange={event => setDescription(event.target.value)} rows={6}/></label>
      <div className="render-note">Category: Howto &amp; Style · Language: English · Visibility: Private · Made for kids: No</div>
      <button className="primary" type="button" disabled={!videoUrl || !affiliateLink || uploading} onClick={upload}><Youtube size={15}/>{uploading ? "Uploading to YouTube..." : "Upload MP4 as Private"}</button>
      <button className="secondary" type="button" onClick={disconnect}><Unplug size={15}/> Disconnect account</button>
    </div>}
    {uploading && <div className="planner-loading"><LoaderCircle size={16}/> YouTube resumable upload in progress… Keep PICKSY running until it finishes.</div>}
    {message && <div className="planner-error" role="status">{message}</div>}
    {uploadedUrl && <a className="secondary" href={uploadedUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open uploaded YouTube video</a>}
    {videoUrl ? null : <p className="render-note">먼저 위에서 MP4를 렌더링하면 업로드할 수 있습니다.</p>}
  </section>;
}
