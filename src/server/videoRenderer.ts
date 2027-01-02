import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type RenderScene = { time?: string; visual?: string; narration?: string; onScreen?: string };
type RenderRequest = {
  title?: string;
  productName?: string;
  scenes?: RenderScene[];
  productImage?: string;
  sceneImages?: Array<string | null>;
  sceneVideoIds?: Array<string | null>;
};
const backgrounds = ["0x182235", "0x202b32", "0x292438", "0x1e302e", "0x182235"];

function safeText(value: unknown, fallback: string, max = 700) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max) || fallback
    : fallback;
}
function wrap(value: string, maxChars: number) {
  const words = value.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? line + " " + word : word;
    if (next.length > maxChars && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 5).join("\n");
}
function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    child.stderr.on("data", chunk => {
      errorText += String(chunk);
      if (errorText.length > 5000) errorText = errorText.slice(-5000);
    });
    child.on("error", error => reject(new Error(error.message)));
    child.on("close", code => code === 0 ? resolve() : reject(new Error(errorText.trim() || `ffmpeg exited with code ${code}`)));
  });
}
function decodeProductImage(value: unknown): { bytes: Buffer; extension: string } | null {
  if (typeof value !== "string") return null;
  if (value.length > 11_500_000) throw new Error("Image must be 8 MB or smaller.");
  const match = value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("Upload or generate a PNG, JPG, or WebP image (maximum 8 MB).");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error("Image must be 8 MB or smaller.");
  return { bytes, extension: match[1] === "jpeg" ? "jpg" : match[1] };
}

