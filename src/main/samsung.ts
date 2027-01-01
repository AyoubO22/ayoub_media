// L'app Millemedia des télés Samsung : elle trouve ce Mac sur le réseau, demande à être reliée, puis lit les vidéos directement sur le disque.
// Rien ne sort du réseau de la maison, et une télé qui n'a pas été acceptée ici ne reçoit rien.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { VideoInfo } from "../shared/types.ts";
import type { TvAsk, TvCall, TvCue, TvLibrary, TvOpen, TvOrder, TvState, TvStream } from "../shared/tv.ts";
import { extOf } from "../shared/kinds.ts";
import { pickTracks, trackName } from "../shared/langs.ts";
import { byteRange } from "./range.ts";
import { TvFlux } from "./tvflux.ts";

/** Une vidéo à lire : un fichier, ou un flux que le Mac va chercher. */
export interface TvSource {
  /** nom ou chemin : son extension dit le format */
  name: string;
  info: VideoInfo;
  /** ce que ffmpeg ouvre pour convertir */
  input: string[];
  sound?: string[];
  file?: string;
  /** le flux tel quel, par morceaux ; sans fichier ni lui, le Mac convertit toujours */
  reply?(method: string, range?: string): Promise<Response>;
}

/** Une télé acceptée. `key` est l'empreinte de sa clé, pas la clé : elle ne permet pas de se faire passer pour elle. */
export interface LinkedTv { id: string; name: string; key: string }
export interface TvEnv {
  linked(): LinkedTv[];
  link(tv: LinkedTv): Promise<void>;
  /** une demande, une télé qui arrive ou qui part : l'écran des Réglages se met à jour */
  changed(): void;
  library(): Omit<TvLibrary, "base">;
  /** `soft` : minuscule, que la télé étire en un fond flou */
  cover(name: string, soft: boolean): Promise<{ type: string; data: Uint8Array }>;
  source(item: string, file: string): Promise<TvSource>;
  /** la liste Torrentio d'un film ou du prochain épisode */
  streams(item: string): Promise<TvStream[]>;
  /** où reprendre, en secondes */
  resume(item: string, file: string): number;
  langs(): { audio: string; sub: string; online: boolean };
  cues(item: string, file: string, sub: string): Promise<TvCue[]>;
  search(item: string, file: string, asked: boolean): Promise<{ id: string; name: string } | null>;
  state(s: TvState): void;
  tmp: string;
}

const print = (key: string) => createHash("sha256").update(key).digest("hex");
const TYPES: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mkv: "video/x-matroska", mov: "video/quicktime", avi: "video/x-msvideo", ts: "video/mp2t", m2ts: "video/mp2t", mpg: "video/mpeg", mpeg: "video/mpeg" };
/** Ce que toutes les Samsung lisent d'après leur notice. Le DTS n'y est plus depuis 2023, le FLAC et le TrueHD n'y ont jamais été. */
const SOUND = /^(aac|ac3|eac3|mp3|mp2|vorbis|pcm_\w+)$/, IMAGE = /^(h264|hevc|vp9|vp8|av1|mpeg2video|mpeg4|mpeg1video|vc1|wmv3)$/;
const CALL_LIFE = 3 * 60_000;

/** L'adresse de ce Mac chez soi, d'abord en wifi ou par câble. */
export function homeAddress(): string {
  const all = Object.entries(networkInterfaces()).sort(([a], [b]) => Number(/^en\d/.test(b)) - Number(/^en\d/.test(a)) || a.localeCompare(b));
  for (const [name, list] of all) if (!/^(utun|bridge|awdl|llw|lo|docker|vmnet)/.test(name)) for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) return a.address;
  return "";
}

/** Comment envoyer ce fichier : tel quel si la télé sait le lire, sinon en convertissant le moins possible. */
export function planFor(file: string, i: VideoInfo, audio: number, effort: number): number {
  const track = i.audio[audio], codec = i.image?.codec ?? "";
  // le H.264 en 10 bits des anime n'existe sur aucune télé
  const image = IMAGE.test(codec) && !(codec === "h264" && i.image!.tenBit);
  const plain = image && extOf(file) in TYPES && (!track || SOUND.test(track.codec));
  const e = Math.max(plain ? 0 : 1, effort);
  return e === 1 && !i.copyVideo ? 2 : Math.min(2, e);
}

