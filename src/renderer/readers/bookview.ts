// Un EPUB d'un seul tenant : chaque chapitre a sa place dans la page et se remplit quand on en approche.
import { EpubCFI, type Book } from "epubjs";

export interface Shown { document: Document; window: Window; sectionIndex: number; cfiFromRange(r: Range): string }
export type Target = string | number;
export interface Place { cfi: string; section: number; end: boolean }
interface Section { index: number; href: string; cfiBase: string; render(load: unknown): Promise<string> }
interface Slot { section: Section; host: HTMLElement; frame?: HTMLIFrameElement; shown?: Shown; ready?: Promise<void>; watch?: ResizeObserver; grown: number }

export class BookView {
  readonly root: HTMLElement;
  private slots: Slot[];
  private book: Book;
  private dress: (d: Document) => void;
  private on: { move(p: Place): void; key(k: string): void; touch(): void };
  private clicks: ((e: MouseEvent, c: Shown) => void)[] = [];
  private pin: { i: number; y: () => number; until: number } | null = null;
  private turn = 0;
  private timer = 0;
  private frame = 0;
  private stop = new AbortController();
  private size: ResizeObserver;

  constructor(book: Book, box: HTMLElement, dress: (d: Document) => void, on: BookView["on"]) {
    this.book = book; this.dress = dress; this.on = on;
    this.root = Object.assign(document.createElement("div"), { className: "book-scroll" });
    this.slots = (book.spine as unknown as { spineItems: Section[] }).spineItems.map((section) => {
      const host = Object.assign(document.createElement("div"), { className: "book-part" });
      this.root.append(host);
      return { section, host, grown: 0 };
    });
    box.append(this.root);
    const o = { passive: true, signal: this.stop.signal };
    this.root.addEventListener("scroll", () => { this.moved(); if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; if (!this.stop.signal.aborted) this.fill(); }); }, o);
    for (const e of ["wheel", "pointerdown"]) this.root.addEventListener(e, () => this.touched(), o);
    let wide = 0;
    this.size = new ResizeObserver(() => {
      // une autre largeur refait toutes les lignes : on revient à celle qu'on lisait
      const w = this.root.clientWidth;
      if (wide && w && w !== wide && this.last && !this.pin) void this.show(this.last.cfi);
      wide = w;
      this.fill();
    });
    this.size.observe(this.root);
  }
  private last: Place | null = null;
  getContents(): Shown[] { return this.slots.flatMap((s) => (s.shown ? [s.shown] : [])); }
  onClick(f: (e: MouseEvent, c: Shown) => void) { this.clicks.push(f); }
  close() { this.stop.abort(); this.size.disconnect(); clearTimeout(this.timer); for (const s of this.slots) s.watch?.disconnect(); this.root.remove(); }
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
      this.dress(d);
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
  private fit(s: Slot) {
    const d = s.shown?.document;
    if (!d?.body) return;
    const h = Math.ceil(Math.max(d.body.getBoundingClientRect().height, 1)), old = s.host.offsetHeight;
    if (Math.abs(h - old) < 1 && s.host.style.height) return;
    // une image réglée sur la hauteur de la fenêtre grandirait sans fin avec son cadre
    if (s.host.style.height && h > old && ++s.grown > 40) return;
    s.host.style.height = `${h}px`;
    this.hold();
    this.moved();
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
      else if (s.shown && open > 14 && (b < top - h * 12 || a > top + h * 12)) { s.watch?.disconnect(); s.frame?.remove(); s.frame = s.shown = s.watch = s.ready = undefined; s.grown = 0; }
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
    for (let y = Math.max(2, top - s.host.offsetTop + 6), n = 0; n < 12 && !cfi; n++, y += 14) {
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
        if (spot) return Math.max(0, topOf(new EpubCFI(target as string).toRange(d) as Range) - 6);
        const id = typeof target === "string" ? target.split("#")[1] : "";
        const el = id && d.getElementById(decodeURIComponent(id));
        return el ? Math.max(0, el.getBoundingClientRect().top - 10) : 0;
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
