// Mangas (.cbz, .cbr, dossier d'images) et informations contenues dans un .epub.
import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile, utimes } from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import { IMAGE_EXT, extOf } from "../shared/kinds.ts";
import type { Seg } from "../shared/sync.ts";

const order = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
const isPage = (n: string) => IMAGE_EXT.has(extOf(n)) && !/(^|\/)(\.|__MACOSX)/.test(n);

export interface Zip { names: string[]; read(name: string): Promise<Buffer>; close(): void }

const MAX_ENTRY = 200 * 1024 * 1024;
export function openZip(source: string | Buffer): Promise<Zip> {
  return new Promise((resolve, reject) => {
    const ready = (err: Error | null, zip?: yauzl.ZipFile) => {
      if (err || !zip) return reject(new Error("Archive illisible ou abîmée."));
      const entries = new Map<string, yauzl.Entry>();
      zip.on("entry", (e: yauzl.Entry) => { if (!e.fileName.endsWith("/")) entries.set(e.fileName, e); zip.readEntry(); });
      zip.on("error", () => { zip.close(); reject(new Error("Archive illisible ou abîmée.")); });
      zip.on("end", () => resolve({
        names: [...entries.keys()],
        read: (name) => new Promise((ok, no) => {
          const e = entries.get(name);
          if (!e) return no(new Error(`${name} est absent de l'archive.`));
          if (e.uncompressedSize > MAX_ENTRY) return no(new Error("Page trop lourde."));
          zip.openReadStream(e, (er, s) => {
            if (er || !s) return no(er ?? new Error("Page illisible."));
            const parts: Buffer[] = [];
            s.on("data", (d: Buffer) => parts.push(d)).on("end", () => ok(Buffer.concat(parts))).on("error", no);
          });
        }),
        close: () => zip.close(),
      }));
      zip.readEntry();
    };
    const opts = { lazyEntries: true, autoClose: false } as const;
    if (typeof source === "string") yauzl.open(source, opts, ready);
    else yauzl.fromBuffer(source, opts, ready);
  });
}

interface Comic { pages: string[]; read(i: number): Promise<Buffer>; close(): void }
const opened = new Map<string, Promise<Comic>>();

async function folder(dir: string): Promise<Comic> {
  const names = (await readdir(dir, { recursive: true })).filter(isPage).sort(order);
  return { pages: names, read: (i) => readFile(path.join(dir, names[i])), close() {} };
}

async function load(file: string, cacheDir: string): Promise<Comic> {
  const s = await stat(file);
  if (s.isDirectory()) return folder(file);
  const fd = await open(file);
  const head = Buffer.alloc(8);
  await fd.read(head, 0, 8, 0).finally(() => fd.close());
  // l'extension ment souvent : un .cbr est parfois un zip
  if (head.toString("latin1", 0, 2) === "PK") {
    const zip = await openZip(file);
    const pages = zip.names.filter(isPage).sort(order);
    return { pages, read: (i) => zip.read(pages[i]), close: zip.close };
  }
  if (head.toString("latin1", 0, 4) !== "Rar!") throw new Error("Format d'archive non pris en charge (seulement CBZ, CBR ou un dossier d'images).");
  const out = path.join(cacheDir, "comics", createHash("sha1").update(`${file}|${s.size}|${s.mtimeMs}`).digest("hex"));
  if (!(await stat(out).catch(() => null))) {
    const { createExtractorFromFile } = await import("node-unrar-js");
    const tmp = `${out}.tmp`;
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    const ex = await createExtractorFromFile({ filepath: file, targetPath: tmp });
    // seulement des images, et jamais un chemin qui sortirait du dossier
    const { files } = ex.extract({ files: (h) => isPage(h.name) && !h.name.split(/[\\/]/).includes("..") && !path.isAbsolute(h.name) });
    for (const _ of files); // l'extraction se fait au fil de l'itération
    await rename(tmp, out);
  }
  const now = new Date(); await utimes(out, now, now).catch(() => {}); // lue à l'instant : le ménage du cache la garde
  return folder(out);
}

export async function comic(file: string, cacheDir: string): Promise<Comic> {
  let c = opened.get(file);
  if (!c) {
    c = load(file, cacheDir).then((x) => {
      if (!x.pages.length) throw new Error("Aucune image dans ce fichier.");
      return x;
    });
    opened.set(file, c);
    c.catch(() => opened.delete(file));
    // garder peu d'archives ouvertes, pour pouvoir éjecter le disque
    if (opened.size > 2) {
      const [old, p] = opened.entries().next().value!;
      opened.delete(old);
      setTimeout(() => p.then((x) => x.close(), () => {}), 10_000);
    }
  }
  return c;
}
export function closeComics() {
  for (const p of opened.values()) p.then((x) => x.close(), () => {});
  opened.clear();
}

