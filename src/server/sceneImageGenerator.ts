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
  if (!productName || !category || !visual) throw new Error("Product category and scene visual direction are required.");

  const prompt = [
    "Create a polished, photorealistic vertical 9:16 editorial lifestyle image for a YouTube Shorts product explainer.",
    "IMPORTANT VISUAL POLICY: This video intentionally does NOT show the shortlisted product. Create only a generic illustrative scene about the product CATEGORY or the everyday problem/use case. Do not depict, imitate, approximate, or reconstruct the shortlisted product.",
    "Do not show the shortlisted product name, brand, logo, packaging, trademark, recognizable model, or a product that could be mistaken for the linked item. Use neutral generic objects only when needed to communicate the category-level situation.",
    "The scene direction below is the primary instruction. Make the location, action, props, camera angle, lighting, and composition clearly express this specific story beat. Each scene must be visually distinct from the others.",
    "Scene " + String(data.sceneNumber ?? 1) + " of 5.",
    "Product category for context only: " + category,
    "Shortlisted item name for context only; DO NOT depict it: " + productName,
    "Scene direction: " + visual,
    narration ? "Narrative context: " + narration : "",
    onScreen ? "Text topic (do not render text in image): " + onScreen : "",
    "Use realistic everyday environments, natural human actions when appropriate, clear visual storytelling, and premium commercial photography.",
    "No text, letters, captions, logos, watermarks, brand marks, product hero shot, exact product replica, collage panels, borders, or UI."
  ].filter(Boolean).join("\n");

  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:7860/sdapi/v1/txt2img", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        negative_prompt: "shortlisted product, branded product, recognizable branded appliance, product packaging, logo, trademark, exact product replica, product hero shot, text, letters, watermark, collage, frame, border, distorted hands, extra fingers",
        seed: -1,
        steps: 18,
        width: 768,
        height: 1344,
        cfg_scale: 5
      }),
      signal: AbortSignal.timeout(600000)
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("Draw Things image generation exceeded the 10-minute limit. Try again with Draw Things idle.");
    }
    const message = error instanceof Error ? error.message : "unknown network error";
    throw new Error("Could not connect to Draw Things at 127.0.0.1:7860. Check that its HTTP API server is still running. " + message);
  }
  const raw = await response.text();
  if (!response.ok) throw new Error("Draw Things text-to-image returned HTTP " + response.status + ": " + raw.slice(0, 350));
  let result: DrawThingsResponse;
  try { result = JSON.parse(raw) as DrawThingsResponse; }
  catch { throw new Error("Draw Things returned an invalid text-to-image response."); }
  const image = result.images?.[0];
  if (!image || typeof image !== "string") throw new Error("Draw Things did not return an image. Check that a compatible image model is loaded in the app.");
  const base64 = image.replace(/^data:image\\/\\w+;base64,/, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(base64) || base64.length > 10_000_000) throw new Error("Generated image is invalid or exceeds the 7 MB limit.");
  return { image: "data:image/png;base64," + base64, sceneNumber: data.sceneNumber ?? 0 };
}