export async function renderShortVideo(input: unknown): Promise<Buffer> {
  const data = input as RenderRequest;
  if (!data || !Array.isArray(data.scenes) || data.scenes.length !== 5) {
    throw new Error("A saved five-scene storyboard is required.");
  }
  const title = safeText(data.title, "PICKSY Short", 120);
  const product = safeText(data.productName, "Product", 100);
  const scenes = data.scenes.map(scene => ({
    visual: safeText(scene?.visual, "Product scene", 400),
    narration: safeText(scene?.narration, "", 700),
    onScreen: safeText(scene?.onScreen, product, 100)
  }));
  const fallbackImage = decodeProductImage(data.productImage);
  const sceneImages = Array.isArray(data.sceneImages)
    ? data.sceneImages.slice(0, 5).map(value => decodeProductImage(value))
    : [];
  while (sceneImages.length < 5) sceneImages.push(null);
  const sceneVideoIds = Array.isArray(data.sceneVideoIds) ? data.sceneVideoIds.slice(0, 5) : [];
  while (sceneVideoIds.length < 5) sceneVideoIds.push(null);

  const fontCandidates = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Helvetica.ttf",
    "/Library/Fonts/Arial.ttf"
  ];
  const { access } = await import("node:fs/promises");
  let fontPath = "";
  for (const candidate of fontCandidates) {
    try { await access(candidate); fontPath = candidate; break; }
    catch { /* try next font */ }
  }
  if (!fontPath) throw new Error("A macOS TrueType font was not found. Install Arial or Helvetica fonts and retry.");

  const work = await mkdtemp(join(tmpdir(), "picksy-render-"));
  try {
    const inputs: string[] = [];
    const filters: string[] = [];
    const imagePaths: Array<string | null> = [];
    const videoPaths: Array<string | null> = [];

    for (let i = 0; i < 5; i++) {
      const image = sceneImages[i] || fallbackImage;
      if (image) {
        const imagePath = join(work, `scene-${i}.${image.extension}`);
        await writeFile(imagePath, image.bytes);
        imagePaths.push(imagePath);
      } else {
        imagePaths.push(null);
      }
      const videoId = sceneVideoIds[i];
      if (typeof videoId === "string" && /^[0-9a-f-]{36}$/i.test(videoId)) {
        const candidates = ["mp4", "webm"].map(ext => join(process.cwd(), ".picksy-media", videoId + "." + ext));
        let found: string | null = null;
        for (const candidate of candidates) {
          try { await access(candidate); found = candidate; break; } catch { /* try next extension */ }
        }
        videoPaths.push(found);
      } else {
        videoPaths.push(null);
      }
    }
    // Use every available Wan clip in its matching scene. Missing clips fall back to that scene's image.
    const availableWanClips = videoPaths.filter(Boolean).length;
    console.info("[PICKSY] Rendering with Wan clips:", availableWanClips, "/ 5");

    for (let i = 0; i < 5; i++) {
      const backgroundInputIndex = inputs.filter(value => value === "-i").length;
      inputs.push("-f", "lavfi", "-i", `color=c=${backgrounds[i]}:s=1080x1920:r=30:d=6`);
      const imagePath = imagePaths[i];
      const videoPath = videoPaths[i];
      const videoInputIndex = inputs.filter(value => value === "-i").length;
      if (videoPath) inputs.push("-stream_loop", "-1", "-i", videoPath);
      const imageInputIndex = inputs.filter(value => value === "-i").length;
      if (!videoPath && imagePath) inputs.push("-loop", "1", "-framerate", "30", "-t", "6", "-i", imagePath);

      const labelFile = join(work, `label-${i}.txt`);
      const titleFile = join(work, "title.txt");
      const visualFile = join(work, `visual-${i}.txt`);
      const narrationFile = join(work, `narration-${i}.txt`);
      await Promise.all([
        writeFile(labelFile, wrap(scenes[i].onScreen, 24), "utf8"),
        writeFile(titleFile, wrap(title, 30), "utf8"),
        writeFile(visualFile, wrap(scenes[i].visual, 36), "utf8"),
        writeFile(narrationFile, wrap(scenes[i].narration, 38), "utf8")
      ]);

      const zoom = i % 2 === 0
        ? "zoompan=z='min(zoom+0.00045,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=180:s=760x760:fps=30"
        : "zoompan=z='if(lte(on,1),1.08,max(zoom-0.00045,1.0))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=180:s=760x760:fps=30";
      const base = videoPath
        ? `[${videoInputIndex}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,trim=duration=6,setpts=PTS-STARTPTS,format=rgba[wan${i}];[${backgroundInputIndex}:v][wan${i}]overlay=shortest=1,`
        : imagePath
          ? `[${imageInputIndex}:v]scale=760:760:force_original_aspect_ratio=decrease,pad=760:760:(ow-iw)/2:(oh-ih)/2:color=black@0,${zoom},format=rgba[product${i}];[${backgroundInputIndex}:v][product${i}]overlay=x=(W-w)/2:y=420:shortest=1,`
          : `[${backgroundInputIndex}:v]`;

      filters.push(base +
        `drawtext=fontfile=${fontPath}:textfile=${titleFile}:fontcolor=white@0.72:fontsize=28:x=80:y=150,` +
        `drawtext=fontfile=${fontPath}:textfile=${labelFile}:fontcolor=0xD9F36A:fontsize=58:line_spacing=16:x=(w-text_w)/2:y=${videoPath || imagePath ? 1250 : 560}:box=1:boxcolor=0x101114@0.35:boxborderw=30,` +
        `drawtext=fontfile=${fontPath}:textfile=${visualFile}:fontcolor=white:fontsize=32:line_spacing=14:x=(w-text_w)/2:y=${videoPath || imagePath ? 1450 : 850}:box=1:boxcolor=0x101114@0.5:boxborderw=26,` +
        `drawtext=fontfile=${fontPath}:textfile=${narrationFile}:fontcolor=0xE3E5E8:fontsize=26:line_spacing=12:x=(w-text_w)/2:y=1660:box=1:boxcolor=0x101114@0.72:boxborderw=22,fade=t=in:st=0:d=0.3,fade=t=out:st=5.7:d=0.3[v${i}]`
      );
    }

    filters.push(`[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0,drawtext=fontfile=${fontPath}:text='PICKSY  •  DRAFT':fontcolor=white@0.55:fontsize=24:x=48:y=70,format=yuv420p[outv]`);
    const graph = join(work, "filter.txt");
    const output = join(work, "short.mp4");
    await writeFile(graph, filters.join(";"), "utf8");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", ...inputs,
      "-filter_complex_script", graph, "-map", "[outv]", "-an", "-t", "30",
      "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", output
    ]);
    return await readFile(output);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown render error.";
    if (message.includes("ENOENT")) throw new Error("FFmpeg is not installed. Install it with: brew install ffmpeg");
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
