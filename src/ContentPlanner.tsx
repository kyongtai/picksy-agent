import { useEffect, useMemo, useState } from "react";
import { Check, Copy, FileText, RotateCcw, Save, WandSparkles, LoaderCircle, Sparkles, Clapperboard, Download } from "lucide-react";
import type { ProductCandidate } from "./types";

type Scene = { time: string; visual: string; narration: string; onScreen: string };
type Plan = { title: string; hook: string; script: string; scenes: Scene[]; updatedAt: string };
type Props = { products: ProductCandidate[] };

const storageKey = "picksy-content-plans";

async function createProductReferenceImage(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read the product reference image.")); };
    image.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 1344;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the product reference image.");
  context.fillStyle = "#eeeeee";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(680 / source.width, 1040 / source.height);
  const width = Math.round(source.width * scale);
  const height = Math.round(source.height * scale);
  context.drawImage(source, Math.round((canvas.width - width) / 2), Math.round((canvas.height - height) / 2), width, height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

function starterPlan(product: ProductCandidate): Plan {
  const name = product.name.trim() || "[Product name]";
  return {
    title: name + " | A smarter everyday find",
    hook: "Could this make an everyday task a little easier?",
    script: [
      "Could this make an everyday task a little easier?",
      "Meet " + name + ".",
      "[Add one specific product feature here only after verifying it from a reliable source.]",
      "[Explain the practical use case without claiming personal experience.]",
      "Check the product details and decide if it fits your needs."
    ].join("\n\n"),
    scenes: [
      { time: "0–3s", visual: "Show the verified product image. Start with a tight crop and a clear subject.", narration: "Could this make an everyday task a little easier?", onScreen: "A useful everyday find?" },
      { time: "3–7s", visual: "Show the full product image; keep its real appearance unchanged.", narration: "Meet " + name + ".", onScreen: name },
      { time: "7–15s", visual: "Show a close-up of a documented feature. Use only an asset whose usage rights are confirmed.", narration: "[Insert a sourced, verified product feature.]", onScreen: "[Verified feature]" },
      { time: "15–25s", visual: "Show a realistic use-case image or licensed product media. Do not imply personal testing.", narration: "[Describe who may find this useful and why, based on verified facts.]", onScreen: "[Practical use case]" },
      { time: "25–30s", visual: "Return to the product image with a simple end card.", narration: "Check the product details and decide if it fits your needs.", onScreen: "Product details in description · Affiliate link disclosure" }
    ],
    updatedAt: new Date().toISOString()
  };
}

export default function ContentPlanner({ products }: Props) {
  const eligible = useMemo(() => products.filter(p => p.status === "Shortlisted"), [products]);
  const [productId, setProductId] = useState(eligible[0]?.id ?? "");
  const product = eligible.find(p => p.id === productId) ?? eligible[0];
  const [plans, setPlans] = useState<Record<string, Plan>>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { return {}; }
  });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [saved, setSaved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [generatedModel, setGeneratedModel] = useState("");
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [productImage, setProductImage] = useState<File | null>(null);
  const [productImageUrl, setProductImageUrl] = useState("");
  const [sceneImages, setSceneImages] = useState<Array<string | null>>([null, null, null, null, null]);
  const [generatingImages, setGeneratingImages] = useState(false);
  const [imageGenerationError, setImageGenerationError] = useState("");
  const [imageGenerationProgress, setImageGenerationProgress] = useState(0);
  const [imageGenerationScene, setImageGenerationScene] = useState(0);

  useEffect(() => {
    if (!product) { setPlan(null); return; }
    setProductId(product.id);
    setPlan(plans[product.id] ?? starterPlan(product));
    setSaved(Boolean(plans[product.id]));
    setGenerationError("");
    setGeneratedModel("");
    setRenderError("");
    setVideoUrl("");
    setProductImage(null);
    setProductImageUrl("");
  }, [product?.id]);

  useEffect(() => () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);

  const update = (patch: Partial<Plan>) => {
    setPlan(current => current ? { ...current, ...patch } : current);
    setSaved(false);
    setVideoUrl("");
    setRenderError("");
  };
  const save = () => {
    if (!product || !plan) return;
    const next = { ...plans, [product.id]: { ...plan, updatedAt: new Date().toISOString() } };
    setPlans(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
    setSaved(true);
  };
  const reset = () => {
    if (product) {
      setPlan(starterPlan(product));
      setSaved(false);
      setGenerationError("");
      setGeneratedModel("");
      setRenderError("");
      setVideoUrl("");
    }
  };
  const copyScript = async () => {
    if (plan) await navigator.clipboard.writeText(plan.script);
  };
  const generate = async () => {
    if (!product || generating) return;
    setGenerating(true);
    setGenerationError("");
    setGeneratedModel("");
    setVideoUrl("");
    setRenderError("");
    try {
      const response = await fetch("/api/generate-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: product.name, category: product.category, asin: product.asin, url: product.url,
          notes: product.notes, verification: product.verification
        })
      });
      const responseText = await response.text();
      let data: { error?: string; detail?: string; plan?: Omit<Plan, "updatedAt">; model?: string };
      try {
        data = responseText.trim()
          ? JSON.parse(responseText) as typeof data
          : { error: `The server returned an empty response (HTTP ${response.status}).` };
      } catch {
        data = { error: `The server returned an invalid response (HTTP ${response.status}).`, detail: responseText.slice(0, 300) };
      }
      if (!response.ok || !data.plan) {
        const detail = data.detail ? ` — ${data.detail}` : "";
        throw new Error((data.error || "AI generation failed.") + detail);
      }
      setPlan({ ...data.plan, updatedAt: new Date().toISOString() });
      setSaved(false);
      setGeneratedModel(data.model || "OpenRouter free model");
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI generation failed. Please try again.");
    } finally {
      setGenerating(false);
    }
  };
  const generateSceneImages = async () => {
    if (!product || !plan || !saved || !productImage || generatingImages || plan.scenes.length !== 5) return;
    setGeneratingImages(true);
    setImageGenerationError("");
    setImageGenerationProgress(0);
    setImageGenerationScene(1);
    setSceneImages([null, null, null, null, null]);
    setVideoUrl("");
    try {
      const productReference = await createProductReferenceImage(productImage);
      const generated: Array<string | null> = [null, null, null, null, null];
      for (let i = 0; i < 5; i++) {
        setImageGenerationScene(i + 1);
        const response = await fetch("/api/generate-scene-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productName: product.name, category: product.category, productImage: productReference, sceneNumber: i + 1, scene: plan.scenes[i] })
        });
        const responseText = await response.text();
        let data: { image?: string; error?: string; detail?: string };
        try { data = JSON.parse(responseText) as typeof data; }
        catch { data = { error: "The image generator returned an invalid response." }; }
        if (!response.ok || !data.image) throw new Error(`Scene ${i + 1}: ${data.detail || data.error || "Image generation failed."}`);
        const compressed = await new Promise<string>((resolve, reject) => {
          const image = new Image();
          image.onload = () => {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 900 / image.width);
            canvas.width = Math.round(image.width * scale);
            canvas.height = Math.round(image.height * scale);
            const context = canvas.getContext("2d");
            if (!context) { reject(new Error("Could not prepare generated image.")); return; }
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/jpeg", 0.82));
          };
          image.onerror = () => reject(new Error("Could not process generated scene image."));
          image.src = data.image!;
        });
        generated[i] = compressed;
        setSceneImages([...generated]);
        setImageGenerationProgress(i + 1);
      }
    } catch (error) {
      setImageGenerationError(error instanceof Error ? error.message : "Scene image generation failed.");
    } finally {
      setGeneratingImages(false);
      setImageGenerationScene(0);
    }
  };
  const renderVideo = async () => {
    if (!product || !plan || !saved || rendering) return;
    setRendering(true);
    setRenderError("");
    setVideoUrl("");
    try {
      const imageData = productImage ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the product image."));
        reader.onerror = () => reject(new Error("Could not read the product image."));
        reader.readAsDataURL(productImage);
      }) : undefined;
      const response = await fetch("/api/render-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: plan.title, productName: product.name, scenes: plan.scenes, productImage: imageData, sceneImages })
      });
      if (!response.ok) {
        let message = `Video rendering failed (HTTP ${response.status}).`;
        try {
          const data = await response.json() as { error?: string; detail?: string };
          message = [data.error, data.detail].filter(Boolean).join(" — ") || message;
        } catch { /* keep HTTP fallback */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("The renderer returned an empty video file.");
      setVideoUrl(URL.createObjectURL(blob));
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "Video rendering failed.");
    } finally {
      setRendering(false);
    }
  };

  if (!eligible.length) return <div className="empty-state"><div className="empty-icon"><FileText/></div><div className="eyebrow">CONTENT PLANNING</div><h1>No shortlisted products yet.</h1><p>Complete the product review and shortlist a candidate in Discover. It will appear here for script and scene planning.</p><span>WAITING FOR SHORTLIST</span></div>;
  if (!product || !plan) return null;

  const updateScene = (index: number, patch: Partial<Scene>) => {
    update({ scenes: plan.scenes.map((scene, i) => i === index ? { ...scene, ...patch } : scene) });
  };

  return <div className="planner">
    <div className="page-heading"><div><div className="eyebrow">PHASE 2 · CONTENT PLANNING</div><h1>Build your Short.</h1><p>Generate an English script and a scene-by-scene production brief.</p></div><div className="planner-actions">
      <button className="primary" onClick={generate} disabled={generating}><WandSparkles size={15}/>{generating ? "Generating..." : "Generate with AI"}</button>
      <button className="secondary" onClick={reset} disabled={generating || rendering}><RotateCcw size={15}/> Reset draft</button>
      <button className="secondary" onClick={save} disabled={generating || rendering}><Save size={15}/> {saved ? "Saved" : "Save plan"}</button>
      <button className="primary" onClick={renderVideo} disabled={!saved || generating || rendering}><Clapperboard size={15}/>{rendering ? "Rendering..." : "Render MP4"}</button>
    </div></div>
    <div className="planner-product"><div><span>SHORTLISTED PRODUCT</span><strong>{product.name}</strong><small>{product.category} · ASIN {product.asin}</small></div><select aria-label="Select shortlisted product" value={product.id} onChange={e => setProductId(e.target.value)}>{eligible.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    {generationError && <div className="planner-error" role="alert"><b>AI generation failed.</b> {generationError}</div>}
    {generatedModel && <div className="planner-generated"><Sparkles size={14}/> Generated with {generatedModel}. Review every product claim before use.</div>}
    {generating && <div className="planner-loading"><LoaderCircle size={16}/> Creating your English script and five-scene storyboard…</div>}
    {renderError && <div className="planner-error" role="alert"><b>MP4 rendering failed.</b> {renderError}</div>}
    {rendering && <div className="planner-loading"><LoaderCircle size={16}/> Rendering five scenes into a 1080 × 1920 MP4…</div>}
    <div className="planner-grid">
      <section className="planner-panel"><div className="planner-panel-head"><div><span>01 · VIDEO CONCEPT</span><h2>Creative direction</h2></div><WandSparkles size={18}/></div>
        <label>Working title<input value={plan.title} onChange={e => update({title:e.target.value})}/></label>
        <label>Opening hook<input value={plan.hook} onChange={e => update({hook:e.target.value})}/></label>
        <label>English voiceover script<textarea className="script-area" value={plan.script} onChange={e => update({script:e.target.value})}/></label>
        <div className="planner-foot"><span>Draft only · Verify every factual product claim before approval.</span><button className="secondary" onClick={copyScript}><Copy size={14}/> Copy script</button></div>
      </section>
      <section className="planner-panel"><div className="planner-panel-head"><div><span>02 · STORYBOARD</span><h2>Scene breakdown</h2></div><span className="scene-count">5 SCENES · ~30 SEC</span></div>
        <div className="scene-list">{plan.scenes.map((scene, i) => <article className="scene-card" key={i}><div className="scene-number">{String(i+1).padStart(2,"0")}</div><div className="scene-fields"><div className="scene-meta"><b>Scene {i+1}</b><input aria-label={`Scene ${i+1} timing`} value={scene.time} onChange={e=>updateScene(i,{time:e.target.value})}/></div><label>Visual direction<textarea value={scene.visual} onChange={e=>updateScene(i,{visual:e.target.value})}/></label><label>Voiceover<textarea value={scene.narration} onChange={e=>updateScene(i,{narration:e.target.value})}/></label><label>On-screen text<input value={scene.onScreen} onChange={e=>updateScene(i,{onScreen:e.target.value})}/></label></div></article>)}</div>
      </section>
    </div>
    <div className="planner-warning"><Check size={16}/><span><b>Human review required.</b> AI output is a creative draft, not independent fact verification. Use only sourced product claims, confirm asset rights, and approve the script before production.</span></div>
    <section className="planner-panel render-panel">
      <div className="planner-panel-head"><div><span>03 · VIDEO OUTPUT</span><h2>MP4 preview</h2></div><Clapperboard size={18}/></div>
      <div className="product-image-upload">
        <div><b>01 · Product reference image (required)</b><p>Upload a product photo you have permission to use. Each Draw Things request will use this image as its img2img reference so the product's shape and appearance stay closer to the real item. Amazon listing images are not automatically cleared for video use.</p></div>
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload permitted product reference image" onChange={e => { const file = e.target.files?.[0] ?? null; if (file && file.size > 8 * 1024 * 1024) { setRenderError("Image must be 8 MB or smaller."); e.target.value = ""; return; } setRenderError(""); setProductImage(file); setProductImageUrl(file ? URL.createObjectURL(file) : ""); setSceneImages([null, null, null, null, null]); setImageGenerationProgress(0); setVideoUrl(""); }} />
        {productImageUrl && <div className="product-image-preview"><img src={productImageUrl} alt="Selected product reference" /><button className="secondary" type="button" onClick={() => { setProductImage(null); setProductImageUrl(""); setSceneImages([null, null, null, null, null]); setImageGenerationProgress(0); setVideoUrl(""); }}>Remove image</button></div>}
      </div>
      <div className="product-image-upload">
        <div><b>02 · Generate five scene images</b><p>Draw Things uses image-to-image with the uploaded product reference and each storyboard scene description. Keep Draw Things open with its HTTP API server enabled on port 7860. Images remain temporary and are not saved to the product record.</p></div>
        <button className="primary" type="button" onClick={generateSceneImages} disabled={!saved || !productImage || generatingImages || rendering}><WandSparkles size={14}/>{generatingImages ? `Generating ${imageGenerationProgress}/5…` : "Generate 5 scene images"}</button>
        {generatingImages && <div className="scene-generation-status" role="status" aria-live="polite"><div className="scene-generation-status-line"><LoaderCircle size={15}/><b>Scene {imageGenerationScene} of 5</b><span>{imageGenerationProgress} / 5 completed</span></div><div className="scene-generation-track"><div className="scene-generation-fill" style={{ width: `${imageGenerationProgress * 20}%` }}/></div><p>Draw Things is generating the current scene using the product reference. Keep this page open.</p></div>}
        {!generatingImages && imageGenerationProgress === 5 && !imageGenerationError && <div className="scene-generation-done" role="status">5개 장면 이미지 생성 완료</div>}
        {imageGenerationError && <div className="planner-error" role="alert">{imageGenerationError}</div>}
        {sceneImages.some(Boolean) && <div className="scene-image-grid">{sceneImages.map((image, i) => <div className="scene-image-preview" key={i}><b>Scene {i + 1}</b>{image ? <img src={image} alt={`AI generated scene ${i + 1}`} /> : <span>Not generated</span>}</div>)}</div>}
      </div>
      {!saved && <p className="render-note">Save the current plan before rendering.</p>}
      {saved && !videoUrl && <p className="render-note">Creates a 30-second vertical draft with separate scene images, slow zoom, scene fades and captions. Generated scene images take priority; a permitted product photo fills any missing scene. Voice audio is not included yet.</p>}
      {videoUrl && <><video className="render-video" src={videoUrl} controls playsInline/><div className="render-download"><a className="secondary" href={videoUrl} download={`${product.asin || "picksy"}-short-draft.mp4`}><Download size={15}/> Download MP4</a><span>1080 × 1920 · 30 sec · Silent draft</span></div></>}
    </section>
  </div>;
}
