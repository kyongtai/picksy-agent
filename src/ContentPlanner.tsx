import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, FileText, RotateCcw, Save, WandSparkles, LoaderCircle, Sparkles, Clapperboard, Download } from "lucide-react";
import type { ProductCandidate } from "./types";
import YoutubePublisher from "./YouTubePublisher";

type Scene = { time: string; visual: string; narration: string; onScreen: string };
type Plan = { title: string; hook: string; script: string; scenes: Scene[]; updatedAt: string };
type Props = { products: ProductCandidate[] };

const storageKey = "picksy-content-plans";
const variationStorageKey = "picksy-content-variations";
type VariationKey = "A" | "B" | "C";
const variationLabels: Record<VariationKey, string> = { A: "Relatable", B: "Practical", C: "Buying angle" };
type WanProgressState = { step: number; max: number; percent: number; status: string; node?: string; error?: string };
type ComfyUiStatus = { status: "checking" | "starting" | "ready" | "stopped" | "error"; url: string; managedByPicksy: boolean; message: string };
const wanRecoveryKey = "picksy-wan-active-job";
const wanScenesKey = (productId: string) => "picksy-wan-scenes:" + productId;
const wanBatchKey = (productId: string) => "picksy-wan-batch:" + productId;
type WanRecovery = { jobId: string; mode: "batch" | "test"; productId: string; sceneNumber: number; startedAt: string };
async function requestWanSceneVideo(payload: Record<string, unknown>, onProgress: (progress: WanProgressState) => void, recovery: Omit<WanRecovery, "jobId" | "startedAt">) {
  const jobId = crypto.randomUUID();
  const savedJob: WanRecovery = { ...recovery, jobId, startedAt: new Date().toISOString() };
  localStorage.setItem(wanRecoveryKey, JSON.stringify(savedJob));
  let requestDone = false;
  const request = fetch("/api/generate-scene-video", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, jobId }) }).finally(() => { requestDone = true; });
  while (!requestDone) {
    try {
      const response = await fetch("/api/wan-progress/" + encodeURIComponent(jobId), { cache: "no-store" });
      if (response.ok) onProgress(await response.json() as WanProgressState);
    } catch { /* keep waiting */ }
    if (!requestDone) await new Promise(resolve => window.setTimeout(resolve, 1000));
  }
  return request;
}
function starterPlan(product: ProductCandidate): Plan {
  const name = product.name.trim() || "[Product name]";
  const category = product.category.trim() || "everyday product";
  return {
    title: name + " | A better way to handle an everyday frustration",
    hook: "Still dealing with the usual frustrations of " + category + "?",
    script: [
      "Still dealing with the usual frustrations of " + category + "?",
      "Some basic options can make everyday use more frustrating than it needs to be.",
      "A better choice should address that specific problem with a useful, documented feature.",
      "[VERIFY PRODUCT DETAIL: connect one sourced advantage of " + name + " to the problem.]",
      "Use this instead. Find the product link on our channel profile."
    ].join("\n\n"),
    scenes: [
      { time: "0–4s", visual: "Generic category-related everyday frustration; no branded or linked product shown.", narration: "Still dealing with the usual frustrations of " + category + "?", onScreen: "A common frustration?" },
      { time: "4–9s", visual: "Illustrative close-up of a generic basic option causing the stated inconvenience.", narration: "Some basic options can make everyday use more frustrating than it needs to be.", onScreen: "The usual trade-off" },
      { time: "9–15s", visual: "Show the practical buying criterion that would solve this category-level problem.", narration: "A better choice should address that specific problem with a useful feature.", onScreen: "Look for a better feature" },
      { time: "15–24s", visual: "Generic lifestyle scene that communicates the documented benefit; do not depict the linked item.", narration: "[VERIFY PRODUCT DETAIL: explain one sourced advantage and how it addresses the problem.]", onScreen: "[Verified advantage]" },
      { time: "24–30s", visual: "Clean category-themed end card; no product image or brand imitation.", narration: "Use this instead. Find the product link on our channel profile.", onScreen: "Link in Profile · #ad" }
    ],
    updatedAt: new Date().toISOString()
  };
}