const xml = (s = "") => s.replace(/<[^>]+>/g, "").replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

const attr = (s: string, a: string) => xml(s.match(new RegExp(`\\s${a}\\s*=\\s*["']([^"']*)["']`))?.[1]);
/** « 100%.xhtml » n'est pas un nom encodé : on le garde tel quel. */
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const beside = (from: string, href: string) => path.posix.join(path.posix.dirname(from), decoded(href));
async function readOpf(zip: Zip) {
  const container = (await zip.read("META-INF/container.xml")).toString();
  const opf = decoded(container.match(/full-path\s*=\s*["']([^"']+)["']/)?.[1] ?? "");
  const text = (await zip.read(opf)).toString();
  return { opf, text, items: [...text.matchAll(/<(?:\w+:)?item\s[^>]*>/gi)].map((m) => m[0]) };
}

/** Les chapitres dans l'ordre de lecture, avec les titres du sommaire qui y mènent. */
export async function epubChapters(zip: Zip): Promise<{ title: string; creator: string; chapters: { path: string; titles: { title: string; depth: number }[] }[] }> {
  const { opf, text, items } = await readOpf(zip);
  const byId = new Map(items.map((i) => [attr(i, "id"), i]));
  const spine = [...text.matchAll(/<(?:\w+:)?itemref\s[^>]*>/gi)].filter((m) => attr(m[0], "linear") !== "no").map((m) => byId.get(attr(m[0], "idref"))).filter((i) => i !== undefined).map((i) => beside(opf, attr(i, "href")));
  const toc: { path: string; title: string; depth: number }[] = [];
  const nav = items.find((i) => /\bnav\b/.test(attr(i, "properties"))), ncx = items.find((i) => /x-dtbncx/.test(attr(i, "media-type")));
  const from = nav ?? ncx;
  if (from) {
    const at = beside(opf, attr(from, "href"));
    let body = (await zip.read(at).catch(() => Buffer.alloc(0))).toString();
    if (nav) body = body.match(/<nav\b[^>]*type\s*=\s*["'][^"']*\btoc\b[\s\S]*?<\/nav>/i)?.[0] ?? "";
    let depth = -1, label = "";
    for (const [tag, close] of body.matchAll(nav ? /<(\/?)ol\b[^>]*>|<a\s[\s\S]*?<\/a>/gi : /<(\/?)(?:\w+:)?navPoint\b[^>]*>|<(?:\w+:)?text\b[^>]*>[\s\S]*?<\/(?:\w+:)?text>|<(?:\w+:)?content\s[^>]*>/gi)) {
      if (/^<\/?(?:\w+:)?(ol|navPoint)\b/i.test(tag)) depth += close ? -1 : 1;
      else if (nav) toc.push({ path: beside(at, attr(tag.slice(0, tag.indexOf(">") + 1), "href").split("#")[0]), title: xml(tag).replace(/\s+/g, " "), depth: Math.max(0, depth) });
      else if (/^<(?:\w+:)?text/i.test(tag)) label = xml(tag).replace(/\s+/g, " ");
      else if (depth >= 0) toc.push({ path: beside(at, attr(tag, "src").split("#")[0]), title: label, depth });
    }
  }
  const tag = (n: string) => xml(text.match(new RegExp(`<dc:${n}[^>]*>([\\s\\S]*?)</dc:${n}>`, "i"))?.[1]);
  return { title: tag("title"), creator: tag("creator"), chapters: spine.filter((p) => zip.names.includes(p)).map((p) => ({ path: p, titles: toc.filter((t) => t.path === p && t.title).map(({ title, depth }) => ({ title, depth })) })) };
}

/** « 1:02:03.5 », « 12.5s », « 500ms », « 2min » */
export function clock(v: string): number {
  const m = v.trim().match(/^([\d.]+)(h|min|s|ms)?$/);
  if (m) return +m[1] * ({ h: 3600, min: 60, s: 1, ms: 0.001 }[m[2] ?? "s"] ?? 1);
  return v.trim().split(":").reduce((s, x) => s * 60 + (parseFloat(x) || 0), 0);
}

/** Synchronisation fournie par l'éditeur (« media overlays » d'EPUB 3) ; null s'il n'y en a pas. */
export async function epubOverlay(file: string): Promise<Overlay | null> {
  // demandée à chaque morceau d'audio lu : la dernière est gardée
  const s = await stat(file), key = `${file}|${s.size}|${s.mtimeMs}`;
  if (overlay?.key !== key) {
    const it = { key, value: readOverlay(file) };
    overlay = it;
    it.value.catch(() => { if (overlay === it) overlay = null; });
  }
  return overlay!.value;
}
type Overlay = { audio: string[]; sections: Record<number, (Omit<Seg, "a"> & { n: number })[]> };
let overlay: { key: string; value: Promise<Overlay | null> } | null = null;
async function readOverlay(file: string): Promise<Overlay | null> {
  const zip = await openZip(file);
  try {
    const { opf, text, items } = await readOpf(zip);
    if (!items.some((i) => attr(i, "media-overlay"))) return null;
    const byId = new Map(items.map((i) => [attr(i, "id"), i]));
    const spine = [...text.matchAll(/<(?:\w+:)?itemref\s[^>]*>/gi)].map((m) => byId.get(attr(m[0], "idref")) ?? "");
    const at = new Map(spine.map((i, n) => [beside(opf, attr(i, "href")), n]));
    const audio: string[] = [];
    const sections: Record<number, (Omit<Seg, "a"> & { n: number })[]> = {};
    for (const smilId of new Set(spine.map((i) => attr(i, "media-overlay")).filter(Boolean))) {
      const smil = beside(opf, attr(byId.get(smilId) ?? "", "href"));
      const body = (await zip.read(smil).catch(() => Buffer.alloc(0))).toString();
      for (const [par] of body.matchAll(/<(?:\w+:)?par\b[\s\S]*?<\/(?:\w+:)?par>/gi)) {
        const t = par.match(/<(?:\w+:)?text\s[^>]*>/i)?.[0], a = par.match(/<(?:\w+:)?audio\s[^>]*>/i)?.[0];
        if (!t || !a) continue;
        const [doc, id] = attr(t, "src").split("#");
        const index = at.get(beside(smil, doc)), name = beside(smil, attr(a, "src"));
        if (index === undefined || !id || !zip.names.includes(name)) continue;
        if (!audio.includes(name)) audio.push(name);
        const end = attr(a, "clipEnd");
        (sections[index] ??= []).push({ id: decoded(id), n: audio.indexOf(name), s: clock(attr(a, "clipBegin") || "0"), e: end ? clock(end) : 1e9 });
      }
    }
    return audio.length ? { audio, sections } : null;
  } finally { zip.close(); }
}

const taken = new Map<string, Promise<string>>();
/** Sort un fichier audio de l'EPUB ; ce dossier est vidé à chaque lancement de l'app. */
export async function epubAudio(file: string, name: string, cacheDir: string): Promise<string> {
  const s = await stat(file);
  const key = createHash("sha1").update(`${file}|${s.size}|${s.mtimeMs}|${name}`).digest("hex");
  let p = taken.get(key);
  if (!p) {
    p = (async () => {
      const out = path.join(cacheDir, "tmp", `${key}.${extOf(name)}`);
      const zip = await openZip(file);
      try { await mkdir(path.dirname(out), { recursive: true }); await writeFile(out, await zip.read(name)); } finally { zip.close(); }
      return out;
    })();
    taken.set(key, p);
    p.catch(() => taken.delete(key));
  }
  return p;
}

export async function epubInfo(file: string): Promise<{ title?: string; creator?: string; isbn?: string; cover?: Buffer }> {
  const zip = await openZip(file);
  try {
    const { opf, text, items } = await readOpf(zip);
    const tag = (n: string) => xml(text.match(new RegExp(`<dc:${n}[^>]*>([\\s\\S]*?)</dc:${n}>`, "i"))?.[1]) || undefined;
    const coverId = text.match(/<meta[^>]*name="cover"[^>]*>/i)?.[0].match(/content="([^"]+)"/)?.[1];
    const it = items.find((i) => /properties="[^"]*cover-image/.test(i)) ?? items.find((i) => coverId && attr(i, "id") === coverId);
    const href = it && attr(it, "href");
    const cover = href ? await zip.read(beside(opf, href)).catch(() => undefined) : undefined;
    const isbn = [...text.matchAll(/<dc:identifier[^>]*>([^<]+)</gi)].map((m) => m[1].replace(/[^0-9X]/gi, "")).find((x) => /^97[89]\d{10}$/.test(x));
    return { title: tag("title"), creator: tag("creator"), isbn, cover };
  } finally { zip.close(); }
}