export class TvServer {
  private server?: Server;
  private run = randomBytes(18).toString("hex");
  /** les télés allumées sur l'app, la dernière arrivée à la fin */
  private ears = new Map<ServerResponse, string>();
  private asked: (TvCall & { key: string; at: number }) | null = null;
  private refused = new Map<string, number>();
  /** une vidéo ouverte par télé ; l'adresse en contient le ticket */
  private open = new Map<string, { ticket: string; source: TvSource; flux?: TvFlux }>();
  /** la vidéo demandée en dernier par chaque télé : trouver un flux prend du temps, et on peut renoncer avant */
  private want = new Map<string, { key: string }>();
  private env: TvEnv;
  error = "";
  constructor(env: TvEnv) { this.env = env; }

  get on() { return Boolean(this.server?.listening); }
  get live() { return new Set(this.ears.values()).size; }
  get call(): TvCall | null {
    if (this.asked && Date.now() - this.asked.at > CALL_LIFE) this.asked = null;
    return this.asked && { name: this.asked.name, code: this.asked.code };
  }

  start(port: number): Promise<void> {
    if (this.server) return Promise.resolve();
    this.error = "";
    const server = this.server = createServer((req, res) => { void this.answer(req, res).catch((e) => this.fail(res, 500, (e as Error).message)); });
    server.on("connection", (s) => s.setKeepAlive(true, 10_000));
    return new Promise((resolve, reject) => {
      server.once("error", (e: NodeJS.ErrnoException) => {
        this.server = undefined;
        this.error = e.code === "EADDRINUSE" ? "Une autre app occupe la place réservée à la télé. Redémarre ton Mac, puis réessaie." : e.message;
        this.env.changed();
        reject(new Error(this.error));
      });
      server.listen(port, "0.0.0.0", () => resolve());
    });
  }
  async stop() {
    const s = this.server;
    this.server = undefined;
    this.asked = null;
    for (const r of this.ears.keys()) r.end();
    this.ears.clear();
    await this.closeVideos();
    s?.close();
    s?.closeAllConnections();
  }
  private async closeVideos(tv?: string) {
    for (const [id, o] of this.open) if (!tv || id === tv) { this.open.delete(id); await o.flux?.close(); }
  }

  /** La réponse donnée sur le Mac à la télé qui demande. */
  async accept(yes: boolean) {
    const a = this.asked;
    this.asked = null;
    if (!a) return;
    if (yes) await this.env.link({ id: randomUUID().slice(0, 8), name: a.name, key: a.key });
    else this.refused.set(a.key, Date.now());
    this.env.changed();
  }
  /** Une télé oubliée ne doit plus rien pouvoir ouvrir : toutes les adresses changent. */
  async forgot() {
    this.run = randomBytes(18).toString("hex");
    for (const r of this.ears.keys()) r.end();
    await this.closeVideos();
  }
  /** Envoie un ordre à la dernière télé arrivée, ou à toutes. */
  order(o: TvOrder, all = false) {
    const ears = [...this.ears.keys()];
    for (const r of all ? ears : ears.slice(-1)) r.write(`data: ${JSON.stringify(o)}\n\n`);
  }

