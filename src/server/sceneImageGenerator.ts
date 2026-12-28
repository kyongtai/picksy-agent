type SceneImageRequest = {
  productName?: string;
  category?: string;
  scene?: { visual?: string; narration?: string; onScreen?: string };
  sceneNumber?: number;
};

type DrawThingsResponse = { images?: string[]; error?: string };

export async function generateSceneImage(input: unknown) {
  const data = input as SceneImageRequest;
  const productName = typeof data?.productName === "string" ? data.productName.trim().slice(0, 160) : "";
  const category = typeof data?.category === "string" ? data.category.trim().slice(0, 100) : "";
  const scene = data?.scene;
  const visual = typeof scene?.visual === "string" ? scene.visual.trim().slice(0, 500) : "";
  const narration = typeof scene?.narration === "string" ? scene.narration.trim().slice(0, 500) : "";
  const onScreen = typeof scene?.onScreen === "string" ? scene.onScreen.trim().slice(0, 120) : "";
  if (!productName || !visual) throw new Error("Product name and scene visual direction are required.");

  const prompt = [
    "Create one polished, photorealistic vertical 9:16 editorial image for a YouTube Shorts product explainer.",
    "Scene direction: " + visual,
    "Product category: " + (category || "everyday consumer product"),
    "Product name: " + productName,
    narration ? "Story context: " + narration : "",
    onScreen ? "Scene topic: " + onScreen : "",
    "Composition: one clear focal subject, realistic lighting, premium commercial photography, clean uncluttered background, visually compelling, safe and plausible everyday context.",
    "Do not add any text, letters, captions, logos, watermarks, brand marks, UI, collage panels, borders, or extra products.",
    "Do not invent technical features, labels, materials, dimensions, controls, or product-specific details not explicitly described in the scene direction.",
    "If the exact product appearance is unknown, create a generic contextual illustration and do not pretend it is an exact photograph of the real product."
  ].filter(Boolean).join("\n");

  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:7860/sdapi/v1/txt2img", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        negative_prompt: "text, letters, watermark, logo, distorted object, extra fingers, duplicate product, collage, frame, border, incorrect product controls",
        seed: -1,
        steps: 20,
        width: 768,
        height: 1344,
        cfg_scale: 5
      }),
      signal: AbortSignal.timeout(240000)
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "connection failed";
    throw new Error("Cannot reach Draw Things on 127.0.0.1:7860. Open Draw Things and enable its HTTP API server. " + message);
  }
  const raw = await response.text();
  if (!response.ok) throw new Error("Draw Things returned HTTP " + response.status + ": " + raw.slice(0, 350));
  let result: DrawThingsResponse;
  try { result = JSON.parse(raw) as DrawThingsResponse; }
  catch { throw new Error("Draw Things returned an invalid response."); }
  const image = result.images?.[0];
  if (!image || typeof image !== "string") throw new Error("Draw Things did not return an image. Check that a compatible image model is loaded in the app.");
  const base64 = image.replace(/^data:image\/\w+;base64,/, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(base64) || base64.length > 10_000_000) throw new Error("Generated image is invalid or exceeds the 7 MB limit.");
  return { image: "data:image/png;base64," + base64, sceneNumber: data.sceneNumber ?? 0 };
}
