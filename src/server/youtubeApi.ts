import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const storageDir = resolve(process.cwd(), ".picksy-media");
const configPath = join(storageDir, "youtube-client.json");
const tokenPath = join(storageDir, "youtube-oauth.json");
const uploadLimit = 512 * 1024 * 1024;
const scopes = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
type ClientConfig = { clientId: string; clientSecret: string };
type OAuthToken = { access_token: string; refresh_token?: string; expires_at: number; token_type?: string; scope?: string };
let pendingState: { value: string; redirectUri: string; createdAt: number } | null = null;

async function ensureStorage() { await mkdir(storageDir, { recursive: true, mode: 0o700 }); }
async function readJson<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; } catch { return null; }
}
async function savePrivateJson(path: string, value: unknown) {
  await ensureStorage();
  const temp = path + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, path);
}
async function getConfig(): Promise<ClientConfig | null> {
  const config = await readJson<ClientConfig>(configPath);
  return config?.clientId && config?.clientSecret ? config : null;
}
function safeEqual(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function redirectFor(host: string) { return `http://${host}/api/youtube/oauth/callback`; }

export async function saveYoutubeClientConfig(input: unknown) {
  const data = input as Partial<ClientConfig>;
  const clientId = String(data?.clientId || "").trim();
  const clientSecret = String(data?.clientSecret || "").trim();
  if (!/^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error("Google OAuth Client ID 형식이 올바르지 않습니다.");
  }
  if (clientSecret.length < 12 || clientSecret.length > 300) throw new Error("Google OAuth Client Secret을 확인하세요.");
  await savePrivateJson(configPath, { clientId, clientSecret });
  return { configured: true };
}

export async function getYoutubeStatus() {
  const config = await getConfig();
  const token = await readJson<OAuthToken>(tokenPath);
  if (!config) return { configured: false, connected: false, channelTitle: "", channelId: "", message: "Google Cloud OAuth Client ID와 Secret을 먼저 등록하세요." };
  if (!token?.refresh_token) return { configured: true, connected: false, channelTitle: "", channelId: "", message: "Google 계정을 연결하세요." };
  try {
    const accessToken = await getAccessToken(config, token);
    const response = await fetch("https://youtube.googleapis.com/youtube/v3/channels?part=snippet%2Cid&mine=true", {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000)
    });
    const data = await response.json() as { items?: Array<{ id: string; snippet?: { title?: string } }>; error?: { message?: string } };
    if (!response.ok) throw new Error(data.error?.message || `YouTube API HTTP ${response.status}`);
    const channel = data.items?.[0];
    if (!channel) throw new Error("인증된 Google 계정에서 YouTube 채널을 찾지 못했습니다.");
    return { configured: true, connected: true, channelTitle: channel.snippet?.title || "YouTube channel", channelId: channel.id, message: "YouTube 채널 연결됨" };
  } catch (error) {
    return { configured: true, connected: false, channelTitle: "", channelId: "", message: error instanceof Error ? error.message : "YouTube 인증을 확인할 수 없습니다." };
  }
}

export async function beginYoutubeOAuth(host: string) {
  const config = await getConfig();
  if (!config) throw new Error("Google OAuth Client ID와 Secret을 먼저 저장하세요.");
  const redirectUri = redirectFor(host);
  pendingState = { value: randomBytes(32).toString("hex"), redirectUri, createdAt: Date.now() };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", pendingState.value);
  return url.toString();
}

export async function completeYoutubeOAuth(code: string, state: string, host: string) {
  const pending = pendingState;
  pendingState = null;
  if (!pending || Date.now() - pending.createdAt > 10 * 60 * 1000 || !safeEqual(state, pending.value)) {
    throw new Error("OAuth state가 만료되었거나 일치하지 않습니다. 다시 연결하세요.");
  }
  const config = await getConfig();
  if (!config) throw new Error("Google OAuth 설정을 찾을 수 없습니다.");
  const redirectUri = redirectFor(host);
  if (redirectUri !== pending.redirectUri) throw new Error("OAuth callback 주소가 시작 주소와 다릅니다.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string; scope?: string; error_description?: string };
  if (!response.ok || !data.access_token) throw new Error(data.error_description || "Google OAuth token 교환에 실패했습니다.");
  const previous = await readJson<OAuthToken>(tokenPath);
  const token: OAuthToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || previous?.refresh_token,
    expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
    token_type: data.token_type,
    scope: data.scope
  };
  if (!token.refresh_token) throw new Error("Refresh token을 받지 못했습니다. Google 계정 연결을 다시 시도하세요.");
  await savePrivateJson(tokenPath, token);
}

