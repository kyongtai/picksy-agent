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
  veoVideoIds?: string[];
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
  if (Array.isArray(data?.veoVideoIds) && data.veoVideoIds.length === 2) {
    const ids = data.veoVideoIds;
    if (ids.some(id => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))) {
      throw new Error("Exactly two valid Veo clip IDs are required.");
    }
    const { access } = await import("node:fs/promises");
    const clips = ids.map(id => join(process.cwd(), ".picksy-media", "veo", id + ".mp4"));
    for (const clip of clips) {
      try { await access(clip); }
      catch { throw new Error("A generated Veo clip is missing from local media storage. Generate both clips again."); }
    }
    const work = await mkdtemp(join(tmpdir(), "picksy-veo-render-"));
    try {
      const output = join(work, "picksy-veo-short.mp4");
      const graph = "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1[v0];" +
        "[1:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1[v1];" +
        "[v0][0:a][v1][1:a]concat=n=2:v=1:a=1[outv][outa]";
      const graphPath = join(work, "filter.txt");
      await writeFile(graphPath, graph, "utf8");
      await run("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", clips[0], "-i", clips[1],
        "-filter_complex_script", graphPath, "-map", "[outv]", "-map", "[outa]",
        "-t", "8", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", output
      ]);
      const rendered = await readFile(output);\n      // Veo source clips are temporary: remove them only after the final MP4 is safely rendered.\n      await Promise.all(clips.map(clip => rm(clip, { force: true })));\n      return rendered;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown Veo render error.";
      if (message.includes("ENOENT")) throw new Error("FFmpeg is not installed. Install it with: brew install ffmpeg");
      throw error;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  if (!data || !Array.isArray(data.scenes) || data.scenes.length !== 5) {
    throw new Error("A saved five-scene storyboard is required.");
  }
  const scenes = data.scenes.map(scene => ({
    narration: safeText(scene?.narration, "", 500),
    onScreen: safeText(
      typeof scene?.onScreen === "string"
        ? scene.onScreen.replace(/[\r\n]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 5).join(" ").slice(0, 38)
        : "",
      " ",
      40
    )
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
    const audioFilters: string[] = [];
    const audioLabels: string[] = [];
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

      // Generate an English voiceover for this scene using macOS built-in speech synthesis.
      const audioPath = join(work, "narration-" + i + ".aiff");
      await run("say", ["-v", "Samantha", "-r", "175", "-o", audioPath, scenes[i].narration || " "]);
      const audioInputIndex = inputs.filter(value => value === "-i").length;
      inputs.push("-i", audioPath);
      const audioLabel = "audio" + i;
      audioLabels.push("[" + audioLabel + "]");
      audioFilters.push("[" + audioInputIndex + ":a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=6,asetpts=PTS-STARTPTS[" + audioLabel + "]");

      const labelFile = join(work, `label-${i}.txt`);
      await writeFile(labelFile, wrap(scenes[i].onScreen, 24), "utf8");

      const zoom = i % 2 === 0
        ? "zoompan=z='min(zoom+0.00045,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=180:s=760x760:fps=30"
        : "zoompan=z='if(lte(on,1),1.08,max(zoom-0.00045,1.0))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=180:s=760x760:fps=30";
      const base = videoPath
        ? `[${videoInputIndex}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,trim=duration=6,setpts=PTS-STARTPTS,format=rgba[wan${i}];[${backgroundInputIndex}:v][wan${i}]overlay=shortest=1,`
        : imagePath
          ? `[${imageInputIndex}:v]scale=760:760:force_original_aspect_ratio=decrease,pad=760:760:(ow-iw)/2:(oh-ih)/2:color=black@0,${zoom},format=rgba[product${i}];[${backgroundInputIndex}:v][product${i}]overlay=x=(W-w)/2:y=420:shortest=1,`
          : `[${backgroundInputIndex}:v]`;

      filters.push(base +
        `drawtext=fontfile=${fontPath}:textfile=${labelFile}:fontcolor=0xD9F36A:fontsize=58:line_spacing=16:x=(w-text_w)/2:y=${videoPath || imagePath ? 1250 : 850}:box=1:boxcolor=0x101114@0.35:boxborderw=30,fade=t=in:st=0:d=0.3,fade=t=out:st=5.7:d=0.3[v${i}]`
      );
    }

    filters.push(`[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0,drawtext=fontfile=${fontPath}:text='PICKSY  •  DRAFT':fontcolor=white@0.55:fontsize=24:x=48:y=70,format=yuv420p[outv]`);
    filters.push(...audioFilters);
    filters.push(`${audioLabels.join("")}concat=n=5:v=0:a=1[outa]`);
    const graph = join(work, "filter.txt");
    const output = join(work, "short.mp4");
    await writeFile(graph, filters.join(";"), "utf8");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", ...inputs,
      "-filter_complex_script", graph, "-map", "[outv]", "-map", "[outa]", "-t", "30",
      "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22",
      "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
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
