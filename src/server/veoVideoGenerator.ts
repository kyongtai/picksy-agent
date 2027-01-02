import { createSign, randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };
let cachedToken = "";
let tokenExpiry = 0;

function credentials(): ServiceAccount {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Veo API is not configured. Add GOOGLE_SERVICE_ACCOUNT_JSON to PICKSY .env.local.");
  let account: ServiceAccount;
  try { account = JSON.parse(raw) as ServiceAccount; }
  catch { throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON."); }
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error("Google service-account JSON is missing project_id, client_email, or private_key.");
  return account;
}

function b64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

async function accessToken(account: ServiceAccount) {
  if (cachedToken && Date.now() < tokenExpiry - 60_000) return cachedToken;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: account.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + claim;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = unsigned + "." + signer.sign(account.private_key, "base64url");
  const response = await fetch(account.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  const data = await response.json() as { access_token?: string; expires_in?: number; error_description?: string };
  if (!response.ok || !data.access_token) throw new Error("Google OAuth token request failed: " + (data.error_description || response.status));
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;
  return cachedToken;
}

async function cleanupExpiredVeoClips(mediaDir: string) {
  const expiry = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of await readdir(mediaDir)) {
      if (!/^[0-9a-f-]{36}\.mp4$/i.test(name)) continue;
      const path = join(mediaDir, name);
      try {
        const info = await stat(path);
        if (info.mtimeMs < expiry) await rm(path, { force: true });
      } catch { /* ignore files removed by another request */ }
    }
  } catch { /* the media folder may not exist yet */ }
}

async function generateClip(prompt: string, token: string, project: string, index: number) {
  const location = "us-central1";
  const model = "veo-3.1-fast-generate-001";
  const base = `https://${location}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/${location}/publishers/google/models/${model}`;
  const start = await fetch(base + ":predictLongRunning", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      instances: [{ prompt }],
      parameters: { aspectRatio: "9:16", durationSeconds: 4, sampleCount: 1, resolution: "720p" }
    })
  });
  const startText = await start.text();
  if (!start.ok) throw new Error(`Veo clip ${index} request failed (HTTP ${start.status}): ${startText.slice(0, 700)}`);
  const operation = JSON.parse(startText) as { name?: string };
  if (!operation.name) throw new Error("Veo did not return an operation name.");
  const deadline = Date.now() + 15 * 60 * 1000;
  let encodedVideo = "";
  while (Date.now() < deadline) {
    await new Promise(resolveDelay => setTimeout(resolveDelay, 5000));
    const poll = await fetch(base + ":fetchPredictOperation", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ operationName: operation.name })
    });
    const pollText = await poll.text();
    if (!poll.ok) throw new Error(`Veo clip ${index} status check failed (HTTP ${poll.status}). Endpoint: ${base}:fetchPredictOperation. Operation: ${operation.name}. Content-Type: ${poll.headers.get("content-type") || "unknown"}. Response: ${pollText.slice(0, 500)}`);
    const result = JSON.parse(pollText) as {
      done?: boolean;
      error?: { message?: string };
      response?: { videos?: Array<{ bytesBase64Encoded?: string; mimeType?: string }> };
    };
    if (result.error) throw new Error("Veo clip " + index + " failed: " + (result.error.message || "unknown model error"));
    if (result.done) {
      encodedVideo = result.response?.videos?.[0]?.bytesBase64Encoded || "";
      break;
    }
  }
  if (!encodedVideo) throw new Error("Veo clip " + index + " completed without inline video bytes. Confirm the Vertex AI Veo response format and project access.");
  if (encodedVideo.length > 350 * 1024 * 1024) throw new Error("Veo clip " + index + " exceeds the 250 MB temporary-file limit.");
  const bytes = Buffer.from(encodedVideo, "base64");
  if (!bytes.length || bytes.length > 250 * 1024 * 1024) throw new Error("Veo clip " + index + " is empty or exceeds 250 MB.");
  const mediaDir = resolve(process.cwd(), ".picksy-media", "veo");
  await mkdir(mediaDir, { recursive: true });
  const mediaId = randomUUID();
  await writeFile(join(mediaDir, mediaId + ".mp4"), bytes);
  return mediaId;
}

export async function generateVeoTestClips(raw: unknown) {
  const data = raw as { productName?: string; category?: string; scenes?: Array<{ visual?: string; narration?: string; onScreen?: string }> } | null;
  const scenes = data?.scenes;
  if (!data || !Array.isArray(scenes) || scenes.length !== 5) throw new Error("Save a complete five-scene storyboard before generating Veo clips.");
  const account = credentials();
  const project = process.env.GOOGLE_CLOUD_PROJECT || account.project_id;
  const mediaDir = resolve(process.cwd(), ".picksy-media", "veo");
  await mkdir(mediaDir, { recursive: true });
  await cleanupExpiredVeoClips(mediaDir);
  const token = await accessToken(account);
  const category = String(data.category || "everyday kitchen").slice(0, 100);
  const product = String(data.productName || "the recommended product").slice(0, 160);
  const scene = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 600) : "";
  const problemPrompt = [
    "Create a polished, photorealistic 4-second vertical 9:16 social video ad shot. Native synchronized audio is required: natural ambient sound and a short, clear American-English voiceover. No music lyrics.",
    "Show a relatable everyday frustration involving generic " + category + " use. Do not show the shortlisted brand or product. One continuous cinematic take, realistic human action, premium commercial lighting, clear subject, natural sound design.",
    "Storyboard direction: " + scene(scenes[0]?.visual) + ". " + scene(scenes[1]?.visual),
    "Speak this concise American-English voiceover clearly: Still dealing with everyday " + category + " hassles?",
    "Avoid logos, text, subtitles, watermarks, split screens, montage, exaggerated failures, unsafe behavior, and unsupported claims."
  ].join("\n");
  const solutionPrompt = [
    "Create a polished, photorealistic 4-second vertical 9:16 social video ad shot. Native synchronized audio is required: natural ambient sound and a short, clear American-English voiceover. No music lyrics.",
    "Show a satisfying, believable problem-to-solution lifestyle moment in the " + category + " category. The exact recommended product does not need to appear; use generic unbranded visuals only. Premium commercial cinematography, natural human movement, coherent continuous shot.",
    "Storyboard direction: " + [2,3,4].map(i => scene(scenes[i]?.visual)).filter(Boolean).join(". "),
    "Speak this concise American-English voiceover clearly: Try this instead. Find the product link in our bio.",
    "The recommendation is " + product + ". End with a clear spoken CTA: Try this instead. Link in bio. Do not render text, logos, subtitles, or watermarks."
  ].join("\n");
  const first = await generateClip(problemPrompt, token, project, 1);
  const second = await generateClip(solutionPrompt, token, project, 2);
  return { mediaIds: [first, second], model: "veo-3.1-fast-generate-001", durationSeconds: 8, generatedSeconds: 8, audio: true };
}
