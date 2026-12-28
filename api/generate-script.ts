import { generateContentPlan } from "../src/server/planGenerator";

declare const process: { env: Record<string, string | undefined> };
type RequestLike = { method?: string; body?: unknown; headers: Record<string, string | string[] | undefined> };
type ResponseLike = { status(code: number): ResponseLike; json(body: unknown): void };

export default async function handler(req: RequestLike, res: ResponseLike) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  if (typeof origin !== "string" || typeof host !== "string" || new URL(origin).host !== host) {
    return res.status(403).json({ error: "Request origin not allowed." });
  }
  const result = await generateContentPlan(req.body, process.env.OPENROUTER_API_KEY || "");
  return res.status(result.status).json(result.body);
}
