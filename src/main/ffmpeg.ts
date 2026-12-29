// Lecture de n'importe quel fichier vidéo : analyse, flux à la volée, sous-titres, vignette.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import path from "node:path";
import type { Chapter, SubTrack, Track, VideoInfo } from "../shared/types.ts";
import { extOf } from "../shared/kinds.ts";

let bin = "ffmpeg";
export const setFfmpeg = (p: string) => { bin = p; };
export const ffmpegPath = () => bin;

export function run(args: string[], input?: Uint8Array): Promise<{ code: number; out: Buffer; err: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ["-hide_banner", "-nostdin", ...args].filter((a) => !(input && a === "-nostdin")), { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => { err = (err + d).slice(-200_000); });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code: code ?? 1, out: Buffer.concat(out), err }));
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}

const TEXT_SUBS = new Set(["subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text"]);

export interface Probe {
  duration: number;
  video?: { codec: string; tenBit: boolean };
  audio: Track[];
  subs: SubTrack[];
  chapters: Chapter[];
}

/** Lit la description que ffmpeg donne d'un fichier. */
export function parseProbe(text: string): Probe {
  const d = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const probe: Probe = { duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, audio: [], subs: [], chapters: [] };
  let last: { title: string } | null = null;
  for (const line of text.split("\n")) {
    const c = line.match(/^\s+Chapter #\d+:\d+: start (-?[\d.]+)/);
    if (c) { const ch: Chapter = { start: Math.max(0, +c[1]), title: "" }; probe.chapters.push(ch); last = ch; continue; }
    const m = line.match(/^\s+Stream #0:(\d+)(?:\[0x[0-9a-f]+\])?(?:\(([^)]+)\))?: (Video|Audio|Subtitle|Data|Attachment): (\w+)(.*)/);
    if (m) {
      last = null;
      const [, idx, lang = "", type, codec, rest] = m;
      const base = { lang: lang === "und" ? "" : lang.split("-")[0], title: "", codec, isDefault: rest.includes("(default)") };
      if (type === "Video" && !rest.includes("(attached pic)") && !probe.video) probe.video = { codec, tenBit: /p1[02](le|be)/.test(rest) };
      if (type === "Audio") { const a: Track = { ...base, index: probe.audio.length }; probe.audio.push(a); last = a; }
      if (type === "Subtitle") {
        const s: SubTrack = { ...base, index: probe.subs.length, id: `e${idx}`, text: TEXT_SUBS.has(codec) };
        probe.subs.push(s);
        last = s;
      }
    } else if (last && !last.title) {
      const t = line.match(/^\s+title\s*: (.+)/);
      if (t) last.title = t[1].trim();
    }
  }
  return probe;
}

const probes = new Map<string, Promise<Probe>>();
export async function probe(file: string): Promise<Probe> {
  const s = await stat(file);
  const key = `${file}|${s.size}|${s.mtimeMs}`;
  let p = probes.get(key);
  if (!p) {
    p = run(["-i", file]).then((r) => parseProbe(r.err));
    probes.set(key, p);
    // un disque qui se réveille donne une réponse vide : ne pas la retenir
    p.then((x) => { if (!x.duration && !x.video && !x.audio.length) probes.delete(key); }, () => probes.delete(key));
  }
  return p;
}

const SUB_EXT = new Set(["srt", "ass", "ssa", "vtt"]);
/** Sous-titres posés à côté du film : « Film.srt », « Film.fr.srt », « Film.fr.forced.ass ». */
export async function sidecars(file: string): Promise<{ path: string; lang: string; title: string }[]> {
  const dir = path.dirname(file);
  const base = path.basename(file).slice(0, -(extOf(file).length + 1));
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => SUB_EXT.has(extOf(n)) && !n.startsWith("._") && (n === `${base}.${extOf(n)}` || n.startsWith(`${base}.`)))
    .map((n) => {
      const tag = n.slice(base.length + 1, -(extOf(n).length + 1));
      return { path: path.join(dir, n), lang: tag.split(".")[0] ?? "", title: tag || "Fichier voisin" };
    });
}

export async function videoInfo(file: string, caps: { hevc: boolean }): Promise<VideoInfo> {
  const p = await probe(file);
  const ext = extOf(file);
  const v = p.video;
  const okVideo = !v || (v.codec === "h264" && !v.tenBit) || ["vp8", "vp9", "av1"].includes(v.codec) || (v.codec === "hevc" && caps.hevc);
  const okAudio = !p.audio.length || ["aac", "mp3", "opus", "vorbis", "flac"].includes(p.audio[0].codec) || /^pcm_s16/.test(p.audio[0].codec);
  const container = v ? ["mp4", "m4v", "webm", "mkv", "mov"].includes(ext) : ["mp3", "m4a", "m4b", "flac", "ogg", "opus", "wav", "aac"].includes(ext);
  const side = await sidecars(file);
  return {
    duration: p.duration,
    audio: p.audio,
    subs: [...side.map((s, i): SubTrack => ({ index: i, id: `f${s.path}`, lang: s.lang, title: s.title, codec: extOf(s.path), isDefault: false, text: true })), ...p.subs],
    hasVideo: Boolean(v),
    image: v,
    direct: container && okVideo && okAudio,
    // seuls h264 8 bits et hevc se rangent sans risque dans un mp4 fragmenté
    copyVideo: !v || (v.codec === "h264" && !v.tenBit) || (v.codec === "hevc" && caps.hevc),
  };
}

/** Instant de l'image clé qui précède `t` : la copie sans réencodage démarre forcément là. */
export async function keyframeBefore(file: string, t: number): Promise<number> {
  if (t <= 0) return 0;
  const r = await run(["-ss", String(t), "-copyts", "-start_at_zero", "-i", file, "-map", "0:V:0", "-c", "copy", "-frames:v", "1", "-f", "framecrc", "-"]);
  const text = r.out.toString();
  const tb = text.match(/#tb 0: (\d+)\/(\d+)/);
  const pkt = text.match(/^0,\s*(-?\d+),\s*(-?\d+)/m);
  if (!tb || !pkt) return t;
  const at = (Number(pkt[2]) * Number(tb[1])) / Number(tb[2]);
  return at > 0 && at <= t + 0.5 ? at : at <= 0 ? 0 : t;
}

const streams = new Map<string, ChildProcess>();
export function stopStream(sid: string) {
  streams.get(sid)?.kill("SIGKILL");
  streams.delete(sid);
}
export const stopAllStreams = () => { for (const s of [...streams.keys()]) stopStream(s); };

/** Mp4 fragmenté produit à la volée à partir de l'instant `t`. */
export function openStream(o: { sid: string; file: string; t: number; audio: number; copy: boolean; hevc: boolean; copyAudio: boolean; video: boolean; mac: boolean }): ReadableStream<Uint8Array> {
  stopStream(o.sid);
  const video = o.copy
    ? ["-c:v", "copy", ...(o.hevc ? ["-tag:v", "hvc1"] : [])]
    : ["-vf", "scale='min(1920,iw)':-2", "-pix_fmt", "yuv420p", ...(o.mac
      ? ["-c:v", "h264_videotoolbox", "-b:v", "8M", "-allow_sw", "1"]
      : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21"]), "-g", "60"];
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error",
    // un cheveu après l'image clé, sinon ffmpeg part de la précédente : dans un .mkv, il recule de lui-même de 0,13 s
    // (« noaccurate » : le son converti part de la même image, pas de ce cheveu plus loin)
    ...(o.t > 0 ? [...(o.copy ? ["-noaccurate_seek"] : []), "-ss", String(o.copy ? o.t + 0.14 : o.t)] : []),
    // « V » : la pochette d'un audiolivre n'est pas une vidéo, et empêcherait la lecture
    "-i", o.file, "-map", "0:V:0?", "-map", `0:a:${o.audio}?`, "-sn", "-dn", "-map_chapters", "-1",
    // recopié à côté d'une image convertie, le son partirait de l'image clé et décalerait tout
    ...video, ...(o.copyAudio && (o.copy || !o.t) ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k", "-ac", "2"]),
    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    // sans image, aucune image clé ne découpe le son : il n'arriverait qu'une fois tout le fichier converti
    ...(o.video ? [] : ["-frag_duration", "1000000"]), "-f", "mp4", "pipe:1"];
  const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
  streams.set(o.sid, p);
  p.stderr.on("data", (d) => console.error("[ffmpeg]", String(d).trim()));
  p.on("error", (e) => console.error("[ffmpeg]", e.message));
  p.on("close", () => { if (streams.get(o.sid) === p) streams.delete(o.sid); });
  p.stdout.on("close", () => p.kill("SIGKILL"));
  p.stdout.on("error", () => {});
  return Readable.toWeb(p.stdout) as ReadableStream<Uint8Array>;
}

/** Beaucoup de .srt français sont encore en Windows-1252. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
}

const extracting = new Map<string, Promise<string>>();
/** Les dessins et les calques d'un .ass deviennent du texte en WebVTT : « m 0 0 l 1280 0 », ou chaque réplique en double. */
export function cleanVtt(text: string): string {
  const seen = new Set<string>();
  return text.split(/\n{2,}/).filter((b) => {
    const at = b.indexOf("-->"), line = b.indexOf("\n", at);
    if (at < 0 || line < 0) return true;
    const cue = b.slice(line + 1).replace(/<[^>]+>/g, "").trim(), key = b.slice(b.lastIndexOf("\n", at) + 1).trim();
    if (/^m( -?[\d.]+){2}( ([mnlbspc]|-?[\d.]+))*$/.test(cue) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join("\n\n");
}
export const subtitles = async (file: string, id: string, cacheDir: string) => cleanVtt(await rawSubtitles(file, id, cacheDir));
/** Sous-titres convertis en WebVTT. Ceux d'un gros .mkv demandent de le lire en entier : on garde le résultat. */
async function rawSubtitles(file: string, id: string, cacheDir: string): Promise<string> {
  if (id.startsWith("f")) {
    const p = id.slice(1);
    const ext = extOf(p);
    const text = decodeText(await readFile(p)).replace(/^\uFEFF/, "");
    if (ext === "vtt") return text;
    const r = await run(["-f", ext === "srt" ? "srt" : "ass", "-i", "pipe:0", "-f", "webvtt", "pipe:1"], Buffer.from(text));
    if (!r.out.length) throw new Error("Ces sous-titres sont illisibles.");
    return r.out.toString();
  }
  const s = await stat(file);
  const cached = path.join(cacheDir, "subs", `${createHash("sha1").update(`${file}|${s.size}|${s.mtimeMs}|${id}`).digest("hex")}.vtt`);
  try { return await readFile(cached, "utf8"); } catch { /* pas encore extrait */ }
  // le lecteur fermé puis rouvert reprend l'extraction en cours au lieu de relire tout le fichier
  let job = extracting.get(cached);
  if (!job) {
    job = (async () => {
      const r = await run(["-i", file, "-map", `0:${Number(id.slice(1))}`, "-f", "webvtt", "pipe:1"]);
      if (r.code !== 0) throw new Error("Impossible d'extraire ces sous-titres.");
      await mkdir(path.dirname(cached), { recursive: true });
      await writeFile(`${cached}.tmp`, r.out);
      await rename(`${cached}.tmp`, cached);
      return r.out.toString();
    })().finally(() => extracting.delete(cached));
    extracting.set(cached, job);
  }
  return job;
}

/** Une image du film au format affiche, quand aucun catalogue n'en a. */
export async function thumbnail(file: string): Promise<Buffer | null> {
  const p = await probe(file);
  if (!p.video) {
    const r = await run(["-i", file, "-map", "0:v:0", "-frames:v", "1", "-f", "mjpeg", "pipe:1"]); // pochette intégrée
    return r.out.length ? r.out : null;
  }
  const r = await run(["-ss", String(p.duration * 0.15), "-i", file, "-frames:v", "1", "-vf", "crop='min(iw,ih*2/3)':ih,scale=600:-2", "-f", "mjpeg", "-q:v", "3", "pipe:1"]);
  return r.out.length ? r.out : null;
}
