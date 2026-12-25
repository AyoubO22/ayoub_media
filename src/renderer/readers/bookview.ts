// Un EPUB d'un seul tenant : chaque chapitre a sa place dans la page et se remplit quand on en approche.
import { EpubCFI, type Book } from "epubjs";

export interface Shown { document: Document; window: Window; sectionIndex: number; cfiFromRange(r: Range): string }
export type Target = string | number;
export interface Place { cfi: string; section: number; end: boolean }
/** Une feuille : tout le livre est posé sur la même grille, une feuille tous les `pitch` pixels. */
export interface Sheet { width: number; height: number; gap: number; pitch: number; top: number; bottom: number }
interface Section { index: number; href: string; cfiBase: string; render(load: unknown): Promise<string> }
interface Slot { section: Section; host: HTMLElement; frame?: HTMLIFrameElement; shown?: Shown; ready?: Promise<void>; watch?: ResizeObserver; pages: number }

export class BookView {
  readonly root: HTMLElement;
  private slots: Slot[];
  private book: Book;
  private dress: (d: Document, s: Sheet) => void;
  private measure: (w: number, h: number) => Sheet;
  sheet: Sheet;
  private on: { move(p: Place): void; key(k: string): void; touch(): void };
  private clicks: ((e: MouseEvent, c: Shown) => void)[] = [];
  private pin: { i: number; y: () => number; until: number } | null = null;
  private turn = 0;
  private timer = 0;
  private later = 0;
  private frame = 0;
  private stop = new AbortController();
  private size: ResizeObserver;

