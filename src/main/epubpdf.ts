// Met un EPUB en pages (A5, comme un vrai livre) pour le lecteur en 3D : chaque chapitre est imprimé à part,
// sans script ni réseau, puis tout est réuni dans un PDF gardé en cache.
import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, session } from "electron";
import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFRef } from "pdf-lib";
import { extOf } from "../shared/kinds.ts";
import { epubChapters, openZip, type Zip } from "./archive.ts";

const MIMES: Record<string, string> = { xhtml: "application/xhtml+xml", html: "application/xhtml+xml", htm: "text/html", xml: "application/xhtml+xml", css: "text/css", svg: "image/svg+xml", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", otf: "font/otf", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2" };
// 1 px devient 1 point grâce à « scale » à l'impression
// (certains livres imposent leurs propres marges d'impression : les nôtres passent devant)
const STYLE = `@page { size: 420pt 595pt !important; margin: 50pt 42pt !important; }
html, body { margin: 0 !important; padding: 0 !important; background: none !important; writing-mode: horizontal-tb !important; width: auto !important; height: auto !important; columns: auto !important; }
body { font: 12px/1.5 "Iowan Old Style", Georgia, "Liberation Serif", serif; color: #000; text-align: justify; hyphens: auto; }
p { orphans: 2; widows: 2; }
h1, h2, h3, h4 { break-after: avoid; text-align: start; }
img, svg, video { max-width: 100% !important; max-height: 480px !important; break-inside: avoid; }
pre { white-space: pre-wrap; } audio, video { display: none; }`;

const books = new Map<string, Zip>();
let ready = false;
/** Une session à part : rien d'autre que le contenu du livre n'y est joignable. */
function room() {
  const s = session.fromPartition("mise-en-page");
  if (!ready) {
    ready = true;
    s.protocol.handle("epub", async (req) => {
      const u = new URL(req.url), name = decodeURIComponent(u.pathname.slice(1));
      try {
        return new Response(new Uint8Array(await books.get(u.host)!.read(name)), { headers: { "Content-Type": MIMES[extOf(name)] ?? "application/octet-stream", "Content-Security-Policy": "default-src 'self' data:; style-src 'self' 'unsafe-inline' data:; script-src 'none'" } });
      } catch { return new Response("", { status: 404 }); }
    });
    s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(epub|data|blob):/.test(d.url) }));
    s.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  }
  return s;
}

const running = new Map<string, Promise<string>>();
export async function epubPdf(file: string, cacheDir: string, progress: (part: number) => void): Promise<string> {
  const s = await stat(file);
  const key = createHash("sha1").update(`2|${file}|${s.size}|${s.mtimeMs}`).digest("hex");
  const dir = path.join(cacheDir, "pages"), out = path.join(dir, `${key}.pdf`);
  if (await stat(out).catch(() => null)) { void utimes(out, new Date(), new Date()).catch(() => {}); return out; }
  let p = running.get(key);
  if (!p) {
    p = layOut(file, key, out, progress).then(() => tidy(dir)).then(() => out).finally(() => running.delete(key));
    running.set(key, p);
  }
  return p;
}
/** Garde les 40 derniers livres mis en pages. */
async function tidy(dir: string) {
  const l = await Promise.all((await readdir(dir)).filter((n) => n.endsWith(".pdf")).map(async (n) => ({ n, t: (await stat(path.join(dir, n))).mtimeMs })));
  for (const x of l.sort((a, b) => b.t - a.t).slice(40)) await rm(path.join(dir, x.n), { force: true });
}

async function layOut(file: string, key: string, out: string, progress: (part: number) => void) {
  const zip = await openZip(file);
  const host = key.slice(0, 32);
  books.set(host, zip);
  const win = new BrowserWindow({ show: false, width: 420, height: 595, webPreferences: { session: room(), javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webgl: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    const { title, creator, chapters } = await epubChapters(zip);
    const book = await PDFDocument.create();
    const marks: { title: string; page: number; depth: number }[] = [];
    let good = 0;
    for (const [i, c] of chapters.entries()) {
      try {
        await win.loadURL(`epub://${host}/${c.path.split("/").map(encodeURIComponent).join("/")}`);
        await win.webContents.insertCSS(STYLE);
        const data = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
        const part = await PDFDocument.load(data);
        const at = book.getPageCount();
        for (const page of await book.copyPages(part, part.getPageIndices())) book.addPage(page);
        for (const t of c.titles) marks.push({ ...t, page: at });
        good++;
      } catch (e) { console.error("[mise en page]", c.path, (e as Error).message); }
      progress((i + 1) / (chapters.length + 1));
    }
    if (!good || !book.getPageCount()) throw new Error("Ce livre ne contient pas de texte lisible (il est peut-être protégé par un DRM).");
    if (title) book.setTitle(title);
    if (creator) book.setAuthor(creator);
    outline(book, marks);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(`${out}.tmp`, await book.save());
    await rename(`${out}.tmp`, out);
  } finally { win.destroy(); books.delete(host); zip.close(); }
}

/** Le sommaire du livre, que pdf-lib ne sait pas écrire seul. */
function outline(doc: PDFDocument, marks: { title: string; page: number; depth: number }[]) {
  if (!marks.length) return;
  interface Node { ref: PDFRef; title: string; page: number; kids: Node[] }
  const root: Node = { ref: doc.context.nextRef(), title: "", page: 0, kids: [] };
  const above = [root];
  for (const m of marks) {
    const depth = Math.min(m.depth, above.length - 1);
    const n: Node = { ref: doc.context.nextRef(), title: m.title, page: m.page, kids: [] };
    above[depth].kids.push(n);
    above.length = depth + 1;
    above.push(n);
  }
  const all = (n: Node): number => n.kids.reduce((s, k) => s + 1 + all(k), 0);
  const write = (n: Node, parent?: Node, i = 0) => {
    const d = doc.context.obj({});
    if (parent) {
      d.set(PDFName.of("Title"), PDFHexString.fromText(n.title));
      d.set(PDFName.of("Parent"), parent.ref);
      d.set(PDFName.of("Dest"), doc.context.obj([doc.getPage(n.page).ref, PDFName.of("Fit")]));
      if (parent.kids[i - 1]) d.set(PDFName.of("Prev"), parent.kids[i - 1].ref);
      if (parent.kids[i + 1]) d.set(PDFName.of("Next"), parent.kids[i + 1].ref);
    }
    if (n.kids.length) { d.set(PDFName.of("First"), n.kids[0].ref); d.set(PDFName.of("Last"), n.kids.at(-1)!.ref); d.set(PDFName.of("Count"), PDFNumber.of(all(n))); }
    doc.context.assign(n.ref, d);
    n.kids.forEach((k, j) => write(k, n, j));
  };
  write(root);
  doc.catalog.set(PDFName.of("Outlines"), root.ref);
}
