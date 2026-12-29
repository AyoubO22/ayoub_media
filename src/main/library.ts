// La bibliothèque : un fichier markdown par fiche, les pochettes à côté.
//   items/film/dune.md    covers/dune-xxxx.jpg
// L'en-tête est du YAML dont chaque valeur est écrite en JSON, donc lisible par tout le monde.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FilePosition, FoundFile, Item, Kind } from "../shared/types.ts";
import { KINDS, bookProgress, norm, readerFor } from "../shared/kinds.ts";

export function serialize(item: Item): string {
  const { review, ...meta } = item;
  const lines = Object.entries(meta)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `---\n${lines.join("\n")}\n---\n${review ? `\n${review}\n` : ""}`;
}

export function parse(text: string): Item {
  const m = text.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error("en-tête introuvable");
  const meta: Record<string, unknown> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i < 1) continue;
    const raw = line.slice(i + 1).trim();
    try { meta[line.slice(0, i).trim()] = JSON.parse(raw); } catch { meta[line.slice(0, i).trim()] = raw; }
  }
  if (!meta.id || !meta.title || !KINDS.some((k) => k.id === meta.kind)) throw new Error("id, titre ou type manquant");
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  // « year: 2010 » écrit à la main, sans guillemets : l'interface attend du texte
  for (const k of ["year", "creator", "originalTitle", "synopsis", "startedAt", "finishedAt", "platform", "isbn"]) if (typeof meta[k] === "number") meta[k] = String(meta[k]);
  return {
    ...(meta as unknown as Item),
    id: String(meta.id), title: String(meta.title),
    genres: list(meta.genres), tags: list(meta.tags), files: list(meta.files),
    status: (meta.status as Item["status"]) ?? "envie",
    addedAt: String(meta.addedAt ?? new Date(0).toISOString()),
    updatedAt: String(meta.updatedAt ?? new Date(0).toISOString()),
    review: m[2].trim(),
  };
}

const slug = (s: string) => norm(s).replace(/\s+/g, "-").slice(0, 60) || "sans-titre";
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const { compare } = new Intl.Collator("fr", { numeric: true });
const byOrder = (a: { season?: number; episode?: number; path: string }, b: typeof a) =>
  (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0) || compare(a.path, b.path);
/** Audiolivre découpé avec le numéro de piste en fin de nom (« Title_and_Intro_0 », « Chapter_1_1 ») : l'alphabet mettrait l'intro après les chapitres. */
export function arrange<T extends { season?: number; episode?: number; path: string }>(files: T[]): T[] {
  const out = [...files].sort(byOrder), audio = out.filter((f) => readerFor(f.path) === "audio");
  const names = audio.map((f) => path.basename(f.path).replace(/\.[^.]+$/, "")), track = names.map((n) => Number(/[\s_-](\d{1,4})$/.exec(n)?.[1] ?? NaN));
  if (audio.length < 2 || track.some(Number.isNaN) || new Set(track).size < track.length || names.some((n) => /^\d/.test(n)) || new Set(audio.map((f) => path.dirname(f.path))).size > 1) return out;
  const sorted = audio.map((f, i) => ({ f, n: track[i] })).sort((a, b) => a.n - b.n);
  return out.map((f) => (readerFor(f.path) === "audio" ? sorted.shift()!.f : f));
}

export class Library {
  items = new Map<string, Item>();
  /** fichiers illisibles : signalés, jamais écrasés */
  broken: { file: string; why: string }[] = [];
  private queue = new Map<string, Promise<void>>();
  dir: string;
  onChange: (change: { items?: Item[]; removed?: string[] }) => void = () => {};

  constructor(dir: string) { this.dir = dir; }
  get coversDir() { return path.join(this.dir, "covers"); }
  private fileOf(item: Pick<Item, "id" | "kind">) { return path.join(this.dir, "items", item.kind, `${item.id}.md`); }

  async load() {
    this.items.clear();
    this.broken = [];
    await mkdir(this.coversDir, { recursive: true });
    for (const k of KINDS) {
      const dir = path.join(this.dir, "items", k.id);
      await mkdir(dir, { recursive: true });
      const names = (await readdir(dir)).filter((n) => n.endsWith(".md") && !n.startsWith("."));
      // lues ensemble : une par une, des centaines de fiches retardent l'ouverture, surtout sur un disque externe
      const texts = await Promise.all(names.map((n) => readFile(path.join(dir, n), "utf8").catch((e: Error) => e)));
      for (const [i, name] of names.entries()) {
        const file = path.join(dir, name), text = texts[i];
        try {
          if (text instanceof Error) throw text;
          const item = parse(text);
          item.files = arrange(item.files);
          // le nom et le dossier du fichier font foi
          item.id = name.slice(0, -3);
          item.kind = k.id;
          if (this.items.has(item.id)) throw new Error(`deux fiches portent le nom ${item.id}`);
          this.items.set(item.id, item);
        } catch (e) {
          this.broken.push({ file, why: (e as Error).message });
        }
      }
    }
  }

