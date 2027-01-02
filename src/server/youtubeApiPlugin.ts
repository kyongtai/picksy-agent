import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Plugin } from "vite";
import {
  beginYoutubeOAuth, completeYoutubeOAuth, getYoutubeStatus,
  removeYoutubeConnection, saveYoutubeClientConfig, uploadYoutubeVideo
} from "./youtubeApi";

const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
function sendJson(res: import("node:http").ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
function sameOrigin(req: import("node:http").IncomingMessage) {
  try {
    const origin = req.headers.origin;
    const host = req.headers.host;
    return Boolean(origin && host && new URL(origin).host === host);
  } catch { return false; }
}
async function readJsonBody(req: import("node:http").IncomingMessage, maxBytes = 12000) {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error("요청 데이터가 너무 큽니다.");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export function youtubeApiPlugin(): Plugin {
  return {
    name: "picksy-youtube-api",
    configureServer(server) {
      server.middlewares.use("/api/youtube/status", async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
        sendJson(res, 200, await getYoutubeStatus());
      });
      server.middlewares.use("/api/youtube/config", async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
        if (!sameOrigin(req)) return sendJson(res, 403, { error: "Request origin not allowed." });
        try {
          const data = await readJsonBody(req, 5000);
          await saveYoutubeClientConfig(data);
          sendJson(res, 200, { configured: true, message: "OAuth 설정을 이 Mac의 로컬 저장소에 안전하게 저장했습니다." });
        } catch (error) { sendJson(res, 400, { error: error instanceof Error ? error.message : "OAuth 설정 저장 실패" }); }
      });
      server.middlewares.use("/api/youtube/connect", async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
        try {
          const host = req.headers.host || "";
          if (!/^127\.0\.0\.1:5173$/.test(host)) throw new Error("PICKSY를 http://127.0.0.1:5173 에서 실행한 뒤 다시 연결하세요.");
          const url = await beginYoutubeOAuth(host);
          res.statusCode = 302; res.setHeader("Location", url); res.end();
        } catch (error) { sendJson(res, 400, { error: error instanceof Error ? error.message : "Google 인증을 시작할 수 없습니다." }); }
      });
      server.middlewares.use("/api/youtube/oauth/callback", async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
        const url = new URL(req.url || "/", "http://127.0.0.1:5173");
        const error = url.searchParams.get("error");
        if (error) {
          res.statusCode = 400; res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end("<!doctype html><html><body><h2>YouTube 연결이 취소되었습니다.</h2><p>이 창을 닫고 PICKSY에서 다시 시도하세요.</p></body></html>"); return;
        }
        try {
          const code = url.searchParams.get("code") || "";
          const state = url.searchParams.get("state") || "";
          await completeYoutubeOAuth(code, state, req.headers.host || "");
          res.statusCode = 200; res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end("<!doctype html><html><body><h2>PICKSY YouTube 연결 완료</h2><p>이 창을 닫고 PICKSY로 돌아가세요.</p><script>setTimeout(()=>window.close(),1200)</script></body></html>");
        } catch (error) {
          res.statusCode = 400; res.setHeader("Content-Type", "text/html; charset=utf-8");
          const message = (error instanceof Error ? error.message : "OAuth callback failed").replace(/[&<>"]/g, "");
          res.end(`<!doctype html><html><body><h2>YouTube 연결 실패</h2><p>${message}</p><p>이 창을 닫고 PICKSY에서 다시 시도하세요.</p></body></html>`);
        }
      });
      server.middlewares.use("/api/youtube/disconnect", async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
        if (!sameOrigin(req)) return sendJson(res, 403, { error: "Request origin not allowed." });
        await removeYoutubeConnection();
        sendJson(res, 200, { connected: false });
      });
      server.middlewares.use("/api/youtube/upload", async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
        if (!sameOrigin(req)) return sendJson(res, 403, { error: "Request origin not allowed." });
        const encoded = req.headers["x-picksy-metadata"];
        if (typeof encoded !== "string") return sendJson(res, 400, { error: "업로드 메타데이터가 없습니다." });
        let metadata: { title?: string; description?: string; tags?: string[]; privacyStatus?: string };
        try { metadata = JSON.parse(decodeURIComponent(encoded)); }
        catch { return sendJson(res, 400, { error: "업로드 메타데이터 형식이 올바르지 않습니다." }); }
        if (!metadata.title?.trim() || !metadata.description?.trim()) return sendJson(res, 400, { error: "영상 제목과 설명을 입력하세요." });
        const declaredLength = Number(req.headers["content-length"] || 0);
        if (declaredLength > MAX_UPLOAD_BYTES) return sendJson(res, 413, { error: "영상 파일은 512MB 이하여야 합니다." });
        const filePath = join(tmpdir(), `picksy-youtube-${randomUUID()}.mp4`);
        let total = 0;
        const limiter = new Transform({
          transform(chunk, _encoding, callback) {
            total += chunk.length;
            if (total > MAX_UPLOAD_BYTES) callback(new Error("영상 파일은 512MB 이하여야 합니다."));
            else callback(null, chunk);
          }
        });
        try {
          await pipeline(req, limiter, createWriteStream(filePath, { flags: "wx", mode: 0o600 }));
          const result = await uploadYoutubeVideo({
            filePath, title: metadata.title.trim(), description: metadata.description.trim(),
            tags: Array.isArray(metadata.tags) ? metadata.tags : [],
            privacyStatus: metadata.privacyStatus
          });
          sendJson(res, 200, result);
        } catch (error) {
          if (!res.headersSent) sendJson(res, 502, { error: error instanceof Error ? error.message : "YouTube 업로드 실패" });
        } finally { await unlink(filePath).catch(() => undefined); }
      });
    }
  };
}
