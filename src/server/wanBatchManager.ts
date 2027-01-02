import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateWanSceneVideo, getWanProgress } from "./wanSceneVideoGenerator";

type Scene = { visual?: string; narration?: string; onScreen?: string };
type BatchInput = { productId: string; productName: string; category: string; scenes: Scene[]; existingMediaIds?: Array<string | null> };
type Batch = {
  id: string; productId: string; productName: string; category: string; scenes: Scene[];
  mediaIds: Array<string | null>; status: "queued" | "running" | "completed" | "error";
  currentScene: number; currentJobId?: string; error?: string; createdAt: string; updatedAt: string;
};
const file = resolve(process.cwd(), ".picksy-media", "wan-batches.json");
const batches = new Map<string, Batch>();
let workerRunning = false;
try {
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Batch[];
    for (const batch of saved) {
      if (batch && /^[0-9a-f-]{36}$/i.test(batch.id) && Array.isArray(batch.scenes) && batch.scenes.length === 5) {
        if (batch.status === "running") batch.status = "queued";
        batches.set(batch.id, batch);
      }
    }
  }
} catch (error) { console.warn("[PICKSY] Could not restore Wan batches:", error); }
function persist() {
  mkdirSync(resolve(process.cwd(), ".picksy-media"), { recursive: true });
  writeFileSync(file, JSON.stringify([...batches.values()].slice(-20)), "utf8");
}
function snapshot(batch: Batch) {
  return { ...batch };
}
export function getWanBatch(id: string) {
  const batch = batches.get(id);
  return batch ? { ...snapshot(batch), currentProgress: batch.currentJobId ? getWanProgress(batch.currentJobId) : null } : null;
}
export function enqueueWanBatch(input: BatchInput) {
  if (!input || typeof input.productId !== "string" || !input.productId || !Array.isArray(input.scenes) || input.scenes.length !== 5) {
    throw new Error("A product ID and exactly five scene directions are required.");
  }
  const id = randomUUID();
  const mediaIds = Array.from({ length: 5 }, (_, i) => input.existingMediaIds?.[i] || null);
  const batch: Batch = {
    id, productId: input.productId, productName: String(input.productName || "").slice(0, 160),
    category: String(input.category || "").slice(0, 100), scenes: input.scenes,
    mediaIds, status: mediaIds.every(Boolean) ? "completed" : "queued",
    currentScene: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  batches.set(id, batch);
  persist();
  void runWorker();
  return snapshot(batch);
}
export function resumePendingWanBatches() { void runWorker(); }
async function runWorker() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (true) {
      const batch = [...batches.values()].find(item => item.status === "queued" || item.status === "running");
      if (!batch) break;
      batch.status = "running"; batch.error = undefined;
      persist();
      for (let i = 0; i < 5; i++) {
        if (batch.mediaIds[i]) continue;
        batch.currentScene = i + 1;
        batch.updatedAt = new Date().toISOString();
        persist();
        const jobId = batch.id + ":" + (i + 1);
        batch.currentJobId = jobId;
        batch.updatedAt = new Date().toISOString();
        persist();
        try {
          const result = await generateWanSceneVideo({
            jobId, productName: batch.productName, category: batch.category,
            sceneNumber: i + 1, scene: batch.scenes[i]
          });
          batch.mediaIds[i] = result.mediaId;
          batch.currentJobId = undefined;
          batch.updatedAt = new Date().toISOString();
          persist();
        } catch (error) {
          batch.status = "error";
          batch.currentJobId = undefined;
          batch.error = error instanceof Error ? error.message : "Wan scene generation failed.";
          batch.updatedAt = new Date().toISOString();
          persist();
          break;
        }
      }
      if (batch.mediaIds.every(Boolean)) {
        batch.status = "completed"; batch.currentJobId = undefined; batch.error = undefined;
        batch.currentScene = 5; batch.updatedAt = new Date().toISOString(); persist();
      }
      if (batch.status === "error") break;
    }
  } finally { workerRunning = false; }
}
export function retryWanBatch(id: string) {
  const batch = batches.get(id);
  if (!batch) throw new Error("Wan batch was not found.");
  if (batch.status === "running") return snapshot(batch);
  batch.status = batch.mediaIds.every(Boolean) ? "completed" : "queued";
  batch.error = undefined; batch.updatedAt = new Date().toISOString(); persist();
  void runWorker();
  return snapshot(batch);
}
