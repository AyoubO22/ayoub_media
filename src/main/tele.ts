// « Regarder sur la télé » : la vidéo est préparée en HLS, puis la télé vient la chercher sur ce Mac (AirPlay).
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";
import { ffmpegPath, parseProbe, run } from "./ffmpeg.ts";

export interface Cue { start: number; end: number; text: string }
export interface CastSource { url: string; referer?: string; origin?: string; audioUrl?: string; hls?: boolean; size?: number }
export interface CastSubs { cues: Cue[]; name: string; lang: string }
export interface CastOptions { title: string; start: number; audio: number; subs: CastSubs }

const AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const stamp = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
};
/** WebVTT strict : une seule ligne vide dans une réplique, et les télés Samsung n'affichent plus aucun sous-titre. */
export function toVtt(cues: Cue[]): string {
  const blocks = cues.filter((c) => c.end > Math.max(0, c.start)).sort((a, b) => a.start - b.start).map((c) => {
    const text = c.text.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean).join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return text && `${stamp(c.start)} --> ${stamp(c.end)}\n${text}\n\n`;
  });
  return `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n${blocks.join("")}`;
}

/** Nom exact du format vidéo (RFC 6381), lu dans l'en-tête produit par ffmpeg. */
export function videoCodec(init: Buffer): string {
  const hex = (n: number) => n.toString(16).toUpperCase();
  let i = init.indexOf("avcC");
  if (i >= 0) return `avc1.${init.subarray(i + 5, i + 8).toString("hex").toUpperCase()}`;
  i = init.indexOf("hvcC");
  if (i < 0) throw new Error("Format vidéo inconnu.");
  const b = init.subarray(i + 5), flags = b.readUInt32BE(1);
  let reversed = 0;
  for (let n = 0; n < 32; n++) if (flags & (1 << n)) reversed |= 1 << (31 - n);
  const limits = [...b.subarray(5, 11)];
  while (limits.length && !limits.at(-1)) limits.pop();
  return [`hvc1.${["", "A", "B", "C"][b[0] >> 6]}${b[0] & 31}`, hex(reversed >>> 0), `${b[0] & 32 ? "H" : "L"}${b[11]}`, ...limits.map(hex)].join(".");
}

export interface Stream { codec: string; width: number; height: number; fps: number; range: "SDR" | "PQ" | "HLG"; bandwidth: number; subs?: { name: string; lang: string }; surround?: { codec: string; channels: number } }
/** `simple` : pour les télés qui refusent le surround, l'annonce du HDR et les tailles ou débits inhabituels. */
export function master(s: Stream, title: string, simple: boolean): string {
  const quote = (v: string) => v.replace(/["\r\n]/g, " ");
  const surround = simple ? undefined : s.surround;
  const uhd = s.width > 1920;
  const inf = [
    `BANDWIDTH=${simple ? Math.min(s.bandwidth, 30_000_000) : s.bandwidth}`,
    `RESOLUTION=${simple && uhd ? "3840x2160" : `${s.width}x${s.height}`}`,
    ...(s.fps ? [`FRAME-RATE=${s.fps.toFixed(3)}`] : []),
    `CODECS="${s.codec},mp4a.40.2${surround ? `,${surround.codec}` : ""}"`,
    ...(simple ? [] : [`VIDEO-RANGE=${s.range}`]),
    ...(surround ? ['AUDIO="a"'] : []),
    ...(s.subs ? ['SUBTITLES="s"'] : []),
  ];
  return ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-SESSION-DATA:DATA-ID="com.apple.hls.title",VALUE="${quote(title)}"`,
    ...(surround ? [`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Surround",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="${surround.channels}",URI="son.m3u8"`] : []),
    ...(s.subs ? [`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="${quote(s.subs.name)}",LANGUAGE="${quote(s.subs.lang || "und")}",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,URI="st.m3u8"`] : []),
    `#EXT-X-STREAM-INF:${inf.join(",")}`, "v.m3u8", ""].join("\n");
}

const lanAddress = () => {
  for (const [name, list] of Object.entries(networkInterfaces()).sort(([a], [b]) => a.localeCompare(b)))
    if (/^en\d/.test(name)) for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) return a.address;
  throw new Error("Connecte ton Mac au même réseau que la télé.");
};