  private fail(res: ServerResponse, code: number, erreur: string) { if (res.headersSent) res.destroy(); else this.json(res, { erreur }, code); }
  private json(res: ServerResponse, data: unknown, code = 200) {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(data));
  }

  private async answer(req: IncomingMessage, res: ServerResponse) {
    // un site ouvert dans un navigateur de la maison ne doit pas pouvoir parler au Mac : la télé, elle, n'a pas d'adresse web
    if (/^https?:/i.test(req.headers.origin ?? "") || !/^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(req.headers.host ?? "")) return void res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204, { "Access-Control-Allow-Headers": "x-cle, content-type, range", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Max-Age": "600" }).end();
    const url = new URL(req.url ?? "/", "http://mac");
    const [, first = "", second = "", third = "", last = ""] = url.pathname.split("/").map((x) => decodeURIComponent(x));
    if (first === "millemedia") return this.json(res, { app: "millemedia" });
    if (first === this.run) return this.media(req, res, second, third, last);
    if (first === "relier") return this.link(res, await this.body(req) as { nom?: unknown; code?: unknown; cle?: unknown });
    const key = req.headers["x-cle"], tv = typeof key === "string" && key && this.env.linked().find((t) => t.key === print(key));
    if (!tv) return this.fail(res, 401, "Cette télé n'est plus reliée au Mac.");
    if (first !== "api") return this.fail(res, 404, "Introuvable.");
    const b = await this.body(req) as Record<string, unknown>, text = (k: string) => String(b[k] ?? "");
    try {
      switch (second) {
        case "bibliotheque": return this.json(res, { base: `/${this.run}`, ...this.env.library() } satisfies TvLibrary);
        case "ouvrir": return this.json(res, await this.openVideo(tv.id, b as unknown as TvAsk));
        case "flux": return this.json(res, await this.env.streams(text("item")));
        case "titres": return this.json(res, await this.env.cues(text("item"), text("file"), text("sub")));
        case "chercher": return this.json(res, await this.env.search(text("item"), text("file"), Boolean(b.asked)));
        case "etat": {
          const s = b as unknown as TvState;
          // la fin d'un épisode peut arriver après la demande du suivant
          if (s.end && this.want.get(tv.id)?.key === `${text("item")} ${text("file")}`) { this.want.delete(tv.id); await this.closeVideos(tv.id); }
          this.env.state({ item: text("item"), file: text("file"), at: Number(s.at) || 0, total: Number(s.total) || 0, paused: Boolean(s.paused), end: Boolean(s.end), ...(s.error ? { error: String(s.error).slice(0, 200) } : {}) });
          return this.json(res, {});
        }
        default: return this.fail(res, 404, "Introuvable.");
      }
    } catch (e) { return this.fail(res, 400, (e as Error).message); }
  }

  private async body(req: IncomingMessage): Promise<unknown> {
    if (req.method !== "POST") return {};
    let text = "";
    for await (const d of req) { text += d; if (text.length > 20_000) throw new Error("Demande trop longue."); }
    try { return JSON.parse(text || "{}") ?? {}; } catch { return {}; }
  }

  private link(res: ServerResponse, b: { nom?: unknown; code?: unknown; cle?: unknown }) {
    const key = String(b.cle ?? ""), code = String(b.code ?? "");
    if (!/^[a-f0-9]{64}$/.test(key) || !/^\d{4}$/.test(code)) return this.fail(res, 400, "Demande illisible.");
    const p = print(key), say = (etat: string) => this.json(res, { etat });
    if (this.env.linked().some((t) => t.key === p)) return say("oui");
    if (Date.now() - (this.refused.get(p) ?? 0) < 60_000) return say("non");
    const now = this.call;
    // une seule demande à la fois : les suivantes attendent leur tour
    if (now && this.asked!.key !== p) return say("attente");
    const fresh = !now || now.code !== code;
    this.asked = { name: String(b.nom ?? "").replace(/[^\p{L}\p{N} .'()-]/gu, "").trim().slice(0, 40) || "Télé Samsung", code, key: p, at: fresh ? Date.now() : this.asked!.at };
    if (fresh) this.env.changed();
    say("attente");
  }

  private async openVideo(tv: string, q: TvAsk): Promise<TvOpen> {
    const item = String(q.item), id = String(q.file), want = { key: `${item} ${id}` };
    this.want.set(tv, want);
    const source = await this.env.source(item, id), { info: i, name: file } = source, langs = this.env.langs();
    if (this.want.get(tv) !== want) throw new Error("Lecture arrêtée.");
    if (!i.hasVideo) throw new Error("Aucune image dans ce fichier.");
    const pick = pickTracks(i, file, langs.audio, langs.sub), audio = Number.isInteger(q.audio) && i.audio[q.audio!] ? q.audio! : pick.audio;
    const effort = planFor(file, i, audio, Math.max(source.file || source.reply ? 0 : 1, Number(q.effort) || 0));
    if (effort && !i.duration) throw new Error("La durée de cette vidéo est inconnue : la télé ne peut pas la lire.");
    await this.closeVideos(tv);
    const ticket = randomBytes(12).toString("hex");
    const flux = effort ? new TvFlux(source.input, path.join(this.env.tmp, `tv-${ticket}`), { duration: i.duration, audio, copy: effort === 1, sound: source.sound }) : undefined;
    this.open.set(tv, { ticket, source, flux });
    const subs = i.subs.filter((s) => s.text);
    return {
      url: `/${this.run}/video/${ticket}/${flux ? "film.m3u8" : `film.${extOf(file)}`}`, effort, duration: i.duration,
      at: typeof q.at === "number" ? Math.max(0, q.at) : this.env.resume(item, id),
      audio: i.audio.map((t, n) => ({ name: trackName(t, n), plain: SOUND.test(t.codec) })), audioOn: audio,
      subs: subs.map((s, n) => ({ id: s.id, name: trackName(s, n) })), subOn: pick.sub || (subs.some((s) => s.id === "remote") ? "remote" : ""),
      ...(langs.online ? { search: pick.lack ? "auto" : "ask" } : {}),
    };
  }

  /** Un flux qui passe par le Mac sans être converti. */
  private async relay(req: IncomingMessage, res: ServerResponse, s: TvSource) {
    const r = await s.reply!(req.method === "HEAD" ? "HEAD" : "GET", req.headers.range);
    const h: Record<string, string> = { "Content-Type": TYPES[extOf(s.name)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
    for (const k of ["content-length", "content-range"]) { const v = r.headers.get(k); if (v) h[k] = v; }
    if (res.destroyed) return void r.body?.cancel();
    res.writeHead(r.status, h);
    if (!r.body) return void res.end();
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream);
    body.on("error", (e) => { console.error("[tv]", e.message); res.destroy(); });
    res.on("close", () => body.destroy());
    body.pipe(res);
  }

  /** Images, vidéos et ordres : la télé les ouvre par leur seule adresse, d'où le début secret. */
  private async media(req: IncomingMessage, res: ServerResponse, kind: string, name: string, part: string) {
    if (kind === "ecoute") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write("retry: 2000\n\n");
      this.ears.set(res, name);
      const beat = setInterval(() => res.write(":\n\n"), 15_000);
      res.on("close", () => { clearInterval(beat); if (this.ears.delete(res)) this.env.changed(); });
      this.env.changed();
      return;
    }
    if (kind === "pochette") {
      const c = await this.env.cover(path.basename(name), part === "flou").catch(() => null);
      if (!c) return this.fail(res, 404, "Introuvable.");
      return void res.writeHead(200, { "Content-Type": c.type, "Content-Length": c.data.length, "Cache-Control": "max-age=86400" }).end(c.data);
    }
    const o = kind === "video" ? [...this.open.values()].find((x) => x.ticket === name) : undefined;
    if (!o) return this.fail(res, 404, "Introuvable.");
    if (part.endsWith(".m3u8") && o.flux) return void res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" }).end(o.flux.list());
    const n = o.flux && part.match(/^(\d{1,6})\.ts$/);
    if (!o.flux && o.source.reply) return this.relay(req, res, o.source);
    const file = !o.flux ? o.source.file : n ? await o.flux.segment(Number(n[1])) : null;
    if (!file) return this.fail(res, 404, "Introuvable.");
    const { size } = await stat(file), r = byteRange(req.headers.range, size);
    if (!r) return void res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
    res.writeHead(r.part ? 206 : 200, { "Content-Type": TYPES[extOf(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes", "Content-Length": size ? r.end - r.start + 1 : 0, ...(r.part ? { "Content-Range": `bytes ${r.start}-${r.end}/${size}` } : {}) });
    if (req.method === "HEAD" || !size) return void res.end();
    // de gros morceaux : le disque lit moins souvent, et la 4K passe sans hoquet
    const s = createReadStream(file, { start: r.start, end: r.end, highWaterMark: 1 << 20 });
    s.on("error", (e) => { console.error("[tv]", e.message); res.destroy(); }); // disque débranché en pleine lecture
    res.on("close", () => s.destroy());
    s.pipe(res);
  }
}
