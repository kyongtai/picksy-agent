import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

type ComfyStatus = {
  status: "checking" | "starting" | "ready" | "stopped" | "error";
  url: string;
  managedByPicksy: boolean;
  message: string;
};
function settings() {
  const url = (process.env.WAN_COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
  const installDir = resolve(process.env.PICKSY_COMFYUI_DIR || join(homedir(), "WanStudio", "ComfyUI"));
  return { url, installDir, pythonPath: join(installDir, ".venv", "bin", "python"), port: new URL(url).port || "8188" };
}
let child: ChildProcess | null = null;
let startPromise: Promise<ComfyStatus> | null = null;
let state: ComfyStatus = { status: "checking", url: "http://127.0.0.1:8188", managedByPicksy: false, message: "Checking local ComfyUI server." };
async function isReady(url: string): Promise<boolean> {
  try {
    const response = await fetch(url + "/system_stats", { signal: AbortSignal.timeout(1800) });
    return response.ok;
  } catch { return false; }
}
async function waitUntilReady(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && child && child.exitCode === null) {
    if (await isReady(url)) return true;
    await new Promise(resolveDelay => setTimeout(resolveDelay, 1500));
  }
  return await isReady(url);
}
export function getComfyUiStatus(): ComfyStatus {
  return { ...state, managedByPicksy: Boolean(child && child.exitCode === null) };
}
export async function ensureComfyUiStarted(): Promise<ComfyStatus> {
  if (startPromise) return startPromise;
  startPromise = (async () => {
    const config = settings();
    state = { ...state, url: config.url };
    if (await isReady(config.url)) {
      state = { status: "ready", url: config.url, managedByPicksy: Boolean(child), message: child ? "ComfyUI is running under PICKSY management." : "ComfyUI is already running." };
      return getComfyUiStatus();
    }
    if (child && child.exitCode === null) {
      state = { status: "starting", url: config.url, managedByPicksy: true, message: "ComfyUI is starting. Waiting for the server to become ready." };
      if (await waitUntilReady(config.url, 180_000)) state = { status: "ready", url: config.url, managedByPicksy: true, message: "ComfyUI started and is ready." };
      else state = { status: "error", url: config.url, managedByPicksy: true, message: "ComfyUI is still starting or failed to respond. Check the PICKSY server log; it will not launch a duplicate process." };
      return getComfyUiStatus();
    }
    if (!existsSync(join(config.installDir, "main.py"))) {
      state = { status: "error", url: config.url, managedByPicksy: false, message: "ComfyUI installation not found at " + config.installDir + ". Set PICKSY_COMFYUI_DIR if installed elsewhere." };
      return getComfyUiStatus();
    }
    if (!existsSync(config.pythonPath)) {
      state = { status: "error", url: config.url, managedByPicksy: false, message: "ComfyUI virtual environment Python not found: " + config.pythonPath };
      return getComfyUiStatus();
    }
    state = { status: "starting", url: config.url, managedByPicksy: false, message: "Starting local ComfyUI. First startup may take a little while." };
    // Keep ComfyUI independent from Vite/Client restarts so active Wan renders survive.
    // Pass an already-open numeric file descriptor to spawn. A
    // createWriteStream has fd=null until its asynchronous "open" event;
    // passing it immediately to child_process.spawn causes ERR_INVALID_ARG_VALUE.
    const comfyLogFd = openSync(join(config.installDir, "picksy-comfyui.log"), "a");
    try {
      child = spawn(config.pythonPath, ["main.py", "--listen", "127.0.0.1", "--port", config.port], {
        cwd: config.installDir,
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
        detached: true,
        stdio: ["ignore", comfyLogFd, comfyLogFd]
      });
    } finally {
      closeSync(comfyLogFd);
    }
    child.unref();
    child.once("error", error => { state = { status: "error", url: config.url, managedByPicksy: false, message: "Could not start ComfyUI: " + error.message }; child = null; startPromise = null; });
    child.once("exit", (code, signal) => { console.info("[PICKSY] Managed ComfyUI exited:", code, signal); child = null; if (state.status !== "error") state = { status: "stopped", url: config.url, managedByPicksy: false, message: "ComfyUI process stopped." }; startPromise = null; });
    if (await waitUntilReady(config.url, 180_000)) state = { status: "ready", url: config.url, managedByPicksy: true, message: "ComfyUI started and is ready." };
    else if (child) state = { status: "error", url: config.url, managedByPicksy: true, message: "ComfyUI did not become ready within 3 minutes. Check the PICKSY server log." };
    return getComfyUiStatus();
  })().finally(() => { startPromise = null; });
  return startPromise;
}
export async function stopManagedComfyUi(): Promise<boolean> {
  // ComfyUI is a long-running local worker, not a child service owned by Vite.
  // Never send it SIGTERM from a Vite/Client shutdown path: Vite can restart
  // while Wan work is running, and queue inspection is not a safe lifecycle
  // boundary for terminating the worker.
  if (child && child.exitCode === null) {
    console.info("[PICKSY][Lifecycle] Leaving detached ComfyUI running; Vite shutdown does not own its lifecycle.");
  }
  return true;
}
