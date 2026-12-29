type ReferenceRequest = { name?: string; category?: string; url?: string; asin?: string; notes?: string };
type DrawThingsResponse = { images?: string[]; error?: string };

function clean(value: string, max: number) {
  return value.replace(/<[^>]*>/g, " ").replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ").trim().slice(0, max);
}

async function readListing(url: string) {
  const parsed = new URL(url);
  if (parsed.hostname !== "amazon.com" && !parsed.hostname.endsWith(".amazon.com")) {
    throw new Error("Only Amazon.com listing URLs are supported.");
  }
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; PICKSYStudio/1.0)", "Accept-Language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return "";
    const html = (await response.text()).slice(0, 1_500_000);
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const bullets = [...html.matchAll(/<li[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/gi)].slice(0, 12).map(m => clean(m[1], 300));
    const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1] || "";
    const productTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] || title;
    return [clean(productTitle, 300), clean(description, 700), ...bullets].filter(Boolean).join("\n").slice(0, 2500);
  } catch {
    return "";
  }
}

export async function generateProductReferenceImage(raw: unknown) {
  const data = (raw && typeof raw === "object" ? raw : {}) as ReferenceRequest;
  const name = typeof data.name === "string" ? data.name.trim().slice(0, 160) : "";
  const category = typeof data.category === "string" ? data.category.trim().slice(0, 100) : "";
  const url = typeof data.url === "string" ? data.url.trim().slice(0, 500) : "";
  const asin = typeof data.asin === "string" ? data.asin.trim().slice(0, 20) : "";
  const notes = typeof data.notes === "string" ? data.notes.trim().slice(0, 1800) : "";
  if (!name || !url) throw new Error("Product name and Amazon listing URL are required.");
  const listingDetails = await readListing(url);
  const productContext = [name, category, asin, listingDetails, notes].filter(Boolean).join("\n").slice(0, 3500);
  const prompt = [
    "TASK: Recreate the real retail product described in the Amazon listing as faithfully as possible. This is a product-identity reproduction task, NOT a redesign or a new product concept.",
    "Create one photorealistic commercial studio product photograph in portrait 9:16. The product must remain immediately recognizable as the exact listed model.",
    "Match the product's defining appearance as closely as the available listing information allows: overall silhouette, dimensions and proportions, body geometry, color, finish, material appearance, component layout, openings, seams, buttons, switches, knobs, handles, lids, feet, cables and accessories. Preserve the number, shape, relative size and exact placement of visible parts whenever described. Do not substitute a generic product from the same category.",
    "Do not beautify, modernize, simplify, stylize, redesign, or creatively reinterpret the product. Do not change its shape, proportions, color scheme, construction, or arrangement of parts. Do not invent features, accessories, controls, certifications, performance details, or product claims.",
    "Reproduce visible branding, labels, and printed markings only when their exact appearance or wording is explicitly available in the listing information. Never invent or approximate unreadable brand text.",
    "Show one complete product, large and unobstructed, from a clear three-quarter front view on a plain light neutral studio background. Use realistic materials, accurate edges and soft commercial product lighting. No people, hands, packaging, props, extra objects, collage, decorative graphics, or watermark.",
    "Amazon listing information (use this as the factual source of truth):\\n" + productContext,
    "The result will be used as the master visual reference for five consistent video scenes. Product identity and fidelity are more important than artistic creativity."
  ].join("\\n\\n");

  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:7860/sdapi/v1/txt2img", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        negative_prompt: "different product, imaginary features, extra buttons, extra parts, duplicate object, multiple products, text, letters, logo, watermark, packaging, hands, person, illustration, cartoon, collage, border",
        steps: 20,
        width: 768,
        height: 1344,
        cfg_scale: 5,
        seed: -1
      }),
      signal: AbortSignal.timeout(600000)
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "network error";
    throw new Error("Could not connect to Draw Things at 127.0.0.1:7860. Keep its HTTP API server running. " + message);
  }
  const rawText = await response.text();
  if (!response.ok) throw new Error("Draw Things reference generation returned HTTP " + response.status + ": " + rawText.slice(0, 300));
  let result: DrawThingsResponse;
  try { result = JSON.parse(rawText) as DrawThingsResponse; }
  catch { throw new Error("Draw Things returned an invalid reference-image response."); }
  const image = result.images?.[0];
  if (!image || typeof image !== "string") throw new Error("Draw Things did not return a reference image. Check that an image model is loaded.");
  const base64 = image.replace(/^data:image\/\w+;base64,/, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(base64) || base64.length > 10_000_000) throw new Error("Generated reference image is invalid or too large.");
  return { image: "data:image/png;base64," + base64, listingDetailsAvailable: Boolean(listingDetails) };
}
