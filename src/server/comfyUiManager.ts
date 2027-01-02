import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

type ComfyStatus = {
  status: "checking" | "starting" | "ready" | "stopped" | "error";
  url: string;
  managedByPicksy: boolean;
  message: string;
};
const baseUrl = (process.env.WAN_COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
const installDir = resolve(process.env.PICKSY_COMFYUI_DIR || join(homedir(), "WanStudio", "ComfyUI"));
const pythonPath = join(installDir, ".venv", "bin", "python");
let child: ChildProcess | null = null;
let startPromise: Promise<ComfyStatus> | null = null;
let state: ComfyStatus = {
  status: "checking",
  url: baseUrl,
  managedByPicksy: false,
  message: "Checking local ComfyUI server."
};

async function isReady(): Promise<boolean> {
  try {
    const response = await fetch(baseUrl + "/system_stats", { signal: AbortSignal.timeout(1800) });
    return response.ok;
  } catch {
    return false;
  }
}

export function getComfyUiStatus(): ComfyStatus {
  return { ...state, managedByPicksy: Boolean(child && child.exitCode === null) };
}

export async function ensureComfyUiStarted(): Promise<ComfyStatus> {
  if (startPromise) return startPromise;
  startPromise = (async () => {
    if (await isReady()) {
      state = { status: "ready", url: baseUrl, managedByPicksy: false, message: "ComfyUI is already running." };
      return getComfyUiStatus();
    }
    if (!existsSync(join(installDir, "main.py"))) {
      state = { status: "error", url: baseUrl, managedByPicksy: false, message: "ComfyUI installation not found at " + installDir + ". Set PICKSY_COMFYUI_DIR if it is installed elsewhere." };
      return getComfyUiStatus();
    }
    if (!existsSync(pythonPath)) {
      state = { status: "error", url: baseUrl, managedByPicksy: false, message: "ComfyUI virtual environment Python not found: " + pythonPath };
      return getComfyUiStatus();
    }
    state = { status: "starting", url: baseUrl, managedByPicksy: false, message: "Starting local ComfyUI. First startup may take a little while." };
    child = spawn(pythonPath, ["main.py", "--listen", "127.0.0.1", "--port", new URL(baseUrl).port || "8188"], {
      cwd: installDir,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout?.on("data", chunk => console.info("[PICKSY][ComfyUI]", String(chunk).trimEnd()));
    child.stderr?.on("data", chunk => console.warn("[PICKSY][ComfyUI]", String(chunk).trimEnd()));
    child.once("error", error => {
      state = { status: "error", url: baseUrl, managedByPicksy: false, message: "Could not start ComfyUI: " + error.message };
      child = null;
      startPromise = null;
    });
    child.once("exit", (code, signal) => {
      console.info("[PICKSY] Managed ComfyUI exited:", code, signal);
      child = null;
      if (state.status !== "error") state = { status: "stopped", url: baseUrl, managedByPicksy: false, message: "ComfyUI process stopped." };
      startPromise = null;
    });
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline && child) {
      if (await isReady()) {
        state = { status: "ready", url: baseUrl, managedByPicksy: true, message: "ComfyUI started and is ready." };
        return getComfyUiStatus();
      }
      await new Promise(resolveDelay => setTimeout(resolveDelay, 1500));
    }
    if (child) state = { status: "error", url: baseUrl, managedByPicksy: true, message: "ComfyUI did not become ready within 3 minutes. Check the PICKSY server log." };
    return getComfyUiStatus();
  })().finally(() => {
    if (state.status === "ready" || state.status === "error" || state.status === "stopped") startPromise = null;
  });
  return startPromise;
}

export function stopManagedComfyUi() {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    state = { status: "stopped", url: baseUrl, managedByPicksy: false, message: "PICKSY stopped its managed ComfyUI process." };
  }
}
