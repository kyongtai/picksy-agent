import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { generateContentPlan } from "./src/server/planGenerator";
import { renderShortVideo } from "./src/server/videoRenderer";
import { generateVeoTestClips } from "./src/server/veoVideoGenerator";
import { generateSceneImage } from "./src/server/sceneImageGenerator";
import { generateWanSceneVideo, getWanProgress, readWanSceneVideo } from "./src/server/wanSceneVideoGenerator";
import { enqueueWanBatch, getWanBatch, retryWanBatch, resumePendingWanBatches } from "./src/server/wanBatchManager";
import { generateProductReferenceImage } from "./src/server/productReferenceGenerator";
import { youtubeApiPlugin } from "./src/server/youtubeApiPlugin";
import { discoverProducts } from "./src/server/productDiscovery";

const contentPlanProgress = new Map();
function setContentPlanProgress(id, stage, detail, status = "running") {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  contentPlanProgress.set(id, { stage, detail, status, updatedAt: new Date().toISOString() });
  while (contentPlanProgress.size > 40) {
    const oldest = contentPlanProgress.keys().next().value;
    if (oldest) contentPlanProgress.delete(oldest); else break;
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const key of ["GOOGLE_SERVICE_ACCOUNT_JSON", "GOOGLE_CLOUD_PROJECT"]) {
    if (env[key]) process.env[key] = env[key];
  }
  return {
    plugins: [
      react(),
      youtubeApiPlugin(),
      {
        name: "picksy-local-ai-api",
        configureServer(server) {
          server.middlewares.use("/api/discover-products", (req, res) => {
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            if (req.method !== "POST") { res.statusCode = 405; res.end(JSON.stringify({ error: "Method not allowed." })); return; }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) throw new Error("Invalid origin");
            } catch {
              res.statusCode = 403; res.end(JSON.stringify({ error: "Request origin not allowed." })); return;
            }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 16000 && !tooLarge) {
                tooLarge = true; res.statusCode = 413;
                res.end(JSON.stringify({ error: "Product discovery request is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const payload = JSON.parse(body);
                const result = await discoverProducts(payload.category, env.TAVILY_API_KEY || "", env.GOOGLE_SERVICE_ACCOUNT_JSON || "", env.GOOGLE_CLOUD_PROJECT || "", payload.excludeAsins, env.OPENROUTER_API_KEY || "");
                res.statusCode = 200;
                res.end(JSON.stringify(result));
              } catch (error) {
                console.error("[PICKSY][Discovery] Search failed:", error);
                res.statusCode = 502;
                res.end(JSON.stringify({ error: error instanceof Error ? error.message.slice(0, 700) : "Product discovery failed." }));
              }
            });
          });

          server.middlewares.use("/api/shutdown", async (req, res) => {
            console.info("[PICKSY][Lifecycle] /api/shutdown 요청:", req.method, new Date().toISOString());
            if (req.method !== "POST") { res.statusCode = 405; res.end("Method not allowed."); return; }
            const host = req.headers.host || "";
            if (host !== "127.0.0.1:5173" && host !== "localhost:5173") {
              res.statusCode = 403; res.end("Local requests only."); return;
            }
            res.statusCode = 202;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ status: "shutting-down" }));
            console.info("[PICKSY][Lifecycle] 서버 종료 요청 승인");
            server.httpServer?.close(() => {
              console.info("[PICKSY][Lifecycle] HTTP 서버 close 이벤트 완료");
            });
          });
          server.middlewares.use("/api/generate-script-progress", (req, res) => {
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            if (req.method !== "GET") { res.statusCode = 405; res.end(JSON.stringify({ error: "Method not allowed." })); return; }
            const id = new URL(req.url || "/", "http://localhost").searchParams.get("id") || "";
            const progress = /^[0-9a-f-]{36}$/i.test(id) ? contentPlanProgress.get(id) : undefined;
            res.statusCode = progress ? 200 : 404;
            res.end(JSON.stringify(progress || { status: "unknown", stage: "상태 확인 중", detail: "서버 진행 정보를 기다리고 있습니다." }));
          });

          server.middlewares.use("/api/generate-script", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }

            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) {
                res.statusCode = 403;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Request origin not allowed." }));
                return;
              }
            } catch {
              res.statusCode = 403;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Invalid request origin." }));
              return;
            }

            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 12000 && !tooLarge) {
                tooLarge = true;
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Request is too large." }));
                req.destroy();
              }
            });

            req.on("end", async () => {
              if (tooLarge) return;
              const generationController = new AbortController();
              res.on("close", () => {
                if (!res.writableEnded) generationController.abort();
              });
              let payload: unknown;
              try {
                payload = JSON.parse(body);
              } catch (error) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Invalid JSON request body.",
                  detail: error instanceof Error ? error.message : "Could not parse request JSON."
                }));
                return;
              }

              const requestId = payload && typeof payload === "object" && "requestId" in payload ? String(payload.requestId || "") : "";
              if (requestId) setContentPlanProgress(requestId, "요청 접수", "상품 정보를 받아 AI 기획을 시작합니다.");
              try {
                const result = await generateContentPlan(payload, env.OPENROUTER_API_KEY || "", (stage, detail) => {
                  if (requestId) setContentPlanProgress(requestId, stage, detail || "");
                }, generationController.signal);
                if (requestId) setContentPlanProgress(requestId, result.status >= 400 ? "기획 요청 실패" : "기획 생성 완료", result.status >= 400 ? String(result.body.error || "요청을 처리하지 못했습니다.") : "영어 대본과 5개 장면 스토리보드가 준비됐습니다.", result.status >= 400 ? "error" : "completed");
                res.statusCode = result.status;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result.body));
              } catch (error) {
                if (generationController.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
                  if (requestId) setContentPlanProgress(requestId, "작업 중단됨", "사용자가 콘텐츠 기획 생성을 중단했습니다.", "cancelled");
                  return;
                }
                if (requestId) setContentPlanProgress(requestId, "서버 처리 오류", error instanceof Error ? error.message : "Unknown server error.", "error");
                console.error("[PICKSY] Storyboard generation handler failed:", error);
                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Storyboard generation request failed on the server.",
                  detail: error instanceof Error ? error.message.slice(0, 500) : "Unknown server error."
                }));
              }
            });
          });

          server.middlewares.use("/api/generate-product-reference", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) throw new Error("Invalid origin");
            } catch {
              res.statusCode = 403;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Request origin not allowed." }));
              return;
            }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 16000 && !tooLarge) {
                tooLarge = true;
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Product reference request is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const result = await generateProductReferenceImage(JSON.parse(body));
                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result));
              } catch (error) {
                res.statusCode = 502;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Product reference image generation failed.",
                  detail: error instanceof Error ? error.message.slice(0, 500) : "Unknown image generation error."
                }));
              }
            });
          });

          server.middlewares.use("/api/generate-scene-image", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) {
                res.statusCode = 403;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Request origin not allowed." }));
                return;
              }
            } catch {
              res.statusCode = 403;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Invalid request origin." }));
              return;
            }
            let body = "";
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 12_000_000) {
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Scene prompt is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              try {
                const result = await generateSceneImage(JSON.parse(body));
                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result));
              } catch (error) {
                res.statusCode = 502;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Scene image generation failed.",
                  detail: error instanceof Error ? error.message.slice(0, 500) : "Unknown image generation error."
                }));
              }
            });
          });

          server.middlewares.use("/api/wan-batch", (req, res) => {
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            if (req.method === "GET") {
              const id = new URL(req.url || "/", "http://localhost").searchParams.get("id") || "";
              const batch = getWanBatch(id);
              res.statusCode = batch ? 200 : 404;
              res.end(JSON.stringify(batch || { error: "Wan batch not found." }));
              return;
            }
            if (req.method !== "POST") { res.statusCode = 405; res.end(JSON.stringify({ error: "Method not allowed." })); return; }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try { if (!origin || !host || new URL(origin).host !== host) throw new Error("Invalid origin"); }
            catch { res.statusCode = 403; res.end(JSON.stringify({ error: "Request origin not allowed." })); return; }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => { body += chunk; if (body.length > 50000 && !tooLarge) { tooLarge = true; res.statusCode = 413; res.end(JSON.stringify({ error: "Wan batch request is too large." })); req.destroy(); } });
            req.on("end", () => {
              if (tooLarge) return;
              try { const payload = JSON.parse(body); const batch = payload.action === "retry" ? retryWanBatch(String(payload.id || "")) : enqueueWanBatch(payload); res.statusCode = 202; res.end(JSON.stringify(batch)); }
              catch (error) { res.statusCode = 400; res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Could not start Wan batch." })); }
            });
          });
          server.middlewares.use("/api/wan-progress/", (req, res) => {
            if (req.method !== "GET") { res.statusCode = 405; res.end("Method not allowed."); return; }
            const jobId = (req.url || "").split("?")[0].split("/").filter(Boolean).pop() || "";
            const progress = getWanProgress(jobId);
            res.statusCode = progress ? 200 : 404;
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify(progress || { status: "starting", step: 0, max: 20, percent: 0 }));
          });

          server.middlewares.use("/api/generate-scene-video", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) throw new Error("Invalid origin");
            } catch {
              res.statusCode = 403;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Request origin not allowed." }));
              return;
            }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 16000 && !tooLarge) {
                tooLarge = true;
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Scene video request is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const result = await generateWanSceneVideo(JSON.parse(body));
                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result));
              } catch (error) {
                res.statusCode = 502;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Wan 2.2 scene video generation failed.",
                  detail: error instanceof Error ? error.message.slice(0, 700) : "Unknown Wan generation error."
                }));
              }
            });
          });

          server.middlewares.use("/api/wan-scene-video/", async (req, res) => {
            if (req.method !== "GET") {
              res.statusCode = 405;
              res.end("Method not allowed.");
              return;
            }
            const mediaPath = (req.url || "").split("?")[0];
            const mediaId = mediaPath.split("/").filter(Boolean).pop() || "";
            try {
              const video = await readWanSceneVideo(mediaId);
              res.statusCode = 200;
              res.setHeader("Content-Type", video.extension === "webm" ? "video/webm" : "video/mp4");
              res.setHeader("Content-Length", String(video.bytes.length));
              res.setHeader("Cache-Control", "no-store");
              res.end(video.bytes);
            } catch (error) {
              res.statusCode = 404;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Video not found." }));
            }
          });

          server.middlewares.use("/api/generate-veo-test", (req, res) => {
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            if (req.method !== "POST") { res.statusCode = 405; res.end(JSON.stringify({ error: "Method not allowed." })); return; }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try { if (!origin || !host || new URL(origin).host !== host) throw new Error("Invalid origin"); }
            catch { res.statusCode = 403; res.end(JSON.stringify({ error: "Request origin not allowed." })); return; }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 50000 && !tooLarge) {
                tooLarge = true; res.statusCode = 413;
                res.end(JSON.stringify({ error: "Veo request is too large." })); req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const result = await generateVeoTestClips(JSON.parse(body));
                res.statusCode = 200; res.end(JSON.stringify(result));
              } catch (error) {
                console.error("[PICKSY][Veo] Generation failed:", error);
                res.statusCode = 502;
                res.end(JSON.stringify({
                  error: "Veo 3.1 Fast clip generation failed.",
                  detail: error instanceof Error ? error.message.slice(0, 900) : "Unknown Veo generation error."
                }));
              }
            });
          });

          server.middlewares.use("/api/render-video", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }
            const origin = req.headers.origin;
            const host = req.headers.host;
            try {
              if (!origin || !host || new URL(origin).host !== host) {
                res.statusCode = 403;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Request origin not allowed." }));
                return;
              }
            } catch {
              res.statusCode = 403;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Invalid request origin." }));
              return;
            }

            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 12_000_000 && !tooLarge) {
                tooLarge = true;
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Storyboard payload is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const payload = JSON.parse(body);
                const video = await renderShortVideo(payload);
                res.statusCode = 200;
                res.setHeader("Content-Type", "video/mp4");
                res.setHeader("Content-Length", String(video.length));
                res.setHeader("Content-Disposition", 'attachment; filename="picksy-short-draft.mp4"');
                res.end(video);
              } catch (error) {
                console.error("[PICKSY] Video render failed:", error);
                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Video rendering failed.",
                  detail: error instanceof Error ? error.message.slice(0, 500) : "Unknown render error."
                }));
              }
            });
          });
        }
      }
    ],
    server: { host: "0.0.0.0", port: 5173, strictPort: true }
  };
});