  constructor(book: Book, box: HTMLElement, measure: BookView["measure"], dress: BookView["dress"], on: BookView["on"]) {
    this.book = book; this.dress = dress; this.on = on; this.measure = measure;
    this.sheet = measure(box.clientWidth, box.clientHeight);
    this.root = Object.assign(document.createElement("div"), { className: "book-scroll" });
    this.slots = (book.spine as unknown as { spineItems: Section[] }).spineItems.map((section) => {
      const host = Object.assign(document.createElement("div"), { className: "book-part" });
      host.style.height = `${this.sheet.pitch}px`;
      this.root.append(host);
      return { section, host, pages: 0 };
    });
    box.append(this.root);
    const o = { passive: true, signal: this.stop.signal };
    this.root.addEventListener("scroll", () => { this.moved(); if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; if (!this.stop.signal.aborted) this.fill(); }); }, o);
    for (const e of ["wheel", "pointerdown"]) this.root.addEventListener(e, () => this.touched(), o);
    let was = "", at: string | undefined;
    this.size = new ResizeObserver(() => {
      // une autre fenêtre refait toutes les feuilles : on revient à la ligne qu'on lisait
      const now = `${this.root.clientWidth}x${this.root.clientHeight}`;
      if (was && was !== now && this.root.clientHeight) {
        at ??= this.last?.cfi;
        clearTimeout(this.later);
        this.later = window.setTimeout(() => { const to = at; at = undefined; this.restyle(); if (to) void this.show(to); }, 130);
      }
      was = now;
      this.fill();
    });
    this.size.observe(this.root);
  }
  private last: Place | null = null;
  getContents(): Shown[] { return this.slots.flatMap((s) => (s.shown ? [s.shown] : [])); }
  onClick(f: (e: MouseEvent, c: Shown) => void) { this.clicks.push(f); }
  close() { this.stop.abort(); this.size.disconnect(); clearTimeout(this.timer); clearTimeout(this.later); for (const s of this.slots) s.watch?.disconnect(); this.root.remove(); }
  /** Refait les feuilles après un changement de taille, de police ou de couleur. */
  restyle() {
    this.sheet = this.measure(this.root.clientWidth, this.root.clientHeight);
    for (const s of this.slots) {
      if (s.shown) { this.dress(s.shown.document, this.sheet); this.fit(s); }
      else s.host.style.height = `${Math.max(1, s.pages) * this.sheet.pitch}px`;
    }
  }
  /** L'utilisateur reprend la main : ne plus ramener la page à la destination d'un saut. */
  touched() { this.pin = null; this.on.touch(); }
  scroll(d: number, smooth: boolean) { this.pin = null; this.root.scrollBy({ top: d, behavior: smooth ? "smooth" : "auto" }); }

  private load(s: Slot): Promise<void> {
    return (s.ready ??= (async () => {
      const html = await s.section.render(this.book.load.bind(this.book)).catch(() => "<html><body></body></html>");
      if (this.stop.signal.aborted) return;
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-same-origin"); // aucun script du livre
      f.setAttribute("scrolling", "no");
      f.title = "Texte du livre";
      f.srcdoc = html;
      await new Promise<void>((ok) => { f.onload = () => ok(); s.host.append(f); });
      const d = f.contentDocument, w = f.contentWindow;
      if (this.stop.signal.aborted || !d || !w) return;
      const base = s.section.cfiBase;
      const shown: Shown = { document: d, window: w, sectionIndex: s.section.index, cfiFromRange: (r) => new EpubCFI(r, base).toString() };
      s.frame = f;
      this.dress(d, this.sheet);
      this.unroll(f, d);
      const o = { passive: true, signal: this.stop.signal };
      d.addEventListener("wheel", () => this.touched(), o);
      d.addEventListener("keydown", (e) => { if (["ArrowUp", "ArrowDown", " ", "PageUp", "PageDown", "Home", "End"].includes(e.key)) e.preventDefault(); if (!e.metaKey && !e.ctrlKey && !e.altKey) this.on.key(e.key); }, { signal: this.stop.signal });
      d.addEventListener("click", (e) => {
        const a = (e.target as Element).closest?.("a[href]");
        if (!a) { for (const c of this.clicks) c(e, shown); return; }
        e.preventDefault();
        const to = new URL(a.getAttribute("href")!, `http://livre/${s.section.href}`);
        if (to.host === "livre") { this.touched(); void this.show(decodeURIComponent(to.pathname.slice(1)) + to.hash); }
      }, { signal: this.stop.signal });
      s.shown = shown;
      this.fit(s);
      s.watch = new ResizeObserver(() => this.fit(s));
      s.watch.observe(d.documentElement);
      s.watch.observe(d.body);
    })());
  }
  /** Un bloc réglé sur la hauteur de la fenêtre grandirait sans fin avec son cadre : il reprend la taille de son contenu. */
  private unroll(f: HTMLIFrameElement, d: Document) {
    const at = (h: number) => { f.style.height = `${h}px`; return d.body.getBoundingClientRect().height; };
    const { pitch } = this.sheet;
    if (at(pitch * 9) !== at(pitch)) {
      const all = [...d.body.querySelectorAll<HTMLElement>("*")].filter((e) => e.offsetHeight), low = all.map((e) => e.offsetHeight);
      at(pitch * 9);
      const tall = all.filter((e, k) => e.offsetHeight - low[k] > 1);
      for (const e of tall) { e.style.setProperty("height", "auto", "important"); e.style.setProperty("min-height", "0", "important"); }
    }
    f.style.height = "";
  }
  /** Donne au chapitre un nombre entier de feuilles, et les dessine sous le texte. */
  private fit(s: Slot) {
    const d = s.shown?.document;
    if (!d?.body) return;
    const { pitch, height, width, gap } = this.sheet;
    const n = Math.max(1, Math.ceil((d.body.getBoundingClientRect().bottom - gap / 2 - 2) / pitch));
    const key = [n, pitch, height, width].join();
    if (s.host.dataset.key === key) return;
    s.host.dataset.key = key;
    s.pages = n;
    s.host.style.height = `${n * pitch}px`;
    s.host.querySelectorAll(".book-sheet").forEach((x) => x.remove());
    s.host.prepend(...Array.from({ length: n }, (_, k) => {
      const e = Object.assign(document.createElement("div"), { className: "book-sheet", textContent: n > 1 ? `${k + 1} / ${n}` : "" });
      Object.assign(e.style, { top: `${k * pitch + gap / 2}px`, height: `${height}px`, width: `${width}px` });
      return e;
    }));
    this.hold();
    this.moved();
  }
  /** Une première ligne de feuille se montre avec toute sa feuille. */
  private snap(y: number) {
    const { pitch, gap, top } = this.sheet, into = ((y % pitch) + pitch) % pitch;
    return Math.max(0, into < gap / 2 + top + 34 ? y - into : y);
  }
  /** Feuille suivante ou précédente à partir de `from` ; sur un écran trop bas, un écran de texte. */
  next(from: number, d: number) {
    const { pitch } = this.sheet, h = this.root.clientHeight;
    if (pitch > h * 1.1) return from + d * h * 0.86;
    return (d > 0 ? Math.floor((from + 12) / pitch) + 1 : Math.ceil((from - 12) / pitch) - 1) * pitch;
  }
  private hold() {
    if (!this.pin) return;
    if (Date.now() > this.pin.until) { this.pin = null; return; }
    this.root.scrollTop = this.slots[this.pin.i].host.offsetTop + this.pin.y();
  }
  /** Prépare les chapitres autour de l'écran, et libère ceux qui sont loin. */
  private fill() {
    const h = this.root.clientHeight, top = this.root.scrollTop;
    if (!h) return;
    const open = this.slots.filter((s) => s.shown).length;
    for (const s of this.slots) {
      const a = s.host.offsetTop, b = a + s.host.offsetHeight;
      if (b > top - h * 3 && a < top + h * 6) void this.load(s);
      else if (s.shown && open > 14 && (b < top - h * 12 || a > top + h * 12)) { s.watch?.disconnect(); s.frame?.remove(); s.frame = s.shown = s.watch = s.ready = undefined; }
    }
  }
  private moved() {
    if (this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.stop.signal.aborted) return;
      this.fill();
      const p = this.place();
      if (p) { this.last = p; this.on.move(p); }
    }, 80);
  }
  /** La première ligne à l'écran. */
  private place(): Place | null {
    const top = this.root.scrollTop, h = this.root.clientHeight;
    const s = this.slots.find((x) => x.host.offsetTop + x.host.offsetHeight > top + 8);
    if (!s?.shown) return null;
    const d = s.shown.document as Document & { caretPositionFromPoint(x: number, y: number): { offsetNode: Node; offset: number } | null };
    let cfi = "";
    for (let y = Math.max(2, top - s.host.offsetTop + 6), n = 0; n < 22 && !cfi; n++, y += 14) {
      const c = d.caretPositionFromPoint(d.documentElement.clientWidth / 2, y);
      if (!c || c.offsetNode.nodeType !== Node.TEXT_NODE || !c.offsetNode.textContent?.trim()) continue;
      const r = d.createRange();
      r.setStart(c.offsetNode, c.offset);
      cfi = s.shown.cfiFromRange(r);
    }
    if (!cfi) { const r = d.createRange(); r.selectNodeContents(d.body.firstElementChild ?? d.body); r.collapse(true); cfi = s.shown.cfiFromRange(r); }
    const last = this.slots.at(-1)!;
    return { cfi, section: s.section.index, end: Boolean(last.shown) && top + h >= this.root.scrollHeight - 30 };
  }
  /** Va à un chapitre, un lien ou un endroit précis (cfi) ; le dernier saut demandé l'emporte. */
  async show(target?: Target) {
    const mine = ++this.turn;
    const spot = typeof target === "string" && target.startsWith("epubcfi(");
    const found = typeof target === "number" ? this.slots[target]?.section : target ? (this.book.spine.get(spot ? target : target.split("#")[0]) as unknown as Section | null) : this.slots[0]?.section;
    const i = this.slots.findIndex((s) => s.section === found);
    if (i < 0) return;
    const s = this.slots[i];
    // les voisins d'abord : ce qui est au-dessus ne bougera plus une fois arrivé
    await Promise.all([this.load(s), i ? this.load(this.slots[i - 1]) : undefined, this.slots[i + 1] ? this.load(this.slots[i + 1]) : undefined]);
    if (mine !== this.turn || this.stop.signal.aborted) return;
    const y = () => {
      const d = s.shown?.document;
      if (!d) return 0;
      try {
        if (spot) return this.snap(topOf(new EpubCFI(target as string).toRange(d) as Range) - 6);
        const id = typeof target === "string" ? target.split("#")[1] : "";
        const el = id && d.getElementById(decodeURIComponent(id));
        return el ? this.snap(el.getBoundingClientRect().top - 10) : 0;
      } catch { return 0; }
    };
    this.pin = { i, y, until: Date.now() + 1500 };
    this.hold();
    this.fill();
    this.moved();
  }
}
function topOf(r: Range): number {
  const q = r.getClientRects()[0];
  if (q) return q.top;
  const n = r.startContainer;
  if (n.nodeType === Node.TEXT_NODE && n.textContent) { const x = r.cloneRange(), k = Math.min(r.startOffset, n.textContent.length - 1); x.setStart(n, k); x.setEnd(n, k + 1); const b = x.getClientRects()[0]; if (b) return b.top; }
  return ((n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement) as Element).getBoundingClientRect().top;
}