  get(id: string): Item {
    const item = this.items.get(id);
    if (!item) throw new Error("Cette fiche n'existe plus.");
    return item;
  }

  /** Écritures d'une même fiche l'une après l'autre, via un fichier temporaire. */
  private write(item: Item): Promise<void> {
    const file = this.fileOf(item);
    const text = serialize(item);
    const next = (this.queue.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, file);
    });
    this.queue.set(file, next);
    return next;
  }
  async flush() { await Promise.allSettled(this.queue.values()); }

  async create(data: Partial<Item> & { kind: Kind; title: string }): Promise<Item> {
    const base = slug(data.title);
    let id = base;
    for (let n = 2; this.items.has(id) || KINDS.some((k) => existsSync(this.fileOf({ id, kind: k.id }))); n++) id = `${base}-${n}`;
    const now = new Date().toISOString();
    const item: Item = { genres: [], tags: [], files: [], status: "envie", review: "", addedAt: now, ...data, id, updatedAt: now };
    this.items.set(id, item);
    await this.write(item);
    this.onChange({ items: [item] });
    return item;
  }

  async update(id: string, patch: Partial<Item>): Promise<Item> {
    const before = this.get(id);
    const item: Item = { ...before, ...patch, id, updatedAt: new Date().toISOString() };
    if (patch.status && patch.status !== before.status) {
      if (patch.status === "encours" && !item.startedAt) item.startedAt = today();
      if (patch.status === "termine" && !item.finishedAt) item.finishedAt = today();
      // « fini » coché par erreur à l'instant : pas de fausse date au journal
      if (before.status === "termine" && before.finishedAt === today() && !("finishedAt" in patch)) item.finishedAt = undefined;
    }
    this.items.set(id, item);
    await this.write(item);
    if (item.kind !== before.kind) { await this.queue.get(this.fileOf(before))?.catch(() => {}); const cur = this.items.get(id); if (!cur || this.fileOf(cur) !== this.fileOf(before)) await rm(this.fileOf(before), { force: true }); }
    this.onChange({ items: [item] });
    return item;
  }

  async remove(id: string) {
    const item = this.get(id);
    // retirée d'abord : une position enregistrée pendant l'effacement recréerait le fichier
    this.items.delete(id);
    await this.queue.get(this.fileOf(item))?.catch(() => {});
    try { await rm(this.fileOf(item), { force: true }); } catch (e) { this.items.set(id, item); throw e; }
    if (item.cover) await rm(path.join(this.coversDir, path.basename(item.cover)), { force: true });
    this.onChange({ removed: [id] });
  }

  async setCover(id: string, data: Uint8Array): Promise<Item> {
    const ext = imageExt(data);
    if (!ext) throw new Error("Ce fichier n'est pas une image reconnue.");
    this.get(id);
    const name = `${id}-${Date.now().toString(36)}.${ext}`;
    await mkdir(this.coversDir, { recursive: true });
    await writeFile(path.join(this.coversDir, name), data);
    if (!this.items.has(id)) await rm(path.join(this.coversDir, name), { force: true }); // supprimée entre-temps
    const old = this.get(id).cover;
    const item = await this.update(id, { cover: name });
    if (old && old !== name) await rm(path.join(this.coversDir, path.basename(old)), { force: true });
    return item;
  }

  async addFiles(id: string, files: FoundFile[]): Promise<Item> {
    const item = this.get(id);
    const have = new Set(item.files.map((f) => f.path.normalize()));
    const added = files.filter((f) => !have.has(f.path.normalize())).map((f) => ({ ...f, id: randomUUID().slice(0, 8) }));
    return this.update(id, { files: arrange([...item.files, ...added]) });
  }

  /** Position de lecture, avec le statut et l'avancement qui en découlent. */
  async savePosition(id: string, fileId: string, pos: Omit<FilePosition, "at">, reach?: { rank: number; more: boolean }): Promise<Item> {
    const item = this.get(id);
    const old = item.files.find((f) => f.id === fileId);
    if (!old) throw new Error("Ce fichier n'est plus rattaché à la fiche.");
    const done = pos.done || Boolean(old.position?.done);
    const files = item.files.map((f) => (f.id === fileId ? { ...f, position: { ...pos, done, at: new Date().toISOString() } } : f));
    const patch: Partial<Item> = { files };
    const doneCount = files.filter((f) => f.position?.done).length;
    if (item.status === "envie" || item.status === "pause") patch.status = "encours";
    if (["serie", "anime", "manga"].includes(item.kind)) patch.progress = Math.max(item.progress ?? 0, !reach?.rank ? doneCount : done ? reach.rank : 0);
    // les secondes d'un audiolivre ne sont pas des pages
    if (item.kind === "livre" && files.length === 1 && pos.total > 1 && !pos.loc && readerFor(old.path) !== "audio") {
      patch.progress = Math.round(pos.value);
      patch.total ??= item.total ?? pos.total;
    }
    const book = item.kind === "livre" ? bookProgress({ ...item, files }) : null;
    const complete = book ? Math.max(book.read, book.listened) >= 1 : files.every((f) => f.position?.done) && (!["serie", "anime", "manga"].includes(item.kind) || files.length >= (item.total ?? 0));
    if (complete && !reach?.more && !old.position?.done && item.status !== "termine") patch.status = "termine";
    return this.update(id, patch);
  }

  /** Ajoute du temps de lecture ou d'écoute à la journée en cours. */
  async addTime(id: string, field: "readTime" | "listenTime", seconds: number): Promise<Item> {
    const old = this.get(id)[field] ?? {};
    const day = today();
    return this.update(id, { [field]: { ...old, [day]: Math.round((old[day] ?? 0) + seconds) } });
  }

  async setDone(id: string, fileId: string, done: boolean, reach?: { rank: number; more: boolean }): Promise<Item> {
    if (done) {
      const f = this.get(id).files.find((x) => x.id === fileId);
      return this.savePosition(id, fileId, { value: f?.position?.value ?? 0, total: f?.position?.total ?? 0, loc: f?.position?.loc, done: true }, reach);
    }
    const item = this.get(id), files = item.files.map((f) => (f.id === fileId ? { ...f, position: undefined } : f));
    // coché par erreur à l'instant : la fiche n'est plus « finie » non plus
    const undo: Partial<Item> = item.status === "termine" && item.finishedAt === today() ? { status: "encours" } : {};
    if (reach?.rank) return this.update(id, { ...undo, files, progress: Math.min(item.progress ?? 0, reach.rank - 1) });
    return this.update(id, { ...undo, files, progress: files.filter((f) => f.position?.done).length });
  }

  /** Le disque a changé de nom ou de place : on remplace le début des chemins. */
  relocate(from: string, to: string): Promise<number> { return this.repath((p) => (p.startsWith(`${from}/`) ? to + p.slice(from.length) : null)); }
  /** Change les chemins qui le demandent. Un fichier déjà rattaché à sa nouvelle place rejoint l'ancien, qui garde son avancement. */
  async repath(next: (p: string) => string | null): Promise<number> {
    let n = 0;
    for (const id of [...this.items.keys()]) {
      const item = this.items.get(id); // relue : elle a pu changer, ou disparaître, pendant l'écriture des autres
      if (!item) continue;
      const to = item.files.map((f) => next(f.path));
      if (!to.some(Boolean)) continue;
      const moved = item.files.flatMap((f, i) => (to[i] ? [{ ...f, path: to[i]! }] : []));
      n += moved.length;
      const at = new Map(moved.map((f) => [f.path, f]));
      const rest = item.files.filter((f, i) => {
        const old = to[i] ? undefined : at.get(f.path);
        if (old && f.position && (!old.position || f.position.at > old.position.at)) old.position = f.position;
        return !to[i] && !old;
      });
      await this.update(item.id, { files: arrange([...rest, ...at.values()]) });
    }
    return n;
  }
}

export function imageExt(b: Uint8Array): string | null {
  const hex = Buffer.from(b.subarray(0, 12));
  if (hex[0] === 0xff && hex[1] === 0xd8) return "jpg";
  if (hex.subarray(0, 4).toString("latin1") === "\x89PNG") return "png";
  if (hex.subarray(0, 3).toString("latin1") === "GIF") return "gif";
  if (hex.subarray(0, 4).toString("latin1") === "RIFF" && hex.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (hex.subarray(4, 12).toString("latin1") === "ftypavif") return "avif";
  return null;
}
