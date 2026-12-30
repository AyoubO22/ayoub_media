// Une vidéo que la télé ne lit pas telle quelle, convertie au fur et à mesure et servie en HLS.
// La liste annonce tout le film d'avance : la télé avance et recule comme dans un fichier, et ffmpeg repart de l'endroit demandé.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { ffmpegPath } from "./ffmpeg.ts";

/** Morceaux préparés d'avance, et gardés derrière. */
const AHEAD = 12, BEHIND = 4;

/** `sound` : le son, quand il est à une autre adresse que l'image. */
export interface FluxPlan { duration: number; audio: number; copy: boolean; sound?: string[] }

export class TvFlux {
  private child?: ChildProcess;
  private from = -1;
  private want = 0;
  private over = false;
  private held = false;
  private failed = "";
  private turn: Promise<unknown> = Promise.resolve();
  closed = false;
  /** Une image copiée se coupe seulement aux images clés, souvent espacées de 10 s : des morceaux plus longs qu'elles restent alignés sur la liste. */
  readonly step: number;
  readonly count: number;
  private input: string[];
  private dir: string;
  private o: FluxPlan;
  /** `input` : ce que ffmpeg ouvre, « -i » compris. */
  constructor(input: string[], dir: string, o: FluxPlan) {
    this.input = input; this.dir = dir; this.o = o;
    this.step = o.copy ? 12 : 6;
    this.count = Math.max(1, Math.ceil(o.duration / this.step - 0.02));
  }

  list(): string {
    const lines = ["#EXTM3U", "#EXT-X-VERSION:3", `#EXT-X-TARGETDURATION:${this.step}`, "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD"];
    for (let i = 0; i < this.count; i++) lines.push(`#EXTINF:${Math.max(0.1, Math.min(this.step, this.o.duration - i * this.step)).toFixed(3)},`, `${i}.ts`);
    return [...lines, "#EXT-X-ENDLIST", ""].join("\n");
  }

  private name(i: number) { return path.join(this.dir, `${i}.ts`); }

  private async start(n: number) {
    this.child?.kill("SIGKILL");
    await rm(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await mkdir(this.dir, { recursive: true });
    this.from = n; this.over = false; this.held = false; this.failed = "";
    const at = n * this.step, { copy, audio, sound = [] } = this.o, seek = ["-ss", String(at)];
    const p = spawn(ffmpegPath(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-copyts", "-start_at_zero", ...seek, ...this.input, ...(sound.length ? [...seek, ...sound] : []),
      "-map", "0:V:0", "-map", sound.length ? "1:a:0?" : `0:a:${audio}?`, "-sn", "-dn", "-map_chapters", "-1",
      ...(copy ? ["-c:v", "copy"] : ["-vf", "scale='min(1920,iw)':-2", "-pix_fmt", "yuv420p", ...(process.platform === "darwin" ? ["-c:v", "h264_videotoolbox", "-b:v", "10M", "-allow_sw", "1"] : ["-c:v", "libx264", "-preset", "veryfast"]), "-force_key_frames", `expr:gte(t,${at}+n_forced*${this.step})`]),
      // le Dolby Digital passe sur toutes les Samsung, en stéréo comme en 5.1
      "-c:a", "ac3", "-b:a", "640k", "-max_muxing_queue_size", "2048", "-avoid_negative_ts", "disabled",
      "-f", "hls", "-hls_time", String(this.step), "-hls_list_size", "0", "-hls_segment_type", "mpegts", "-hls_flags", "temp_file", "-start_number", String(n),
      "-hls_segment_filename", path.join(this.dir, "%d.ts"), path.join(this.dir, "suivi.m3u8")], { stdio: ["ignore", "ignore", "pipe"] });
    this.child = p;
    let err = "";
    p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    p.on("error", (e) => { if (this.child === p) { this.over = true; this.failed = e.message; } });
    p.on("close", (code) => { if (this.child !== p) return; this.over = true; if (code && !this.closed) { this.failed = err.trim() || `ffmpeg ${code}`; console.error("[tv]", this.failed); } });
  }

  /** Le morceau demandé, dès qu'il est prêt ; `null` après la fin du film. */
  async segment(n: number): Promise<string | null> {
    this.want = n;
    // une demande à la fois peut relancer ffmpeg
    this.turn = this.turn.then(async () => {
      if (this.closed || existsSync(this.name(n))) return;
      const last = await this.last();
      // arrêté avant la fin : un lien coupé en route, on repart de là
      if (this.from < 0 || n < this.from || n <= last || (n > last + 3 && !this.over) || (this.over && n < this.count - 1)) await this.start(n);
    }).catch((e) => { this.failed = (e as Error).message; });
    await this.turn;
    for (const end = Date.now() + 45_000; Date.now() < end; await new Promise((r) => setTimeout(r, 80))) {
      if (this.closed) break;
      if (existsSync(this.name(n))) { void this.tidy(); return this.name(n); }
      if (this.over) { if (this.failed) throw new Error("La conversion de cette vidéo s'est arrêtée."); return null; }
      if (this.held) this.hold(false);
    }
    if (this.closed) return null;
    throw new Error("La conversion de cette vidéo est trop lente.");
  }

  private async last() { return (await readdir(this.dir).catch(() => [])).reduce((m, f) => (/^\d+\.ts$/.test(f) ? Math.max(m, parseInt(f)) : m), this.from - 1); }
  private hold(on: boolean) { this.held = on; this.child?.kill(on ? "SIGSTOP" : "SIGCONT"); }
  /** Garde seulement les morceaux autour de la lecture : un film entier ne tient pas toujours sur le Mac. */
  private async tidy() {
    for (const f of await readdir(this.dir).catch(() => [])) if (/^\d+\.ts$/.test(f) && parseInt(f) < this.want - BEHIND) await rm(path.join(this.dir, f), { force: true }).catch(() => {});
    if (!this.over) this.hold(await this.last() > this.want + AHEAD);
  }

  async close() {
    this.closed = true;
    this.child?.kill("SIGKILL");
    await rm(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}