const TYPES: Record<string, string> = { ".m3u8": "application/vnd.apple.mpegurl", ".m4s": "video/iso.segment", ".mp4": "video/mp4", ".vtt": "text/vtt; charset=utf-8", ".html": "text/html; charset=utf-8" };

/** Page invisible, ouverte par WebKit, seul à savoir parler AirPlay. Elle obéit au lecteur de Millemedia. */
const page = (o: { title: string; start: number }) => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Regarder sur la télé</title>
<style>html,body{margin:0;background:transparent}video{display:block;width:100vw;height:100vh;opacity:0}</style>
<video id="v" playsinline muted x-webkit-airplay="allow"></video>
<script>const O=${JSON.stringify(o).replace(/</g, "\\u003c")},v=document.getElementById('v'),surTele=()=>v.webkitCurrentPlaybackTargetIsWireless;
const pause=ms=>new Promise(r=>setTimeout(r,ms)),attendre=async(f,ms)=>{const fin=Date.now()+ms;while(!f()&&Date.now()<fin)await pause(100)};
if(navigator.mediaSession)navigator.mediaSession.metadata=new MediaMetadata({title:O.title,artist:'Millemedia'});
let avant=false,vue=false,change=false,voulu=true;
const dire=(q='')=>fetch('etat?t='+Math.round(v.currentTime)+'&tele='+(surTele()?1:0)+'&pause='+(v.paused?1:0)+'&change='+(change?1:0)+q,{method:'POST'}).catch(()=>{});
// une télé repart toujours du début d'un morceau : viser ailleurs bloque la position côté Mac
const liste=async()=>(await fetch('v.m3u8')).text();
const viser=async(t,saut)=>{const l=[0];for(const m of (await liste()).matchAll(/#EXTINF:([\\d.]+)/g))l.push(l.at(-1)+ +m[1]);l.pop();
let i=0;while(i+1<l.length&&l[i+1]<=t+.05)i++;if(saut&&t>v.currentTime&&l[i]<=v.currentTime&&i+1<l.length)i++;return l[i]+(i?.05:0)};
const charger=async t=>{v.src='film.m3u8?n='+Date.now();v.load();await attendre(()=>v.readyState>0||v.error,20000);const d=await viser(t);if(Math.abs(v.currentTime-d)>1)v.currentTime=d;voulu=true;await v.play().catch(()=>{})};
v.textTracks.addEventListener('addtrack',()=>{for(const t of v.textTracks)t.mode='showing'});
v.addEventListener('webkitcurrentplaybacktargetiswirelesschanged',()=>{const w=surTele();vue=vue||w;v.muted=!w;if(avant&&!w&&!change){voulu=false;v.pause()}avant=w;dire()});
// macOS coupe parfois la lecture quand la suite n'est pas encore prête : on la relance dès qu'elle l'est
v.addEventListener('pause',async()=>{if(!voulu||change||v.ended)return;
const reste=v.seekable.length?v.seekable.end(v.seekable.length-1)-v.currentTime:0;let l=await liste();if(reste>15||l.includes('ENDLIST')&&reste>1){voulu=false;return}
while(v.paused&&voulu&&!change){l=await liste();if(l.includes('ENDLIST')||[...l.matchAll(/#EXTINF:([\\d.]+)/g)].reduce((t,m)=>t+ +m[1],0)>v.currentTime+12){v.play().catch(()=>{});break}await pause(500)}});
for(const e of['play','pause','ended'])v.addEventListener(e,()=>dire());
v.addEventListener('error',()=>dire('&erreur='+encodeURIComponent(v.error?v.error.code+' '+v.error.message:'')));
const ordres={play:()=>{voulu=true;return v.play()},pause:()=>{voulu=false;v.pause()},aller:async o=>{v.currentTime=await viser(o.t,true)},
// la liste des télés ne s'ouvre que sur un vrai clic : l'app qui porte cette page le donne
choisir:async o=>{if(!vue)v.currentTime=await viser(O.start);webkit.messageHandlers.choisir.postMessage({x:o.x,y:o.y})},
// recharger une vidéo déjà sur la télé perd les sous-titres : on revient un instant sur le Mac
recharger:async()=>{const t=vue?v.currentTime:O.start,w=surTele(),p=v.paused;change=true;dire();
if(w){v.webkitWirelessVideoPlaybackDisabled=true;await attendre(()=>!surTele(),8000)}
await charger(t);if(w){await pause(3000);v.webkitWirelessVideoPlaybackDisabled=false;await attendre(surTele,10000)}
if(p&&vue){voulu=false;v.pause()}change=false;dire()}};
document.onclick=()=>v.webkitShowPlaybackTargetPicker();
let fil=charger(O.start).then(()=>{dire();setInterval(dire,1000)});
new EventSource('ordres').onmessage=e=>{const o=JSON.parse(e.data);fil=fil.then(()=>ordres[o.a](o)).catch(()=>{})};
</script></html>`;

export interface CastState { state: "prepare" | "ready" | "play" | "end"; progress?: number; time?: number; tv?: boolean; paused?: boolean; busy?: boolean; error?: string }
export type CastOrder = { a: "play" | "pause" | "recharger" } | { a: "aller"; t: number } | { a: "choisir"; x: number; y: number };
interface Work { dir: string; children: Set<ChildProcess>; stopped: boolean }
interface Current extends Work { server?: Server; time: number; seen: boolean; order(o: CastOrder): void; subs?(s: CastSubs): Promise<void> }
let current: Current | null = null;

/** Arrête tout et rend l'instant atteint sur la télé. */
export async function stopCast(): Promise<number | undefined> {
  const c = current;
  if (!c || c.stopped) return;
  c.stopped = true;
  current = null;
  for (const p of c.children) p.kill("SIGKILL");
  c.server?.close();
  c.server?.closeAllConnections();
  await rm(c.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return c.time;
}
export const orderCast = (o: CastOrder) => current?.order(o);
/** Change les sous-titres sans refaire la vidéo. */
export async function castSubs(s: CastSubs) {
  const c = current;
  await c?.subs?.(s);
  c?.order({ a: "recharger" });
}

const seconds = (list: string) => [...list.matchAll(/#EXTINF:([\d.]+)/g)].reduce((t, m) => t + Number(m[1]), 0);

/** Comment ffmpeg ouvre une vidéo, sur le disque ou en ligne, et son son quand il est à part. */
export function inputs(src: CastSource): { first: string[]; sound: string[] } {
  const headers = [src.referer && `Referer: ${src.referer}`, src.origin && `Origin: ${src.origin}`].filter(Boolean).map((l) => `${l}\r\n`).join("");
  const input = (url: string, list?: boolean) => [...(/^https?:/.test(url) ? ["-user_agent", AGENT, ...(headers ? ["-headers", headers] : []), "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5", ...(list ? ["-allowed_extensions", "ALL"] : [])] : []), "-i", url];
  return { first: input(src.url, src.hls), sound: src.audioUrl ? input(src.audioUrl, /\.m3u8(?:$|[?#])/i.test(src.audioUrl)) : [] };
}

/** Prépare la vidéo dans `dir`, et rend la main dès qu'il y en a assez pour commencer ; la suite arrive pendant la lecture.
    Sans réencodage dès que l'image est en H.264 8 bits ou en HEVC. */
// ponytail: toujours depuis le début, donc reprendre au milieu attend jusque-là ; partir de l'image clé voisine si ça gêne
export async function prepare(c: Work, src: CastSource, o: CastOptions, progress: (p: number) => void, failed: (e: Error) => void) {
  const { first, sound } = inputs(src);
  const text = (await run(first)).err;
  const p = parseProbe(text);
  const line = text.split("\n").find((l) => /Stream #0:\d+.*: Video: /.test(l) && !l.includes("(attached pic)")) ?? "";
  if (!p.video) throw new Error("Aucune image à envoyer à la télé dans cette vidéo.");
  const copy = (p.video.codec === "h264" && !p.video.tenBit) || p.video.codec === "hevc";
  const audio = src.audioUrl ? "1:a:0?" : `0:a:${o.audio}?`;
  const track = src.audioUrl ? undefined : p.audio[o.audio];
  const channels = track && ["ac3", "eac3"].includes(track.codec) ? Number(/Audio: e?ac3[^\n]*?, (\d)\.(\d)/.exec(text.split("\n").filter((l) => /Stream #0:\d+.*: Audio: /.test(l))[o.audio] ?? "")?.slice(1, 3).reduce((a, b) => a + Number(b), 0) ?? 0) : 0;
  const surround = channels > 2 && track ? { codec: track.codec === "ac3" ? "ac-3" : "ec-3", channels } : undefined;
  const hls = (name: string) => ["-f", "hls", "-hls_time", "6", "-hls_playlist_type", "event", "-hls_flags", "temp_file", "-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", `${name}.mp4`, "-hls_segment_filename", path.join(c.dir, `${name}%05d.m4s`), path.join(c.dir, `${name}.m3u8`)];
  const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-y", ...first, ...sound,
    "-map", "0:V:0", "-map", audio, "-sn", "-dn", "-map_chapters", "-1",
    ...(copy ? ["-c:v", "copy", ...(p.video.codec === "hevc" ? ["-tag:v", "hvc1"] : [])]
      : ["-vf", "scale='min(1920,iw)':-2", "-pix_fmt", "yuv420p", "-c:v", "h264_videotoolbox", "-b:v", "10M", "-allow_sw", "1", "-force_key_frames", "expr:gte(t,n_forced*6)"]),
    "-c:a", "aac", "-ac", "2", "-b:a", "256k", ...hls("v"),
    ...(surround ? ["-map", audio, "-c:a", "copy", ...hls("son")] : [])];
  const list = async () => seconds(await readFile(path.join(c.dir, "v.m3u8"), "utf8").catch(() => ""));
  let ended = false;
  const work = new Promise<void>((resolve, reject) => {
    const f = spawn(ffmpegPath(), args, { stdio: ["ignore", "ignore", "pipe"] });
    c.children.add(f);
    let err = "";
    f.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    f.on("error", reject);
    f.on("close", async (code) => {
      c.children.delete(f);
      ended = true;
      if (c.stopped) return resolve();
      // un flux coupé en route se termine parfois sans erreur
      if (code === 0 && await list() >= p.duration * 0.95) return resolve();
      console.error("[tele]", err.replace(/https?:\/\/\S+/g, "<lien>").trim());
      reject(new Error("La vidéo s'est interrompue pendant l'envoi à la télé. Réessaie."));
    });
  });
  let started = false, broken: Error | undefined;
  work.catch((e) => { broken = e; ended = true; if (started) failed(e); });
  const start = p.duration && o.start > p.duration - 5 ? 0 : o.start;
  // sans durée connue, il faut la vidéo entière
  const enough = p.duration ? Math.min(start + 18, p.duration * 0.95) : Infinity;
  for (let got = 0; ; await new Promise((ok) => setTimeout(ok, 200))) {
    const over = ended;
    got = await list();
    if (broken) throw broken;
    if (c.stopped) throw new Error("Envoi annulé.");
    if (got >= enough || over) break;
    progress(p.duration ? got / enough : 0);
  }
  started = true;
  const total = p.duration || await list();
  const init = await readFile(path.join(c.dir, "v.mp4"));
  const size = line.match(/, (\d{2,5})x(\d{2,5})/);
  let width = Number(size?.[1] ?? 1920), height = Number(size?.[2] ?? 1080);
  if (!copy && width > 1920) { height = Math.round((height * 1920) / width / 2) * 2; width = 1920; }
  // le débit de pointe n'est pas encore connu : trois fois la moyenne, comme les fichiers mesurés
  const average = Number(text.match(/bitrate: (\d+) kb\/s/)?.[1] ?? 0) * 1000;
  const s: Stream = { codec: videoCodec(init), width, height, fps: Number(line.match(/([\d.]+) fps/)?.[1] ?? 0), range: !copy ? "SDR" : /smpte2084/.test(line) ? "PQ" : /arib-std-b67/.test(line) ? "HLG" : "SDR", bandwidth: Math.max(10_000_000, average * 3), surround };
  const subs = async (x: CastSubs) => {
    const vtt = toVtt(x.cues);
    s.subs = vtt.includes("-->") ? { name: x.name || "Sous-titres", lang: x.lang } : undefined;
    await writeFile(path.join(c.dir, "st.vtt"), vtt);
    await writeFile(path.join(c.dir, "st.m3u8"), `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${Math.ceil(total)}\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:${total.toFixed(3)},\nst.vtt\n#EXT-X-ENDLIST\n`);
    await writeFile(path.join(c.dir, "film.m3u8"), master(s, o.title, false));
    await writeFile(path.join(c.dir, "simple.m3u8"), master(s, o.title, true));
  };
  await subs(o.subs);
  await writeFile(path.join(c.dir, "index.html"), page({ title: o.title, start }));
  return { duration: total, stream: s, copy, subs, work };
}

/** Prépare la vidéo, la partage sur le réseau local à une adresse secrète et la confie à WebKit, qui parle à la télé. */
export async function startCast(src: CastSource, o: CastOptions, env: { helper: string; tmp: string; tell(s: CastState): void }): Promise<void> {
  const ip = lanAddress();
  if (!existsSync(env.helper)) throw new Error("L'outil d'envoi à la télé manque dans cette version de l'app.");
  await stopCast();
  const waiting: CastOrder[] = [];
  const c: Current = { dir: path.join(env.tmp, `tele-${randomUUID()}`), children: new Set(), stopped: false, time: o.start, seen: false, order: (x) => { waiting.push(x); } };
  current = c;
  try {
    await mkdir(c.dir, { recursive: true });
    const disk = await statfs(c.dir);
    if (src.size && disk.bavail * disk.bsize < src.size * 1.1 + 2e9) throw new Error("Pas assez de place sur le Mac pour préparer cette vidéo.");
    env.tell({ state: "prepare", progress: 0 });
    let told = 0;
    const fail = (e: Error) => { if (current !== c) return; void stopCast(); env.tell({ state: "end", time: c.time, error: e.message }); };
    const ready = await prepare(c, src, o, (progress) => { if (Date.now() - told > 400) { told = Date.now(); env.tell({ state: "prepare", progress }); } }, fail);
    c.subs = ready.subs;
    const secret = path.basename(c.dir);
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://local");
      const [, dir, name = "", rest] = url.pathname.split("/");
      if (dir !== secret || rest !== undefined) { res.writeHead(404).end(); return; }
      if (name === "etat" && req.method === "POST") {
        const q = url.searchParams, time = Number(q.get("t")), tv = q.get("tele") === "1", busy = q.get("change") === "1";
        if (tv && !busy && Number.isFinite(time)) c.time = time;
        c.seen ||= tv;
        if (q.has("erreur")) { res.writeHead(204).end(); fail(new Error(`La télé n'a pas pu lire cette vidéo (${q.get("erreur")}).`)); return; }
        env.tell({ state: c.seen ? "play" : "ready", time: c.time, tv, busy, paused: q.get("pause") === "1" });
        res.writeHead(204).end();
        return;
      }
      if (name === "ordres") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
        c.order = (x) => { res.write(`data: ${JSON.stringify(x)}\n\n`); };
        for (const x of waiting.splice(0)) c.order(x);
        return;
      }
      let file = name || "index.html";
      if (!/^[\w-]+\.(m3u8|m4s|mp4|vtt|html)$/.test(file) || !["GET", "HEAD"].includes(req.method ?? "")) { res.writeHead(404).end(); return; }
      if (file === "film.m3u8" && /SMART-TV|SmartTV|Web0S/i.test(req.headers["user-agent"] ?? "")) file = "simple.m3u8";
      const full = path.join(c.dir, file), headers = { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
      const missing = () => { res.writeHead(404).end(); };
      // les listes sont remplacées pendant la lecture : on les lit d'un bloc
      if (file.endsWith(".m3u8")) { readFile(full).then((b) => { res.writeHead(200, { ...headers, "Content-Length": b.length }).end(req.method === "HEAD" ? undefined : b); }, missing); return; }
      stat(full).then(({ size }) => {
        res.writeHead(200, { ...headers, "Content-Length": size });
        if (req.method === "HEAD") { res.end(); return; }
        // la télé abandonne souvent un morceau en route : sans cela, le fichier resterait ouvert
        pipeline(createReadStream(full), res, () => {});
      }, missing);
    });
    c.server = server;
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, ip, resolve); });
    const remote = spawn(env.helper, [`http://${ip}:${(server.address() as { port: number }).port}/${secret}/`], { stdio: "ignore" });
    c.children.add(remote);
    const over = (error?: string) => { if (c.children.delete(remote) && !c.stopped) { void stopCast(); env.tell({ state: "end", time: c.time, error }); } };
    remote.on("error", (e) => over(e.message));
    remote.on("close", () => over());
  } catch (e) {
    if (current !== c) return; // annulé, ou remplacé par une autre vidéo
    await stopCast();
    env.tell({ state: "end" });
    throw e;
  }
}
