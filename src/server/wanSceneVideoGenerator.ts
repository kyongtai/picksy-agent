import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

type SceneVideoRequest = {
  jobId?: string;
  sceneNumber?: number;
  scene?: { visual?: string; narration?: string; onScreen?: string };
  productName?: string;
  category?: string;
};

let activeGeneration = false;
let activeProgressSocket: WebSocket | null = null;
export type WanProgress = { step: number; max: number; percent: number; status: string; node?: string; error?: string; mediaId?: string; extension?: string; sceneNumber?: number; updatedAt?: string };
const wanProgress = new Map<string, WanProgress>();
const wanJobsFile = resolve(process.cwd(), ".picksy-media", "wan-jobs.json");
try {
  if (existsSync(wanJobsFile)) {
    const saved = JSON.parse(readFileSync(wanJobsFile, "utf8")) as Record<string, WanProgress>;
    for (const [id, progress] of Object.entries(saved)) if (/^[0-9a-f-]{36}(?::[1-5])?$/i.test(id)) wanProgress.set(id, progress);
  }
} catch (error) { console.warn("[PICKSY] Could not restore Wan job history:", error); }
function persistWanJobs() {
  try {
    mkdirSync(resolve(process.cwd(), ".picksy-media"), { recursive: true });
    const entries = [...wanProgress.entries()].slice(-30);
    writeFileSync(wanJobsFile, JSON.stringify(Object.fromEntries(entries)), "utf8");
  } catch (error) { console.warn("[PICKSY] Could not persist Wan job history:", error); }
}
export function getWanProgress(jobId: string): WanProgress | null {
  if (!/^[0-9a-f-]{36}(?::[1-5])?$/i.test(jobId)) return null;
  const progress = wanProgress.get(jobId) || null;
  if (!progress) return null;
  const activeStatuses = ["connecting", "queued", "running", "sampling", "downloading", "saving"];
  const lastUpdate = progress.updatedAt ? Date.parse(progress.updatedAt) : 0;
  if (activeStatuses.includes(progress.status) && lastUpdate > 0 && Date.now() - lastUpdate > 120_000) {
    updateWanProgress(jobId, { status: "interrupted", error: "No progress heartbeat for 2 minutes. The local generation process may have stopped." });
    return wanProgress.get(jobId) || null;
  }
  return progress;
}
function updateWanProgress(jobId: string, patch: Partial<WanProgress>) {
  const current = wanProgress.get(jobId) || { step: 0, max: 20, percent: 0, status: "queued" };
  wanProgress.set(jobId, { ...current, ...patch, updatedAt: new Date().toISOString() });
  persistWanJobs();
}

function setNodeInput(workflow: Record<string, any>, nodeId: string, inputName: string, value: unknown) {
  const node = workflow[nodeId];
  if (!node || !node.inputs || !(inputName in node.inputs)) {
    throw new Error(`Wan workflow node ${nodeId} is missing input "${inputName}". Check the exported API workflow and node IDs.`);
  }
  node.inputs[inputName] = value;
}

function findVideoOutput(value: unknown): { filename: string; subfolder: string; type: string } | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  for (const key of ["videos", "gifs", "files", "images"]) {
    const entries = obj[key];
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const item = entry as Record<string, unknown>;
        const filename = typeof item.filename === "string" ? item.filename : "";
        if (/\.(mp4|webm|mov)$/i.test(filename)) {
          return {
            filename,
            subfolder: typeof item.subfolder === "string" ? item.subfolder : "",
            type: typeof item.type === "string" ? item.type : "output"
          };
        }
      }
    }
  }
  for (const child of Object.values(obj)) {
    const found = findVideoOutput(child);
    if (found) return found;
  }
  return null;
}

