type SceneImageRequest = {
  productName?: string;
  category?: string;
  productImage?: string;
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
  const imageMatch = typeof data?.productImage === "string"
    ? data.productImage.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/)
    : null;
  if (!productName || !visual) throw new Error("Product name and scene visual direction are required.");
  if (!imageMatch || data.productImage!.length > 11_500_000) {
    throw new Error("Upload a permitted product reference image (maximum 8 MB) before generating scenes.");
  }

  const prompt = [
    "Create a polished, photorealistic vertical 9:16 commercial scene for a YouTube Shorts product explainer.",
    "IMPORTANT: The supplied init image is the actual product reference. Keep the product itself visually faithful to that reference: same silhouette, proportions, color, visible parts, controls, labels and construction. Do not redesign, replace, stylize, duplicate, or invent product details.",
    "The reference image is provided ONLY to preserve the product's identity and appearance. Do NOT copy its studio background, framing, camera angle, lighting setup, or empty-space layout. Build a genuinely new scene from the scenario below.",
    "The scene direction is the primary instruction for the environment and action. Make the background, setting, camera distance/angle, lighting, and supporting props clearly reflect this specific scene. Each of the five scenes must look meaningfully different when its scene direction differs.",
    "Keep the product as the same model, but naturally place it in the described environment. Show the product being used only when the scene direction explicitly describes a plausible use; otherwise stage it in the described context.",
    "Scene " + String(data.sceneNumber ?? 1) + " of 5. Scene direction: " + visual,
    "Product category: " + (category || "everyday consumer product"),
    "Product name: " + productName,
    narration ? "Story context: " + narration : "",
    onScreen ? "Scene topic: " + onScreen : "",
    "Composition: one clear focal subject, realistic lighting, premium commercial photography, clean uncluttered background, plausible everyday context.",
    "Do not add text, letters, captions, logos, watermarks, brand marks, UI, collage panels, borders, or extra products.",
    "Never invent technical features, materials, dimensions, controls, labels, or performance claims."
  ].filter(Boolean).join("\n");

  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:7860/sdapi/v1/img2img", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        negative_prompt: "different product model, redesigned product, changed product silhouette, changed product color, missing product components, extra product components, duplicate product, copied reference background, same studio backdrop, same framing as reference, text, letters, watermark, logo, collage, frame, border, distorted object",
        init_images: [imageMatch[2]],
        denoising_strength: 0.58,
        seed: -1,
        steps: 16,
        width: 768,
        height: 1344,
        cfg_scale: 5
      }),
      signal: AbortSignal.timeout(600000)
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("Draw Things image generation exceeded the 10-minute limit. The API connection is working, but this image took too long to generate. Try again with Draw Things idle.");
    }
    const message = error instanceof Error ? error.message : "unknown network error";
    throw new Error("Could not connect to Draw Things at 127.0.0.1:7860. Check that its HTTP API server is still running. " + message);
  }
  const raw = await response.text();
  if (!response.ok) throw new Error("Draw Things image-to-image returned HTTP " + response.status + ": " + raw.slice(0, 350));
  let result: DrawThingsResponse;
  try { result = JSON.parse(raw) as DrawThingsResponse; }
  catch { throw new Error("Draw Things returned an invalid image-to-image response."); }
  const image = result.images?.[0];
  if (!image || typeof image !== "string") throw new Error("Draw Things did not return an image. Check that a compatible image model is loaded in the app.");
  const base64 = image.replace(/^data:image\/\w+;base64,/, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(base64) || base64.length > 10_000_000) throw new Error("Generated image is invalid or exceeds the 7 MB limit.");
  return { image: "data:image/png;base64," + base64, sceneNumber: data.sceneNumber ?? 0 };
}