export default function ContentPlanner({ products }: Props) {
  const eligible = useMemo(() => products.filter(p => p.status === "Shortlisted"), [products]);
  const [productId, setProductId] = useState(eligible[0]?.id ?? "");
  const product = eligible.find(p => p.id === productId) ?? eligible[0];
  const [plans] = useState<Record<string, Plan>>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { return {}; }
  });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [activeVariation, setActiveVariation] = useState<VariationKey>("A");
  const [variationPlans, setVariationPlans] = useState<Record<string, Plan>>(() => {
    try { return JSON.parse(localStorage.getItem(variationStorageKey) || "{}"); } catch { return {}; }
  });
  const [saved, setSaved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const generationAbortRef = useRef<AbortController | null>(null);
  const [generationError, setGenerationError] = useState("");
  const [generationProgress, setGenerationProgress] = useState({ stage: "대기 중", detail: "", status: "idle" as string });
  const [generationElapsed, setGenerationElapsed] = useState(0);
  const [generatedModel, setGeneratedModel] = useState("");
  const [generationWarning, setGenerationWarning] = useState("");
  const [rendering, setRendering] = useState(false);
  const [generatingVeo, setGeneratingVeo] = useState(false);
  const [veoVideoIds, setVeoVideoIds] = useState<string[]>([]);
  const [veoError, setVeoError] = useState("");
  const [renderError, setRenderError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [sceneImages, setSceneImages] = useState<Array<string | null>>([null, null, null, null, null]);
  const [sceneVideoIds, setSceneVideoIds] = useState<Array<string | null>>([null, null, null, null, null]);
  const [generatingWanVideos, setGeneratingWanVideos] = useState(false);
  const [wanBatchId, setWanBatchId] = useState("");
  const [wanVideoProgress, setWanVideoProgress] = useState(0);
  const [wanVideoScene, setWanVideoScene] = useState(0);
  const [wanStepProgress, setWanStepProgress] = useState<WanProgressState>({ step: 0, max: 20, percent: 0, status: "idle" });
  const [comfyUiStatus, setComfyUiStatus] = useState<ComfyUiStatus>({ status: "checking", url: "http://127.0.0.1:8188", managedByPicksy: false, message: "ComfyUI 상태 확인 중" });
  const [wanVideoError, setWanVideoError] = useState("");
  const [wanBatchStatus, setWanBatchStatus] = useState("대기 중");
  const [wanTestVideoUrl, setWanTestVideoUrl] = useState("");
  const [generatingWanTest, setGeneratingWanTest] = useState(false);
  const [generatingImages, setGeneratingImages] = useState(false);
  const [imageGenerationError, setImageGenerationError] = useState("");
  const [imageGenerationProgress, setImageGenerationProgress] = useState(0);
  const [imageGenerationScene, setImageGenerationScene] = useState(0);
  const [conceptOpen, setConceptOpen] = useState(false);
  const [storyboardOpen, setStoryboardOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const refreshComfyUi = async () => {
      try {
        const response = await fetch("/api/comfyui/status", { cache: "no-store" });
        const status = await response.json() as ComfyUiStatus;
        if (active) setComfyUiStatus(status);
      } catch {
        if (active) setComfyUiStatus(current => ({ ...current, status: "error", message: "PICKSY 서버에서 ComfyUI 상태를 확인할 수 없습니다." }));
      }
    };
    void refreshComfyUi();
    const timer = window.setInterval(refreshComfyUi, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!product) { setPlan(null); return; }
    setProductId(product.id);
    const variationKey = product.id + ":" + activeVariation;
    const restoredPlan = variationPlans[variationKey] ?? (activeVariation === "A" ? plans[product.id] : undefined);
    setPlan(restoredPlan ?? starterPlan(product));
    setSaved(Boolean(restoredPlan));
    setGenerationError("");
    setGeneratedModel("");
    setGenerationWarning("");
    setRenderError("");
    setVideoUrl("");
    setVeoVideoIds([]);
    setVeoError("");
    setSceneImages([null, null, null, null, null]);
    try {
      const restored = JSON.parse(localStorage.getItem(wanScenesKey(product.id + ":" + activeVariation)) || "null") as Array<string | null> | null;
      const restoredIds = Array.isArray(restored) && restored.length === 5 ? restored : [null, null, null, null, null];
      setSceneVideoIds(restoredIds);
      const restoredCount = restoredIds.filter(Boolean).length;
      setWanBatchStatus(restoredCount === 5 ? "전체 5개 장면 생성 및 저장 완료" : restoredCount > 0 ? restoredCount + "/5개 장면 저장됨 · 남은 장면 이어서 생성 가능" : "대기 중");
      setWanBatchId(localStorage.getItem(wanBatchKey(product.id + ":" + activeVariation)) || "");
    } catch { setSceneVideoIds([null, null, null, null, null]); setWanBatchId(""); }
    setImageGenerationProgress(0);
    setWanVideoProgress(0);
    setWanTestVideoUrl("");
  }, [product?.id, activeVariation]);

  useEffect(() => {
    let recovery: WanRecovery | null = null;
    try { recovery = JSON.parse(localStorage.getItem(wanRecoveryKey) || "null") as WanRecovery | null; } catch { recovery = null; }
    if (!recovery || recovery.productId !== (product ? product.id + ":" + activeVariation : "") || !/^[0-9a-f-]{36}$/i.test(recovery.jobId)) return;
    let stopped = false;
    let missingProgressCount = 0;
    setWanStepProgress({ step: 0, max: 20, percent: 0, status: "queued" });
    if (recovery.mode === "batch") {
      setGeneratingWanVideos(true);
      setWanVideoScene(recovery.sceneNumber);
    } else setGeneratingWanTest(true);
    const poll = async () => {
      if (stopped) return;
      try {
        const response = await fetch("/api/wan-progress/" + encodeURIComponent(recovery!.jobId), { cache: "no-store" });
        if (response.status === 404) {
          missingProgressCount += 1;
          if (missingProgressCount >= 10) {
            stopped = true;
            setWanVideoError("저장된 작업 기록을 찾을 수 없습니다. ComfyUI/PICKSY 서버가 재시작되었거나 작업 기록이 유실됐을 수 있습니다.");
            setWanBatchStatus("작업 기록 없음 · 저장된 장면은 유지됩니다");
            localStorage.removeItem(wanRecoveryKey);
            setGeneratingWanVideos(false);
            setGeneratingWanTest(false);
            setWanVideoScene(0);
          }
          return;
        }
        if (!response.ok) return;
        missingProgressCount = 0;
        const progress = await response.json() as WanProgressState & { mediaId?: string; extension?: string; sceneNumber?: number };
        if (stopped) return;
        setWanStepProgress(progress);
        if (progress.status === "completed" && progress.mediaId) {
          stopped = true;
          if (recovery!.mode === "batch") {
            const restoredScenes = (() => {
              try {
                const value = JSON.parse(localStorage.getItem(wanScenesKey(recovery!.productId)) || "null");
                return Array.isArray(value) && value.length === 5 ? value as Array<string | null> : [null, null, null, null, null];
              } catch { return [null, null, null, null, null]; }
            })();
            restoredScenes[(progress.sceneNumber || recovery!.sceneNumber) - 1] = progress.mediaId;
            localStorage.setItem(wanScenesKey(recovery!.productId), JSON.stringify(restoredScenes));
            setSceneVideoIds(restoredScenes);
            setWanVideoProgress(current => Math.max(current, progress.sceneNumber || recovery!.sceneNumber));
            const savedCount = restoredScenes.filter(Boolean).length;
            setWanBatchStatus(savedCount === 5 ? "전체 5개 장면 생성 및 저장 완료" : "Scene " + (progress.sceneNumber || recovery!.sceneNumber) + " 저장 확인 · " + savedCount + "/5개 · 남은 장면 이어서 생성 가능");
          } else {
            setWanTestVideoUrl("/api/wan-scene-video/" + encodeURIComponent(progress.mediaId));
          }
          localStorage.removeItem(wanRecoveryKey);
          setGeneratingWanVideos(false);
          setGeneratingWanTest(false);
          setWanVideoScene(0);
          return;
        }
        if (progress.status === "error" || progress.status === "interrupted") {
          stopped = true;
          setWanVideoError(progress.error || "Wan 2.2 generation failed while the page was away.");
          setWanBatchStatus("중단 또는 실패 · " + (progress.error || "오류 원인 확인 필요"));
          localStorage.removeItem(wanRecoveryKey);
          setGeneratingWanVideos(false);
          setGeneratingWanTest(false);
          setWanVideoScene(0);
        }
      } catch { /* retry while the local ComfyUI job is running */ }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [product?.id, activeVariation]);

  useEffect(() => () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);

  useEffect(() => {
    if (!wanBatchId || !product || localStorage.getItem(wanBatchKey(product.id + ":" + activeVariation)) !== wanBatchId) return;
    let active = true;
    const pollBatch = async () => {
      try {
        const response = await fetch("/api/wan-batch?id=" + encodeURIComponent(wanBatchId), { cache: "no-store" });
        if (!response.ok) return;
        const batch = await response.json() as { status: string; mediaIds?: Array<string | null>; currentScene?: number; currentProgress?: WanProgressState; error?: string };
        if (!active) return;
        const ids = Array.isArray(batch.mediaIds) && batch.mediaIds.length === 5 ? batch.mediaIds : [null, null, null, null, null];
        localStorage.setItem(wanScenesKey(product.id + ":" + activeVariation), JSON.stringify(ids));
        setSceneVideoIds(ids);
        setWanVideoProgress(ids.filter(Boolean).length);
        setWanVideoScene(batch.currentScene || ids.findIndex(id => !id) + 1 || 0);
        if (batch.currentProgress) setWanStepProgress(batch.currentProgress);
        if (batch.status === "completed") {
          setGeneratingWanVideos(false);
          setWanBatchStatus("전체 5개 장면 생성 및 저장 완료");
          setWanStepProgress({ step: 20, max: 20, percent: 100, status: "completed" });
          setWanVideoError("");
        } else if (batch.status === "error") {
          setGeneratingWanVideos(false);
          setWanBatchStatus("중단됨 · " + ids.filter(Boolean).length + "/5개 저장 · 재개 가능");
          setWanStepProgress({ ...((batch.currentProgress || wanStepProgress)), status: "error", error: batch.error });
          setWanVideoError(batch.error || "Wan generation stopped. Retry to continue missing scenes.");
        } else {
          setGeneratingWanVideos(true);
          setWanBatchStatus("서버에서 장면 " + (batch.currentScene || "대기") + "/5 생성 중 · " + ids.filter(Boolean).length + "/5 저장 완료");
        }
      } catch { /* retry on next poll */ }
    };
    void pollBatch();
    const timer = window.setInterval(() => { void pollBatch(); }, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [wanBatchId, product?.id, activeVariation]);

  const update = (patch: Partial<Plan>) => {
    setPlan(current => current ? { ...current, ...patch } : current);
    setSaved(false);
    setVideoUrl("");
    setVeoVideoIds([]);
    setVeoError("");
    setRenderError("");
    setSceneImages([null, null, null, null, null]);
    setSceneVideoIds([null, null, null, null, null]);
    if (product) localStorage.removeItem(wanScenesKey(product.id + ":" + activeVariation));
    setImageGenerationProgress(0);
    setWanVideoProgress(0);
    setImageGenerationError("");
    setWanVideoError("");
    setWanTestVideoUrl("");
  };
  const save = () => {
    if (!product || !plan) return;
    const next = { ...variationPlans, [product.id + ":" + activeVariation]: { ...plan, updatedAt: new Date().toISOString() } };
    setVariationPlans(next);
    localStorage.setItem(variationStorageKey, JSON.stringify(next));
    setSaved(true);
  };
  const reset = () => {
    if (product) {
      setPlan(starterPlan(product));
      setVariationPlans(current => {
        const next = { ...current };
        delete next[product.id + ":" + activeVariation];
        localStorage.setItem(variationStorageKey, JSON.stringify(next));
        return next;
      });
      setSaved(false);
      setGenerationError("");
      setGeneratedModel("");
      setGenerationWarning("");
      setRenderError("");
      setVideoUrl("");
      setVeoVideoIds([]);
      setVeoError("");
      setSceneImages([null, null, null, null, null]);
      setSceneVideoIds([null, null, null, null, null]);
      localStorage.removeItem(wanScenesKey(product.id + ":" + activeVariation));
      localStorage.removeItem(wanBatchKey(product.id + ":" + activeVariation));
      setWanBatchId("");
      setImageGenerationProgress(0);
      setWanVideoProgress(0);
      setImageGenerationError("");
      setWanVideoError("");
      setWanTestVideoUrl("");
    }
  };
  const copyScript = async () => {
    if (plan) await navigator.clipboard.writeText(plan.script);
  };
  const generate = async () => {
    if (!product || generating) return;
    setGenerating(true);
    setGenerationError("");
    setGenerationProgress({ stage: "요청 준비", detail: "상품 정보와 검증 내용을 AI에 전달합니다.", status: "running" });
    setGenerationElapsed(0);
    const controller = new AbortController();
    generationAbortRef.current = controller;
    const requestId = crypto.randomUUID();
    const progressTimer = window.setInterval(async () => {
      try {
        const progressResponse = await fetch("/api/generate-script-progress?id=" + encodeURIComponent(requestId), { cache: "no-store" });
        if (progressResponse.ok) {
          const progress = await progressResponse.json() as { stage?: string; detail?: string; status?: string };
          setGenerationProgress({ stage: progress.stage || "AI 처리 중", detail: progress.detail || "", status: progress.status || "running" });
        }
      } catch { /* keep the generation request alive; next poll will retry */ }
    }, 800);
    const elapsedTimer = window.setInterval(() => setGenerationElapsed(value => value + 1), 1000);
    setGeneratedModel("");
    setGenerationWarning("");
    try {
      const models: string[] = [];
      let firstGenerated: Plan | null = null;
      let lastWarning = "";
      for (const variation of ["A", "B", "C"] as VariationKey[]) {
        const ordinal = variation === "A" ? 1 : variation === "B" ? 2 : 3;
        setGenerationProgress({ stage: "Variation " + variation + " · AI 기획 생성", detail: "Problem → Solution 베리에이션 " + variation + " 생성 중 (" + ordinal + "/3)", status: "running" });
        const response = await fetch("/api/generate-script", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId, variation,
            name: product.name, category: product.category, asin: product.asin, url: product.url,
            notes: product.notes, verification: product.verification
          }),
          signal: controller.signal
        });
        const responseText = await response.text();
        let data: { error?: string; detail?: string; plan?: Omit<Plan, "updatedAt">; model?: string; warning?: string };
        try {
          data = responseText.trim() ? JSON.parse(responseText) as typeof data : { error: "The server returned an empty response (HTTP " + response.status + ")." };
        } catch {
          data = { error: "The server returned an invalid response (HTTP " + response.status + ").", detail: responseText.slice(0, 300) };
        }
        if (!response.ok || !data.plan) {
          const detail = data.detail ? " — " + data.detail : "";
          throw new Error("Variation " + variation + ": " + (data.error || "AI generation failed.") + detail);
        }
        const key = product.id + ":" + variation;
        const generatedPlan: Plan = { ...data.plan, updatedAt: new Date().toISOString() };
        setVariationPlans(current => {
          const next = { ...current, [key]: generatedPlan };
          localStorage.setItem(variationStorageKey, JSON.stringify(next));
          return next;
        });
        localStorage.removeItem(wanScenesKey(key));
        localStorage.removeItem(wanBatchKey(key));
        models.push(data.model || "OpenRouter free model");
        if (data.warning) lastWarning = data.warning;
        if (variation === "A") {
          firstGenerated = generatedPlan;
          setActiveVariation("A");
          setPlan(generatedPlan);
          setSaved(false);
        }
      }
      if (firstGenerated) {
        setActiveVariation("A");
        setPlan(firstGenerated);
        setSaved(false);
        setVideoUrl("");
        setRenderError("");
        setSceneImages([null, null, null, null, null]);
        setSceneVideoIds([null, null, null, null, null]);
        setWanBatchId("");
        setWanVideoProgress(0);
        setWanVideoError("");
      }
      setGeneratedModel(models.join(" · "));
      setGenerationWarning(lastWarning);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        setGenerationError("");
        setGenerationProgress({ stage: "작업 중단됨", detail: "현재 베리에이션 생성을 중단했습니다. 이미 생성된 기획안은 보존됩니다.", status: "cancelled" });
      } else {
        const message = error instanceof Error ? error.message : "AI generation failed. Please try again.";
        setGenerationError(message);
        setGenerationProgress({ stage: "기획 생성 실패", detail: message, status: "error" });
      }
    } finally {
      generationAbortRef.current = null;
      window.clearInterval(progressTimer);
      window.clearInterval(elapsedTimer);
      setGenerating(false);
      setGenerationProgress(current => current.status === "error" ? current : { stage: "완료", detail: "AI 기획 요청 처리가 끝났습니다.", status: "completed" });
    }
  };
  const generateSceneImages = async () => {
    if (!product || !plan || !saved || generatingImages || plan.scenes.length !== 5) return;
    setGeneratingImages(true);
    setImageGenerationError("");
    setImageGenerationProgress(0);
    setImageGenerationScene(1);
    setSceneImages([null, null, null, null, null]);
    setVideoUrl("");
    try {
      const generated: Array<string | null> = [null, null, null, null, null];
      for (let i = 0; i < 5; i++) {
        setImageGenerationScene(i + 1);
        const response = await fetch("/api/generate-scene-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productName: product.name, category: product.category, sceneNumber: i + 1, scene: plan.scenes[i] })
        });
        const responseText = await response.text();
        let data: { image?: string; error?: string; detail?: string };
        try { data = JSON.parse(responseText) as typeof data; }
        catch { data = { error: "The image generator returned an invalid response." }; }
        if (!response.ok || !data.image) throw new Error(`Scene ${i + 1}: ${data.detail || data.error || "Image generation failed."}`);
        const compressed = await new Promise<string>((resolve, reject) => {
          const image = new Image();
          image.onload = () => {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 900 / image.width);
            canvas.width = Math.round(image.width * scale);
            canvas.height = Math.round(image.height * scale);
            const context = canvas.getContext("2d");
            if (!context) { reject(new Error("Could not prepare generated image.")); return; }
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/jpeg", 0.82));
          };
          image.onerror = () => reject(new Error("Could not process generated scene image."));
          image.src = data.image!;
        });
        generated[i] = compressed;
        setSceneImages([...generated]);
        setImageGenerationProgress(i + 1);
      }
    } catch (error) {
      setImageGenerationError(error instanceof Error ? error.message : "Scene image generation failed.");
    } finally {
      setGeneratingImages(false);
      setImageGenerationScene(0);
    }
  };
  const generateWanVideos = async () => {
    if (!product || !plan || !saved || generatingWanVideos || plan.scenes.length !== 5) return;
    setGeneratingWanVideos(true);
    setWanVideoError("");
    setWanBatchStatus("서버 작업 대기열에 등록 중");
    setWanVideoProgress(sceneVideoIds.filter(Boolean).length);
    setWanVideoScene(sceneVideoIds.findIndex(id => !id) + 1 || 1);
    setVideoUrl("");
    try {
      // Always create a fresh batch record. Reuse partial scene files only when
      // continuing an incomplete set; a completed 5/5 set must start from zero.
      const hasCompleteSet = sceneVideoIds.length === 5 && sceneVideoIds.every(Boolean);
      const existingMediaIds = hasCompleteSet ? [null, null, null, null, null] : sceneVideoIds;
      const response = await fetch("/api/wan-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id + ":" + activeVariation,
          productName: product.name,
          category: product.category,
          scenes: plan.scenes,
          existingMediaIds
        })
      });
      const data = await response.json() as { id?: string; error?: string };
      if (!response.ok || !data.id) throw new Error(data.error || "서버 작업 대기열 등록에 실패했습니다.");
      localStorage.setItem(wanBatchKey(product.id + ":" + activeVariation), data.id);
      setWanBatchId(data.id);
      setWanBatchStatus("서버가 5개 장면을 순차 생성합니다. 사이트를 닫아도 작업은 계속됩니다.");
    } catch (error) {
      setGeneratingWanVideos(false);
      setWanVideoError(error instanceof Error ? error.message : "Wan batch could not be started.");
      setWanBatchStatus("작업 등록 실패");
    }
  };
  const generateWanTestVideo = async () => {
    if (!product || !plan || !saved || generatingWanTest || generatingWanVideos || generatingImages || rendering || !plan.scenes[0]) return;
    setGeneratingWanTest(true);
    setWanVideoError("");
    setWanTestVideoUrl("");
    try {
      setWanStepProgress({ step: 0, max: 20, percent: 0, status: "queued" });
      const response = await requestWanSceneVideo({ productName: product.name, category: product.category, sceneNumber: 1, scene: plan.scenes[0] }, setWanStepProgress, { mode: "test", productId: product.id + ":" + activeVariation, sceneNumber: 1 });
      const responseText = await response.text();
      let data: { mediaId?: string; extension?: string; error?: string; detail?: string };
      try { data = JSON.parse(responseText) as typeof data; }
      catch { data = { error: "Wan 2.2 returned an invalid response." }; }
      if (!response.ok || !data.mediaId) throw new Error(data.detail || data.error || "Wan 2.2 test generation failed.");
      localStorage.removeItem(wanRecoveryKey);
      setWanTestVideoUrl("/api/wan-scene-video/" + encodeURIComponent(data.mediaId));
    } catch (error) {
      setWanVideoError(error instanceof Error ? error.message : "Wan 2.2 test generation failed.");
      localStorage.removeItem(wanRecoveryKey);
    } finally {
      setGeneratingWanTest(false);
    }
  };
  const generateVeoTest = async () => {
    if (!product || !plan || !saved || generatingVeo || rendering) return;
    setGeneratingVeo(true);
    setVeoError("");
    setVeoVideoIds([]);
    setVideoUrl("");
    try {
      const response = await fetch("/api/generate-veo-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productName: product.name, category: product.category, scenes: plan.scenes })
      });
      const responseText = await response.text();
      let data: { mediaIds?: string[]; error?: string; detail?: string };
      try { data = JSON.parse(responseText) as typeof data; }
      catch { data = { error: "Veo returned an invalid response." }; }
      if (!response.ok || !Array.isArray(data.mediaIds) || data.mediaIds.length !== 2) {
        throw new Error([data.error, data.detail].filter(Boolean).join(" — ") || "Veo did not return two clips.");
      }
      setVeoVideoIds(data.mediaIds);
    } catch (error) {
      setVeoError(error instanceof Error ? error.message : "Veo generation failed.");
    } finally {
      setGeneratingVeo(false);
    }
  };
  const renderVideo = async () => {
    if (!product || !plan || !saved || rendering || veoVideoIds.length !== 2) return;
    setRendering(true);
    setRenderError("");
    setVideoUrl("");
    try {
      const response = await fetch("/api/render-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: plan.title, productName: product.name, scenes: plan.scenes, veoVideoIds })
      });
      if (!response.ok) {
        let message = `Video rendering failed (HTTP ${response.status}).`;
        try {
          const data = await response.json() as { error?: string; detail?: string };
          message = [data.error, data.detail].filter(Boolean).join(" — ") || message;
        } catch { /* keep HTTP fallback */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("The renderer returned an empty video file.");
      setVideoUrl(URL.createObjectURL(blob));
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "Video rendering failed.");
    } finally {
      setRendering(false);
    }
  };

  if (!eligible.length) return <div className="empty-state"><div className="empty-icon"><FileText/></div><div className="eyebrow">CONTENT PLANNING</div><h1>No shortlisted products yet.</h1><p>Complete the product review and shortlist a candidate in Discover. It will appear here for script and scene planning.</p><span>WAITING FOR SHORTLIST</span></div>;
  if (!product || !plan) return null;

  const updateScene = (index: number, patch: Partial<Scene>) => {
    update({ scenes: plan.scenes.map((scene, i) => i === index ? { ...scene, ...patch } : scene) });
  };

  return <div className="planner">
    <div className="page-heading"><div><div className="eyebrow">PHASE 2 · CONTENT PLANNING</div><h1>Build your Short.</h1><p>Generate an English script and a scene-by-scene production brief.</p></div><div className="planner-actions">
      {generating
        ? <button className="secondary danger" onClick={() => generationAbortRef.current?.abort()}>■ 작업 중단</button>
        : <button className="primary" onClick={generate} disabled={generatingWanVideos || generatingImages || rendering}><WandSparkles size={15}/>Generate 3 variations</button>}
      <button className="secondary" onClick={reset} disabled={generating || generatingWanVideos || generatingImages || rendering}><RotateCcw size={15}/> Reset draft</button>
      <button className="secondary" onClick={save} disabled={generating || generatingWanVideos || generatingImages || rendering}><Save size={15}/> {saved ? "Saved" : "Save plan"}</button>
      <button className="primary" onClick={renderVideo} disabled={!saved || veoVideoIds.length !== 2 || generating || generatingVeo || generatingWanVideos || generatingImages || rendering}><Clapperboard size={15}/>{rendering ? "Rendering..." : "Render MP4"}</button>
    </div></div>
    <div className="planner-product"><div><span>SHORTLISTED PRODUCT</span><strong>{product.name}</strong><small>{product.category} · ASIN {product.asin}</small></div><select aria-label="Select shortlisted product" value={product.id} onChange={e => setProductId(e.target.value)}>{eligible.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    {generationError && <div className="planner-error" role="alert"><b>AI generation failed.</b> {generationError}</div>}
    {generatedModel && <div className="planner-generated"><Sparkles size={14}/> Generated with {generatedModel}. Review every product claim before use.</div>}
    {generationWarning && <div className="planner-error" role="status">{generationWarning}</div>}
    {generating && <div className="planner-loading" role="status" aria-live="polite"><LoaderCircle size={16}/><div><strong>{generationProgress.stage}</strong><div>{generationProgress.detail || "AI 모델에 연결하고 응답을 기다리는 중입니다."}</div><small>경과 시간 {Math.floor(generationElapsed / 60)}분 {generationElapsed % 60}초 · 영상 생성과 별개인 콘텐츠 기획 작업</small></div></div>}
    {renderError && <div className="planner-error" role="alert"><b>MP4 rendering failed.</b> {renderError}</div>}
    {rendering && <div className="planner-loading"><LoaderCircle size={16}/> Joining two Veo clips into an 8-second 1080 × 1920 MP4 with native audio…</div>}
    <div className="variation-strip" role="tablist" aria-label="Problem to Solution variations">
      {(["A", "B", "C"] as VariationKey[]).map(variation => {
        const ready = Boolean(variationPlans[product.id + ":" + variation] || (variation === "A" && plans[product.id]));
        return <button key={variation} type="button" role="tab" aria-selected={activeVariation === variation}
          className={`variation-tab ${activeVariation === variation ? "active" : ""}`}
          onClick={() => {
            const key = product.id + ":" + variation;
            const nextPlan = variationPlans[key] ?? (variation === "A" ? plans[product.id] : undefined) ?? starterPlan(product);
            setActiveVariation(variation);
            setPlan(nextPlan);
            setSaved(Boolean(variationPlans[key] || (variation === "A" && plans[product.id])));
            setVideoUrl(""); setVeoVideoIds([]); setVeoError(""); setRenderError(""); setSceneImages([null, null, null, null, null]);
            try {
              const ids = JSON.parse(localStorage.getItem(wanScenesKey(key)) || "null") as Array<string | null> | null;
              setSceneVideoIds(Array.isArray(ids) && ids.length === 5 ? ids : [null, null, null, null, null]);
            } catch { setSceneVideoIds([null, null, null, null, null]); }
            setWanBatchId(localStorage.getItem(wanBatchKey(key)) || "");
            setWanVideoError(""); setWanVideoProgress(0);
          }}>
          <b>{variation}</b><span>{variationLabels[variation]}</span><small>{ready ? "Ready" : "Not generated"}</small>
        </button>;
      })}
    </div>
    <div className="planner-grid">
      <section className={`planner-panel planner-collapsible ${conceptOpen ? "is-open" : ""}`}><button className="planner-panel-head planner-panel-toggle" type="button" aria-expanded={conceptOpen} onClick={() => setConceptOpen(open => !open)}><div><span>PROBLEM → SOLUTION · VARIATION {activeVariation}</span><h2>{variationLabels[activeVariation]}</h2></div><span className="planner-collapse-indicator">{conceptOpen ? "−" : "+"}</span></button>
        {conceptOpen && <div className="planner-collapsible-content"><label>Working title<input value={plan.title} onChange={e => update({title:e.target.value})}/></label>
        <label>Opening hook<input value={plan.hook} onChange={e => update({hook:e.target.value})}/></label>
        <label>English voiceover script<textarea className="script-area" value={plan.script} onChange={e => update({script:e.target.value})}/></label>
        <div className="planner-foot"><span>Draft only · Verify every factual product claim before approval.</span><button className="secondary" onClick={copyScript}><Copy size={14}/> Copy script</button></div></div>}
      </section>
      <section className={`planner-panel planner-collapsible ${storyboardOpen ? "is-open" : ""}`}><button className="planner-panel-head planner-panel-toggle" type="button" aria-expanded={storyboardOpen} onClick={() => setStoryboardOpen(open => !open)}><div><span>02 · STORYBOARD</span><h2>Scene breakdown</h2></div><span className="planner-toggle-right"><span className="scene-count">5 STORY BEATS · 2 VEO CLIPS · 8 SEC</span><span className="planner-collapse-indicator">{storyboardOpen ? "−" : "+"}</span></span></button>
        {storyboardOpen && <div className="planner-collapsible-content"><div className="scene-list">{plan.scenes.map((scene, i) => <article className="scene-card" key={i}><div className="scene-number">{String(i+1).padStart(2,"0")}</div><div className="scene-fields"><div className="scene-meta"><b>Scene {i+1}</b><input aria-label={`Scene ${i+1} timing`} value={scene.time} onChange={e=>updateScene(i,{time:e.target.value})}/></div><label>Visual direction<textarea value={scene.visual} onChange={e=>updateScene(i,{visual:e.target.value})}/></label><label>Voiceover<textarea value={scene.narration} onChange={e=>updateScene(i,{narration:e.target.value})}/></label><label>On-screen text<input value={scene.onScreen} onChange={e=>updateScene(i,{onScreen:e.target.value})}/></label></div></article>)}</div></div>}
      </section>
    </div>
    <div className="planner-warning"><Check size={16}/><span><b>Human review required.</b> AI output is a creative draft, not independent fact verification. Use only sourced product claims, confirm asset rights, and approve the script before production.</span></div>
    <section className="planner-panel render-panel">
      <div className="planner-panel-head"><div><span>03 · VIDEO OUTPUT</span><h2>MP4 preview</h2></div><Clapperboard size={18}/></div>
      <div className="product-image-upload">
        <div><b>Veo 3.1 Fast · 2 × 4-second clips</b><p>Native audio · 9:16 · 720p. Clip 1 presents the everyday problem; clip 2 presents the solution and profile-link CTA. The server temporarily stores both clips and deletes them after the final 8-second MP4 is rendered.</p></div>
        <button className="primary" type="button" onClick={generateVeoTest} disabled={!saved || generatingVeo || rendering || generatingWanVideos || generatingImages}><Clapperboard size={14}/>{generatingVeo ? "Generating Veo clips…" : "Generate 2 Veo clips (8 sec)"}</button>
        {generatingVeo && <div className="planner-loading" role="status"><LoaderCircle size={16}/> Veo 3.1 Fast is generating two 4-second clips with native audio. This may take several minutes.</div>}
        {veoError && <div className="planner-error" role="alert">{veoError}</div>}
        {veoVideoIds.length === 2 && <div className="scene-generation-done" role="status">2개 Veo 클립 서버 임시 저장 완료 · 총 8초 · 네이티브 오디오 포함 · MP4 합성 후 자동 삭제</div>}
      </div>
      <div className="product-image-upload">
        <div><b>01 · Illustrative category scenes</b><p>No product reference image is needed. Scene images use generic category-level situations to explain the problem and the benefit; they will not show or imitate the shortlisted product.</p></div>
      </div>
      <div className="product-image-upload">
        <div><b>01 · Generate five illustrative scene images (Draw Things)</b><p>Optional fallback: create generic category-level images locally. These images do not represent the exact shortlisted product.</p></div>
        <button className="secondary" type="button" onClick={generateSceneImages} disabled={!saved || generatingImages || generatingWanVideos || rendering}><WandSparkles size={14}/>{generatingImages ? `Generating ${imageGenerationProgress}/5…` : "Generate 5 scene images"}</button>
        {generatingImages && <div className="scene-generation-status" role="status" aria-live="polite"><div className="scene-generation-status-line"><LoaderCircle size={15}/><b>Image scene {imageGenerationScene} of 5</b><span>{imageGenerationProgress} / 5 completed</span></div><div className="scene-generation-track"><div className="scene-generation-fill" style={{ width: `${imageGenerationProgress * 20}%` }}/></div><p>Draw Things is creating generic illustrative scenes. Keep this page open.</p></div>}
        {!generatingImages && imageGenerationProgress === 5 && !imageGenerationError && <div className="scene-generation-done" role="status">5개 장면 이미지 생성 완료</div>}
        {imageGenerationError && <div className="planner-error" role="alert">{imageGenerationError}</div>}
        {sceneImages.some(Boolean) && <div className="scene-image-grid">{sceneImages.map((image, i) => <div className="scene-image-preview" key={i}><b>Scene {i + 1}</b>{image ? <img src={image} alt={`Generic illustrative category scene ${i + 1}`} /> : <span>Not generated</span>}</div>)}</div>}
      </div>
      <div className="product-image-upload">
        <div><b>02 · Wan 2.2 local video generation</b><p>먼저 첫 번째 장면만 생성해 결과를 확인합니다. 테스트가 통과한 뒤 5개 장면 전체를 생성하세요.</p></div>
        <button className="secondary" type="button" onClick={generateWanTestVideo} disabled={!saved || comfyUiStatus.status !== "ready" || generatingWanTest || generatingWanVideos || generatingImages || rendering}><Clapperboard size={14}/>{generatingWanTest ? "Generating test clip…" : "Wan 2.2 테스트 영상 1개 생성"}</button>
        <button className="primary" type="button" onClick={generateWanVideos} disabled={!saved || comfyUiStatus.status !== "ready" || generatingWanTest || generatingWanVideos || generatingImages || rendering}><Clapperboard size={14}/>{generatingWanVideos ? `Generating ${wanVideoProgress}/5…` : sceneVideoIds.some(Boolean) && sceneVideoIds.some(id => !id) ? `Continue remaining Wan scenes (${sceneVideoIds.filter(Boolean).length}/5)` : "Generate 5 Wan 2.2 videos"}</button>
        <div className="scene-generation-done" role="status">저장된 Wan 영상: {sceneVideoIds.filter(Boolean).length}/5 · {wanBatchStatus}</div>
        {sceneVideoIds.some(Boolean) && <div className="scene-image-grid">{sceneVideoIds.map((id, i) => <div className="scene-image-preview" key={i}><b>Wan Scene {i + 1}</b>{id ? <video className="render-video" src={"/api/wan-scene-video/" + encodeURIComponent(id)} controls playsInline/> : <span>저장되지 않음</span>}</div>)}</div>}
        {generatingWanTest && <div className="planner-loading"><LoaderCircle size={16}/> 첫 번째 장면을 Wan 2.2로 생성 중입니다. 완료까지 몇 분 걸릴 수 있습니다.</div>}
        {(generatingWanTest || generatingWanVideos) && <div className="scene-generation-status" role="status" aria-live="polite">
          <div className="scene-generation-status-line"><LoaderCircle size={15}/><b>Wan sampling {wanStepProgress.step}/{wanStepProgress.max}</b><span>{wanStepProgress.percent}%</span></div>
          <div className="scene-generation-track"><div className="scene-generation-fill" style={{ width: `${wanStepProgress.percent}%` }}/></div>
          <p>{wanStepProgress.status === "sampling" ? "ComfyUI 샘플링 진행 중" : wanStepProgress.status === "downloading" ? "ComfyUI 결과 영상 다운로드 중" : wanStepProgress.status === "saving" ? "PICKSY 영상 파일 저장 중" : wanStepProgress.status === "running" ? "ComfyUI 실행 중 · 샘플링 이벤트 대기" : wanStepProgress.status === "interrupted" ? "작업 중단 감지 · 남은 장면 이어서 생성 가능" : wanStepProgress.status === "error" ? "생성 실패" : wanStepProgress.status === "completed" ? "생성 및 파일 저장 완료" : "ComfyUI 작업 연결 또는 대기 중"}</p>
        </div>}
        {wanTestVideoUrl && <div className="scene-image-preview"><b>Wan 2.2 테스트 결과 · Scene 1</b><video className="render-video" src={wanTestVideoUrl} controls playsInline/></div>}
        {generatingWanVideos && <div className="scene-generation-status" role="status" aria-live="polite"><div className="scene-generation-status-line"><LoaderCircle size={15}/><b>Wan scene {wanVideoScene} of 5</b><span>{wanVideoProgress} / 5 completed</span></div><div className="scene-generation-track"><div className="scene-generation-fill" style={{ width: `${wanVideoProgress * 20}%` }}/></div><p>Wan 2.2 runs in a server-managed queue. You can close this page; the local PICKSY server continues all remaining scenes. Reopen Studio to check progress.</p></div>}
        {!generatingWanVideos && sceneVideoIds.filter(Boolean).length === 5 && <div className="scene-generation-done" role="status">5개 장면 파일 저장 확인 완료</div>}
        {!generatingWanVideos && sceneVideoIds.some(Boolean) && sceneVideoIds.some(id => !id) && !wanVideoError && <div className="render-note" role="status">일부 장면만 저장되어 있습니다. 남은 장면 이어서 생성 버튼을 누르면 됩니다.</div>}
        {wanVideoError && <div className="planner-error" role="alert"><b>{wanBatchStatus}</b><br/>{wanVideoError}</div>}
      </div>
      {!saved && <p className="render-note">Save the current plan before rendering.</p>}
      {saved && !videoUrl && <p className="render-note">먼저 Veo 3.1 Fast 클립 2개를 생성하세요. 생성이 완료되면 Render MP4를 눌러 네이티브 오디오가 포함된 8초 영상으로 연결합니다.</p>}
      {videoUrl && <><video className="render-video" src={videoUrl} controls playsInline/><div className="render-download"><a className="secondary" href={videoUrl} download={`${product.asin || "picksy"}-short-draft.mp4`}><Download size={15}/> Download MP4</a><span>1080 × 1920 · 8 sec · Veo native audio</span></div></>}
    </section>
    <YoutubePublisher videoUrl={videoUrl} title={plan.title} productName={product.name} asin={product.asin} />
  </div>;
}
