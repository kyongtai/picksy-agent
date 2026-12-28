import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { generateContentPlan } from "./src/server/planGenerator";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [
      react(),
      {
        name: "picksy-local-ai-api",
        configureServer(server) {
          server.middlewares.use("/api/generate-script", (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ error: "Method not allowed." }));
              return;
            }
            const origin = req.headers.origin;
            const host = req.headers.host;
            if (!origin || !host || new URL(origin).host !== host) {
              res.statusCode = 403;
              res.end(JSON.stringify({ error: "Request origin not allowed." }));
              return;
            }
            let body = "";
            let tooLarge = false;
            req.on("data", chunk => {
              body += chunk;
              if (body.length > 12000 && !tooLarge) {
                tooLarge = true;
                res.statusCode = 413;
                res.end(JSON.stringify({ error: "Request is too large." }));
                req.destroy();
              }
            });
            req.on("end", async () => {
              if (tooLarge) return;
              try {
                const result = await generateContentPlan(JSON.parse(body), env.OPENROUTER_API_KEY || "");
                res.statusCode = result.status;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result.body));
              } catch {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Invalid JSON request." }));
              }
            });
          });
        }
      }
    ],
    server: { host: "127.0.0.1" }
  };
});
