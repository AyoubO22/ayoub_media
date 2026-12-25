// Mangas (.cbz, .cbr, dossier d'images) et informations contenues dans un .epub.
import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import { IMAGE_EXT, extOf } from "../shared/kinds.ts";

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
      zip.on("error", () => reject(new Error("Archive illisible ou abîmée.")));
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

export async function epubInfo(file: string): Promise<{ title?: string; creator?: string; isbn?: string; cover?: Buffer }> {
  const zip = await openZip(file);
  try {
    const container = (await zip.read("META-INF/container.xml")).toString();
    const opf = decodeURIComponent(container.match(/full-path="([^"]+)"/)?.[1] ?? "");
    const text = (await zip.read(opf)).toString();
    const tag = (n: string) => xml(text.match(new RegExp(`<dc:${n}[^>]*>([\\s\\S]*?)</dc:${n}>`, "i"))?.[1]) || undefined;
    const items = [...text.matchAll(/<(?:opf:)?item\s[^>]*>/gi)].map((m) => m[0]);
    const attr = (s: string, a: string) => s.match(new RegExp(`\\s${a}="([^"]*)"`))?.[1];
    const coverId = text.match(/<meta[^>]*name="cover"[^>]*>/i)?.[0].match(/content="([^"]+)"/)?.[1];
    const it = items.find((i) => /properties="[^"]*cover-image/.test(i)) ?? items.find((i) => coverId && attr(i, "id") === coverId);
    const href = it && attr(it, "href");
    const cover = href ? await zip.read(path.posix.join(path.posix.dirname(opf), decodeURIComponent(xml(href)))).catch(() => undefined) : undefined;
    const isbn = [...text.matchAll(/<dc:identifier[^>]*>([^<]+)</gi)].map((m) => m[1].replace(/[^0-9X]/gi, "")).find((x) => /^97[89]\d{10}$/.test(x));
    return { title: tag("title"), creator: tag("creator"), isbn, cover };
  } finally { zip.close(); }
}
