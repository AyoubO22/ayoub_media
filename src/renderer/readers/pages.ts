// D'où viennent les pages d'un manga : une archive d'images, ou un PDF rendu à la volée.
import type { Item, MediaFile } from "../../shared/types.ts";
import { readerFor } from "../../shared/kinds.ts";
import { api, fileUrl } from "../api.ts";

export interface PageImage { url: string; w: number; h: number }
export interface PageSource {
  count: number;
  /** Page prête à dessiner, déjà décodée. */
  page(i: number): Promise<PageImage>;
  /** Page déjà prête, sans attendre. */
  ready(i: number): PageImage | undefined;
  thumb(i: number): Promise<string>;
  close(): void;
}

/** Garde les `max` dernières valeurs demandées. */
class Recent<T> {
  private map = new Map<number, Promise<T>>();
  private max: number;
  private drop: (v: T) => void;
  constructor(max: number, drop: (v: T) => void) { this.max = max; this.drop = drop; }
  get(i: number, make: () => Promise<T>): Promise<T> {
    let p = this.map.get(i);
    if (p) this.map.delete(i);
    else { p = make(); p.catch(() => this.map.delete(i)); }
    this.map.set(i, p);
    while (this.map.size > this.max) {
      const [k, old] = this.map.entries().next().value!;
      this.map.delete(k);
      // l'image peut encore être à l'écran pendant une animation
      setTimeout(() => void old.then(this.drop, () => {}), 3000);
    }
    return p;
  }
  clear() { for (const p of this.map.values()) void p.then(this.drop, () => {}); this.map.clear(); }
}

function source(count: number, load: (i: number) => Promise<Blob>, small: (i: number) => Promise<string>, end: () => void): PageSource {
  const done = new Map<number, PageImage>();
  const kept = new Map<number, HTMLImageElement>(); // garde l'image décodée : pas d'éclair blanc en tournant
  const cache = new Recent<PageImage & { i: number }>(14, (p) => { URL.revokeObjectURL(p.url); if (done.get(p.i) === p) { done.delete(p.i); kept.delete(p.i); } });
  const thumbs = new Recent<string>(400, (u) => { if (u.startsWith("blob:")) URL.revokeObjectURL(u); });
  return {
    count,
    ready: (i) => done.get(i),
    page: (i) => cache.get(i, async () => {
      const img = new Image();
      img.src = URL.createObjectURL(await load(i));
      await img.decode();
      const p = { url: img.src, w: img.naturalWidth, h: img.naturalHeight, i };
      done.set(i, p); kept.set(i, img);
      return p;
    }),
    thumb: (i) => thumbs.get(i, () => small(i)),
    close() { cache.clear(); thumbs.clear(); done.clear(); kept.clear(); end(); },
  };
}

export async function openPages(item: Item, file: MediaFile): Promise<PageSource> {
  if (readerFor(file.path) !== "pdf") {
    const count = await api.comicPages(item.id, file.id);
    const url = (i: number) => `app://local/page/${encodeURIComponent(item.id)}/${file.id}/${i}`;
    const load = async (i: number) => { const r = await fetch(url(i)); if (!r.ok) throw new Error(await r.text()); return r.blob(); };
    return source(count, load, async (i) => `${url(i)}?w=260`, () => {});
  }
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const task = pdfjs.getDocument({ url: fileUrl(item.id, file.id), cMapUrl: "app://local/pdfjs/cmaps/", standardFontDataUrl: "app://local/pdfjs/standard_fonts/", wasmUrl: "app://local/pdfjs/wasm/", iccUrl: "app://local/pdfjs/iccs/" });
  let locked = false;
  task.onPassword = () => { locked = true; void task.destroy(); };
  const doc = await task.promise.catch((e) => { throw new Error(locked ? "Ce PDF est protégé par un mot de passe : ouvre-le avec Aperçu." : `PDF illisible : ${e.message}`); });
  // une page à la fois, la page lue avant les vignettes
  const waiting: { first: boolean; go(): void }[] = [];
  let busy = false;
  const turn = async <T,>(first: boolean, job: () => Promise<T>): Promise<T> => {
    if (busy) await new Promise<void>((go) => waiting.push({ first, go }));
    busy = true;
    try { return await job(); } finally { busy = false; const k = waiting.findIndex((x) => x.first); waiting.splice(Math.max(0, k), 1)[0]?.go(); }
  };
  const draw = (i: number, height: number, first: boolean) => turn(first, async () => {
    const page = await doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(height / base.height, 4096 / base.width) });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    await page.render({ canvas, viewport }).promise;
    page.cleanup();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", first ? 0.93 : 0.7));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("Page impossible à dessiner.");
    return blob;
  });
  const height = Math.min(3200, Math.round(screen.height * devicePixelRatio * 1.4));
  if (!item.cover) void draw(0, 900, false).then(async (b) => api.coverFromData(item.id, new Uint8Array(await b.arrayBuffer()))).catch(() => {});
  return source(doc.numPages, (i) => draw(i, height, true), async (i) => URL.createObjectURL(await draw(i, 300, false)), () => void task.destroy());
}