export async function generateWanSceneVideo(raw: unknown) {
  if (activeGeneration) throw new Error("Wan 2.2 is already generating a scene. Wait for it to finish before starting another.");
  activeGeneration = true;
  try {
    const data = raw as SceneVideoRequest;
    const visual = typeof data?.scene?.visual === "string" ? data.scene.visual.trim().slice(0, 700) : "";
    const narration = typeof data?.scene?.narration === "string" ? data.scene.narration.trim().slice(0, 400) : "";
    const onScreen = typeof data?.scene?.onScreen === "string" ? data.scene.onScreen.trim().slice(0, 120) : "";
    if (!visual) throw new Error("Scene visual direction is required.");

    const jobId = typeof data.jobId === "string" && /^[0-9a-f-]{36}(?::[1-5])?$/i.test(data.jobId) ? data.jobId : randomUUID();
    updateWanProgress(jobId, { status: "connecting" });
    const baseUrl = (process.env.WAN_COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
    const workflowSetting = process.env.WAN_COMFYUI_WORKFLOW?.trim() || "~/WanStudio/ComfyUI/wan22_api_workflow.json";
    const workflowPath = resolve(workflowSetting.startsWith("~/") ? join(homedir(), workflowSetting.slice(2)) : workflowSetting);
    const promptNodeId = process.env.WAN_PROMPT_NODE_ID?.trim() || "6";
    const promptInput = process.env.WAN_PROMPT_INPUT || "text";
    const workflow = JSON.parse(await readFile(workflowPath, "utf8")) as Record<string, any>;
    const prompt = [
      "Generate a coherent, photorealistic vertical 9:16 product-lifestyle commercial shot.",
      "ACTION RULE: depict exactly ONE simple physical action in this shot. The action must be obvious, continuous, physically possible, and easy to understand at a glance. Do not combine separate actions or invent extra events.",
      "SHOT DESIGN: establish one clear main subject and one clear focal point. Keep the subject fully visible and correctly proportioned. Use a medium or close-up composition appropriate to the described action.",
      "MOTION: use restrained, smooth, realistic movement. Keep body anatomy, hands, fingers, object geometry, and contact between objects stable from frame to frame. No sudden camera moves, fast cuts, morphing, duplicated objects, floating objects, or impossible motion.",
      "CAMERA: one continuous take, stable camera, gentle movement only when explicitly needed. Keep lighting, materials, scale, and scene layout consistent throughout the clip.",
      "SCENE DIRECTION (follow literally; do not add unrelated objects or actions): " + visual,
      narration ? "PRODUCT BENEFIT CONTEXT (visualize only what can be shown; do not invent claims): " + narration : "",
      onScreen ? "TOPIC CONTEXT (do not render words or lettering): " + onScreen : "",
      "Use an unbranded, generic category-level product only. Do not invent logos, labels, packaging text, or specific brand details.",
      "Avoid: abstract imagery, surreal transformations, montage, split screen, scene changes, extra hands or fingers, deformed objects, unreadable text, subtitles, watermark, borders, and interface elements."
    ].filter(Boolean).join("\n");
    setNodeInput(workflow, promptNodeId, promptInput, prompt);
    const sizeNodeId = process.env.WAN_SIZE_NODE_ID?.trim() || "55";
    if (sizeNodeId) {
      setNodeInput(workflow, sizeNodeId, process.env.WAN_VIDEO_WIDTH_INPUT || "width", 480);
      setNodeInput(workflow, sizeNodeId, process.env.WAN_VIDEO_HEIGHT_INPUT || "height", 832);
      setNodeInput(workflow, sizeNodeId, process.env.WAN_VIDEO_LENGTH_INPUT || "length", 49);
    }

    const clientId = randomUUID();
    try {
      const wsUrl = baseUrl.replace(/^http:/, "ws:").replace(/^https:/, "wss:") + "/ws?clientId=" + encodeURIComponent(clientId);
      activeProgressSocket = new WebSocket(wsUrl);
      activeProgressSocket.addEventListener("message", event => {
        try {
          const message = JSON.parse(String(event.data)) as { type?: string; data?: { value?: number; max?: number; node?: string } };
          if (message.type === "progress" && message.data) {
            const step = Number(message.data.value ?? 0);
            const max = Number(message.data.max ?? 20);
            updateWanProgress(jobId, { step, max, percent: max > 0 ? Math.round(step / max * 100) : 0, status: "sampling", node: message.data.node });
          } else if (message.type === "executing" && message.data?.node === null) {
            updateWanProgress(jobId, { status: "saving" });
          }
        } catch { /* ignore non-JSON websocket messages */ }
      });
      await new Promise<void>((resolveOpen, rejectOpen) => {
        const timeout = setTimeout(() => rejectOpen(new Error("ComfyUI progress connection timed out.")), 8000);
        activeProgressSocket!.addEventListener("open", () => { clearTimeout(timeout); resolveOpen(); }, { once: true });
        activeProgressSocket!.addEventListener("error", () => { clearTimeout(timeout); rejectOpen(new Error("ComfyUI progress connection failed.")); }, { once: true });
      });
    } catch (error) {
      console.warn("[PICKSY] Wan live progress websocket unavailable:", error);
      activeProgressSocket?.close();
      activeProgressSocket = null;
    }
    const queued = await fetch(baseUrl + "/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: clientId })
    });
    const queuedText = await queued.text();
    if (!queued.ok) throw new Error("ComfyUI rejected the Wan workflow (HTTP " + queued.status + "): " + queuedText.slice(0, 500));
    const queuedData = JSON.parse(queuedText) as { prompt_id?: string; error?: string };
    if (!queuedData.prompt_id) throw new Error("ComfyUI did not return a prompt ID.");
    updateWanProgress(jobId, { status: "running" });

    const deadline = Date.now() + 90 * 60 * 1000;
    let output: { filename: string; subfolder: string; type: string } | null = null;
    while (Date.now() < deadline) {
      await new Promise(resolveDelay => setTimeout(resolveDelay, 5000));
      updateWanProgress(jobId, {});
      const historyResponse = await fetch(baseUrl + "/api/history/" + encodeURIComponent(queuedData.prompt_id));
      if (!historyResponse.ok) continue;
      const history = await historyResponse.json() as Record<string, any>;
      const record = history[queuedData.prompt_id];
      if (record?.status?.status_str === "error") {
        throw new Error("Wan 2.2 workflow failed: " + JSON.stringify(record.status.messages || []).slice(0, 700));
      }
      output = findVideoOutput(record?.outputs);
      if (output) break;
    }
    if (!output) throw new Error("Wan 2.2 generation timed out after 90 minutes or produced no MP4/WebM output.");

    // ComfyUI may expose the output in history slightly before its execution
    // queue is fully idle. Do not release the single-job lock until this
    // prompt has left both the running and pending queues.
    const queueIdleDeadline = Date.now() + 3 * 60 * 1000;
    while (Date.now() < queueIdleDeadline) {
      const queueResponse = await fetch(baseUrl + "/queue", { cache: "no-store" });
      if (queueResponse.ok) {
        const queue = await queueResponse.json() as { queue_running?: unknown[]; queue_pending?: unknown[] };
        const promptId = queuedData.prompt_id;
        const stillQueued = [queue.queue_running || [], queue.queue_pending || []]
          .some(items => JSON.stringify(items).includes(promptId));
        if (!stillQueued) break;
      }
      await new Promise(resolveDelay => setTimeout(resolveDelay, 2000));
    }
    if (Date.now() >= queueIdleDeadline) {
      throw new Error("Wan 2.2 produced the video, but ComfyUI did not become idle. The saved scene is retained; retry the remaining scenes after ComfyUI is idle.");
    }
    // Give ComfyUI a short settle interval before the next scene is submitted.
    await new Promise(resolveDelay => setTimeout(resolveDelay, 2000));
    updateWanProgress(jobId, { step: 20, max: 20, percent: 100, status: "downloading" });

    const fileUrl = new URL(baseUrl + "/api/view");
    fileUrl.searchParams.set("filename", output.filename);
    fileUrl.searchParams.set("subfolder", output.subfolder);
    fileUrl.searchParams.set("type", output.type);
    const videoResponse = await fetch(fileUrl);
    if (!videoResponse.ok) throw new Error("Could not download the generated Wan video from ComfyUI.");
    const bytes = Buffer.from(await videoResponse.arrayBuffer());
    if (!bytes.length || bytes.length > 250 * 1024 * 1024) throw new Error("Generated scene video is empty or exceeds the 250 MB local limit.");

    const mediaDir = resolve(process.cwd(), ".picksy-media");
    await mkdir(mediaDir, { recursive: true });
    const mediaId = randomUUID();
    const extension = /\.webm$/i.test(output.filename) ? "webm" : "mp4";
    await writeFile(join(mediaDir, mediaId + "." + extension), bytes);
    updateWanProgress(jobId, { step: 20, max: 20, percent: 100, status: "completed", mediaId, extension, sceneNumber: data.sceneNumber ?? 0 });
    return { mediaId, extension, sceneNumber: data.sceneNumber ?? 0 };
  } catch (error) {
    const jobId = (raw as SceneVideoRequest)?.jobId;
    if (typeof jobId === "string") updateWanProgress(jobId, { status: "error", error: error instanceof Error ? error.message : "Wan generation failed." });
    throw error;
  } finally {
    activeProgressSocket?.close();
    activeProgressSocket = null;
    activeGeneration = false;
  }
}


export async function readWanSceneVideo(mediaId: string) {
  if (!/^[0-9a-f-]{36}(?::[1-5])?$/i.test(mediaId)) throw new Error("Invalid Wan video ID.");
  const mediaDir = resolve(process.cwd(), ".picksy-media");
  for (const extension of ["mp4", "webm"]) {
    try {
      return { bytes: await readFile(join(mediaDir, mediaId + "." + extension)), extension };
    } catch { /* try next supported extension */ }
  }
  throw new Error("Generated Wan video was not found. It may have been cleared from local storage.");
}