async function getAccessToken(config: ClientConfig, token: OAuthToken) {
  if (token.access_token && token.expires_at > Date.now() + 60_000) return token.access_token;
  if (!token.refresh_token) throw new Error("YouTube 계정 연결이 만료되었습니다. 다시 연결하세요.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: token.refresh_token, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json() as { access_token?: string; expires_in?: number; error_description?: string };
  if (!response.ok || !data.access_token) throw new Error(data.error_description || "YouTube access token 갱신에 실패했습니다.");
  const updated = { ...token, access_token: data.access_token, expires_at: Date.now() + Number(data.expires_in || 3600) * 1000 };
  await savePrivateJson(tokenPath, updated);
  return data.access_token;
}

export async function uploadYoutubeVideo(input: { filePath: string; title: string; description: string; tags?: string[]; privacyStatus?: string }) {
  const config = await getConfig();
  const token = await readJson<OAuthToken>(tokenPath);
  if (!config || !token?.refresh_token) throw new Error("YouTube 계정을 먼저 연결하세요.");
  const fileInfo = await stat(input.filePath);
  if (!fileInfo.size || fileInfo.size > uploadLimit) throw new Error("영상 파일은 1바이트 이상 512MB 이하여야 합니다.");
  const accessToken = await getAccessToken(config, token);
  const metadata = {
    snippet: {
      title: input.title.slice(0, 100),
      description: input.description.slice(0, 5000),
      tags: (input.tags || []).map(tag => tag.trim()).filter(Boolean).slice(0, 30),
      categoryId: "26",
      defaultLanguage: "en",
      defaultAudioLanguage: "en"
    },
    status: { privacyStatus: input.privacyStatus === "unlisted" ? "unlisted" : "private", selfDeclaredMadeForKids: false }
  };
  const init = await fetch("https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(fileInfo.size),
      "X-Upload-Content-Type": "video/mp4"
    },
    body: JSON.stringify(metadata), signal: AbortSignal.timeout(30000)
  });
  if (!init.ok) throw new Error(`YouTube 업로드 세션 생성 실패 (HTTP ${init.status}): ${(await init.text()).slice(0, 400)}`);
  const uploadUrl = init.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube가 업로드 세션 주소를 반환하지 않았습니다.");
  const { open } = await import("node:fs/promises");
  const handle = await open(input.filePath, "r");
  const chunkSize = 8 * 1024 * 1024;
  try {
    let offset = 0;
    while (offset < fileInfo.size) {
      const length = Math.min(chunkSize, fileInfo.size - offset);
      const chunk = Buffer.alloc(length);
      const read = await handle.read(chunk, 0, length, offset);
      if (read.bytesRead !== length) throw new Error("업로드할 영상 파일을 읽는 중 오류가 발생했습니다.");
      const end = offset + length - 1;
      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "video/mp4", "Content-Length": String(length), "Content-Range": `bytes ${offset}-${end}/${fileInfo.size}` },
        body: chunk, signal: AbortSignal.timeout(120000)
      });
      if (response.status === 308) { offset += length; continue; }
      if (!response.ok) throw new Error(`YouTube 영상 전송 실패 (HTTP ${response.status}): ${(await response.text()).slice(0, 400)}`);
      const result = await response.json() as { id?: string };
      if (!result.id) throw new Error("YouTube가 영상 ID를 반환하지 않았습니다.");
      return { videoId: result.id, url: `https://www.youtube.com/watch?v=${result.id}`, privacyStatus: metadata.status.privacyStatus };
    }
  } finally { await handle.close(); }
  throw new Error("YouTube 업로드가 완료되지 않았습니다.");
}

export async function removeYoutubeConnection() {
  const token = await readJson<OAuthToken>(tokenPath);
  await Promise.all([unlink(tokenPath).catch(() => undefined)]);
  if (token?.refresh_token) {
    const response = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: token.refresh_token }) });
    if (!response.ok) console.warn("[PICKSY] Google token revocation returned", response.status);
  }
}
