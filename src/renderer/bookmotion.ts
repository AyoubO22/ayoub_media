// Ouvrir et refermer un livre. Deux scènes, chacune fidèle à la lecture qui suit :
//  - « defile » (livres, et mangas en défilement) : la pochette vient au centre comme une première page, puis le livre défile jusqu'à la page lue ;
//  - « livre » (mangas sur deux pages) : la pochette se pose, sa couverture se rabat, et la page d'à côté est imprimée à son dos.
// Une scène tient en deux nombres : `go`, de la pochette à sa place, puis `turn`, de la couverture à la page. Fermer, même en route, les ramène à 0
// depuis là où ils sont. Tant que le fichier n'est pas prêt, la couverture reste fermée. Seuls transform et opacity bougent.
import { flushSync } from "react-dom";
import { facing } from "../shared/spreads.ts";
import { calm, coverOf } from "./motion.ts";
import { stored } from "./readers/chrome.tsx";

interface Box { x: number; y: number; w: number; h: number }
const boxOf = (n: Element): Box => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
const mix = (a: Box, b: Box, t: number): Box => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const el = (name: string) => { const n = document.createElement("div"); n.className = name; return n; };
const size = (n: HTMLElement, w: number, h: number) => { n.style.width = `${w}px`; n.style.height = `${h}px`; };

/** Un ressort sans rebond : il part à `at` avec son élan, et arrive exactement au but. */
interface Move { from: number; speed: number; to: number; at: number; pull: number }
const lasts = (m: Move) => (m.from === m.to && !m.speed ? 0 : 8 / m.pull);
const value = (m: Move, t: number) => {
  const T = lasts(m), x = Math.max(0, t - m.at), d = m.from - m.to, f = (s: number) => (d + (m.speed + m.pull * d) * s) * Math.exp(-m.pull * s);
  return x >= T ? m.to : m.to + f(x) - f(T) * smooth(x / T);
};
const rest = (x: number): Move => ({ from: x, speed: 0, to: x, at: 0, pull: 1 });

const BAR = 56, GAP = 26;
type Scene = "defile" | "livre";
/** Les deux pages de face, et si le livre peut s'ouvrir dessus. */
interface Spread { box: Box; both: boolean; back?: HTMLElement }

class Flight {
  readonly source: HTMLElement;
  readonly scene: Scene;
  private node = el("book-fly"); private book = el("fly-book"); private leaf = el("fly-leaf"); private front = el("fly-front"); private back = el("fly-back"); private shadow = el("fly-shadow");
  private home: Box; private W: number; private H: number; private radius: number;
  /** Où se pose la pochette : une estimation d'abord, puis la vraie place. */
  private was: Box; private spot: Box; private moved = -1;
  private rtl: boolean; private flat = false;
  private go = rest(0); private turn = rest(0);
  private base = 0; private anims: Animation[] = [];
  private page?: { node: HTMLElement; at: Box; box: Box };

  constructor(source: HTMLElement, scene: Scene, spot: Box, rtl: boolean, open: boolean) {
    this.source = source; this.scene = scene; this.rtl = rtl; this.home = boxOf(source); this.was = this.spot = spot; this.W = spot.w; this.H = spot.h;
    this.radius = parseFloat(getComputedStyle(source).borderTopLeftRadius) || 0;
    if (open) { this.go = rest(1); this.turn = rest(1); }
    const art = source.cloneNode(true) as HTMLElement, hue = source.style.getPropertyValue("--h");
    art.removeAttribute("style");
    if (hue) art.style.setProperty("--h", hue);
    art.querySelector("img")?.removeAttribute("loading");
    this.node.setAttribute("aria-hidden", "true");
    this.node.classList.add(scene);
    if (rtl) this.node.classList.add("rtl");
    size(this.book, spot.w, spot.h);
    this.front.append(art);
    this.leaf.append(this.front);
    if (scene === "livre") this.leaf.append(this.back);
    this.book.append(this.shadow, this.leaf);
    this.node.append(this.book);
  }
  private get now() { return this.base + Number(this.anims[0]?.currentTime ?? 0) / 1000; }
  private spotAt(t: number) { return this.moved < 0 ? this.spot : mix(this.was, this.spot, smooth((t - this.moved) / 0.24)); }
  private frame(t: number) {
    const go = value(this.go, t), turn = value(this.turn, t), b = mix(this.home, this.spotAt(t), go), kx = b.w / this.W, ky = b.h / this.H, page = this.page;
    // la page suit à une hauteur d'écran sous la couverture : c'est le même défilement que celui du lecteur
    const far = this.scene === "defile" ? this.spot.y + this.spot.h + GAP - (page?.at.y ?? BAR) : 0;
    const book = `translate(${b.x}px, ${b.y - far * turn}px) scale(${kx}, ${ky})`, round = this.radius + (6 - this.radius) * clamp(go), spine = this.scene === "livre" ? round * (1 - clamp(go)) : round;
    const corners = (k: number) => (this.rtl ? [round, spine, spine, round] : [spine, round, round, spine]).map((r) => `${r / k}px`).join(" ");
    let sheet = "none";
    if (page && this.scene === "defile") sheet = `translateY(${far * (1 - turn)}px)`;
    else if (page) { const x = b.w / page.box.w, y = b.h / page.box.h; sheet = `translate(${b.x - page.at.x - (page.box.x - page.at.x) * x}px, ${b.y - page.at.y - (page.box.y - page.at.y) * y}px) scale(${x}, ${y})`; }
    return { book, sheet, round: `${corners(kx)} / ${corners(ky)}`, shadow: clamp(go * 5) * (1 - clamp(turn * 4)), shown: this.scene === "livre" ? clamp((turn - 0.04) * 20) : clamp(turn * 8), angle: this.flat ? 0 : (this.rtl ? 180 : -180) * turn, front: this.flat ? 1 - turn : 1 };
  }
  private play(): Promise<void> {
    const t0 = this.now, end = Math.max(this.go.at + lasts(this.go), this.turn.at + lasts(this.turn), this.moved + 0.24, t0 + 0.05), n = Math.ceil((end - t0) * 90), old = this.anims;
    const shots = Array.from({ length: n + 1 }, (_, i) => this.frame(t0 + ((end - t0) * i) / n)), time = { duration: (end - t0) * 1000, fill: "both" } as const;
    const run = (node: HTMLElement, f: (s: (typeof shots)[number]) => Keyframe) => node.animate(shots.map(f), time);
    this.anims = [run(this.book, (s) => ({ transform: s.book })), run(this.shadow, (s) => ({ opacity: s.shadow })), run(this.front, (s) => ({ borderRadius: s.round, opacity: s.front }))];
    if (this.scene === "livre") this.anims.push(run(this.leaf, (s) => ({ transform: `perspective(${this.H * 6}px) rotateY(${s.angle}deg)` })));
    if (this.page) this.anims.push(run(this.page.node, (s) => ({ transform: s.sheet, opacity: s.shown })));
    this.base = t0;
    for (const a of old) a.cancel();
    const mine = this.anims;
    return new Promise((done) => mine[0].finished.then(() => { if (this.anims === mine) done(); }, () => {}));
  }
  private steer(m: Move, to: number, pull: number, delay = 0): Move {
    const t = this.now, speed = (value(m, t + 0.004) - value(m, t - 0.004)) / 0.008;
    return { from: value(m, t), speed, to, pull, at: Math.abs(speed) < 0.05 ? t + delay : t };
  }
  /** La pochette quitte sa place. */
  leave() {
    document.body.append(this.node);
    this.source.style.visibility = "hidden";
    this.go = this.steer(this.go, 1, 15);
    void this.play();
  }
  /** La page est prête : la couverture s'écarte, sans attendre d'être tout à fait posée. */
  open(node: HTMLElement, spread?: Spread) {
    const t = this.now;
    this.hold(node, spread);
    void this.print(spread);
    if (spread) { this.was = this.spotAt(t); this.spot = this.half(spread); this.moved = t; }
    this.node.querySelector(".fly-wait")?.remove();
    const early = this.scene === "livre" ? 0.1 : 0.24;
    this.turn = { from: 0, speed: 0, to: 1, at: Math.max(t, early), pull: 11 };
    return this.play();
  }
  /** Le livre se referme et rentre à sa place. */
  shut(node: HTMLElement, spread?: Spread) {
    if (!this.page && !this.anims.length) { this.hold(node, spread); document.body.append(this.node); this.source.style.visibility = "hidden"; }
    this.node.querySelector(".fly-wait")?.remove();
    this.turn = this.steer(this.turn, 0, 15);
    this.go = this.steer(this.go, 0, 15, this.scene === "livre" ? 0.05 : 0.16);
    return this.play();
  }
  /** Prend la vraie page : elle voyage avec le livre, sans copie. */
  private hold(node: HTMLElement, spread?: Spread) {
    const at = boxOf(node), box = spread ? this.half(spread) : at;
    this.page = { node, at, box };
    if (!spread) return;
    this.flat = !spread.both;
    // seule la moitié sous la couverture se voit : l'autre est à son dos
    node.style.transformOrigin = "0 0";
    node.style.clipPath = `inset(${box.y - at.y}px ${at.x + at.w - box.x - box.w}px ${at.y + at.h - box.y - box.h}px ${box.x - at.x}px round ${this.rtl ? "6px 0 0 6px" : "0 6px 6px 0"})`;
  }
  /** Imprime la page d'à côté au dos de la couverture. Prêt quand l'image est décodée : elle ne clignotera pas. */
  print(spread?: Spread): Promise<unknown> {
    if (!spread?.back) return Promise.resolve();
    const box = this.half(spread), page = spread.back.cloneNode(true) as HTMLElement;
    page.style.cssText = `position: absolute; left: 0; top: 0; width: ${box.w}px; height: ${box.h}px; box-shadow: none; transform-origin: 0 0; transform: scale(${this.W / box.w}, ${this.H / box.h});`;
    const real = getComputedStyle(spread.back);
    page.style.backgroundColor = real.backgroundColor;
    page.style.setProperty("--warm", real.getPropertyValue("--warm"));
    this.back.replaceChildren(page);
    return Promise.race([Promise.all([...page.querySelectorAll("img")].map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 90))]);
  }
  private half({ box, both }: Spread): Box { return both ? { ...box, x: this.rtl ? box.x : box.x + box.w / 2, w: box.w / 2 } : box; }
  wait() { this.node.append(el("fly-wait")); }
  free() {
    const n = this.page?.node;
    n?.style.removeProperty("transform-origin"); n?.style.removeProperty("clip-path");
    for (const a of this.anims) a.cancel();
    this.source.style.removeProperty("visibility");
    this.node.remove();
  }
}

const readerNode = () => document.querySelector<HTMLElement>(".reader");
const contentOf = (r: HTMLElement) => r.querySelector<HTMLElement>(".epub-box, .pdf-wrap, .mg-stage, .pages");
let flight: { fly: Flight; reader: HTMLElement; ready: boolean; still(): void; end(): void } | null = null;
let closing: (() => void) | null = null;

/** La pochette d'où part le livre : celle de la fiche ouverte, sinon celle de la page. */
function sourceOf(id: string): HTMLElement | undefined {
  const sheet = document.querySelector<HTMLElement>(`.panel[data-item="${CSS.escape(id)}"] .hero-art .cover`);
  return [sheet, coverOf(id)?.querySelector<HTMLElement>(".cover")].find((n) => { if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; }) ?? undefined;
}
const rtlOf = (r: HTMLElement) => r.querySelector<HTMLElement>(".rd.manga")?.dataset.rtl === "true";
/** Le livre ouvert à l'écran ; une page seule au milieu n'a pas de voisine à imprimer. */
function spreadOf(reader: HTMLElement, rtl: boolean): Spread | undefined {
  const book = reader.querySelector(".mg-book"), [l, r] = [".l", ".r"].map((s) => book?.querySelector<HTMLElement>(`.mg-side${s}:not(.none)`));
  if (!book || !(l || r)) return;
  return l && r ? { box: boxOf(book), both: true, back: rtl ? r : l } : { box: boxOf((l ?? r)!), both: false };
}
/** Au centre, entière, sous la barre du lecteur. */
function centre(reader: HTMLElement, home: Box): Box {
  const r = boxOf(reader), room = r.h - BAR - GAP, h = Math.min(room, 900), w = h * (home.w / home.h);
  return { x: r.x + (r.w - w) / 2, y: r.y + BAR + (room - h) / 2, w, h };
}
/** La moitié de livre où la pochette se posera, avant d'avoir lu le fichier. */
function halfOf(reader: HTMLElement, rtl: boolean): Box {
  const r = boxOf(reader), h = r.h - BAR - 28, w = Math.min(h * 0.69, r.w / 2 - 14);
  return { x: r.x + r.w / 2 - (rtl ? w : 0), y: r.y + BAR + 14, w, h };
}

export function openBook(id: string, type: string, rtl: boolean, show: () => void) {
  closing?.();
  flight?.end();
  const source = !readerNode() && !calm() && !document.hidden ? sourceOf(id) : undefined;
  if (!source) { show(); return; }
  flushSync(show);
  const reader = readerNode();
  if (!reader) return;
  const r = boxOf(reader), scene: Scene = type === "manga" && stored("bd-vue", "double") === "double" && facing(r.w, r.h - BAR) ? "livre" : "defile";
  reader.classList.add("arriving");
  const fly = new Flight(source, scene, scene === "livre" ? halfOf(reader, rtl) : centre(reader, boxOf(source)), rtl, false);
  const still = () => { clearTimeout(slow); clearTimeout(late); };
  const end = () => { if (flight !== mine) return; flight = null; still(); reader.classList.remove("arriving", "opening"); fly.free(); };
  const slow = window.setTimeout(() => { if (!mine.ready) fly.wait(); }, 900);
  // un fichier très lent ou illisible : le lecteur reprend la main avec son attente
  const late = window.setTimeout(() => { if (!mine.ready) end(); }, 5000);
  const mine: NonNullable<typeof flight> = { fly, reader, ready: false, still, end };
  flight = mine;
  fly.leave();
}

/** Appelé par les lecteurs quand la page à lire est affichée. */
export function bookReady() {
  const f = flight, since = performance.now();
  if (!f || f.ready) return;
  f.ready = true;
  const look = () => {
    if (flight !== f || closing) return;
    if (!f.reader.isConnected) { f.end(); return; }
    const node = contentOf(f.reader), livre = f.fly.scene === "livre";
    // les deux pages d'un manga arrivent rarement ensemble
    if (livre && performance.now() - since < 500 && [...f.reader.querySelectorAll(".mg-side:not(.none, .garde)")].some((s) => !s.querySelector("img")?.naturalWidth)) { requestAnimationFrame(look); return; }
    const spread = livre ? spreadOf(f.reader, rtlOf(f.reader)) : undefined;
    if (!node || (livre && !spread)) { f.end(); return; }
    f.reader.classList.replace("arriving", "opening");
    void f.fly.open(node, spread).then(() => { if (!closing) f.end(); });
  };
  requestAnimationFrame(look);
}

export function closeBook(id: string, hide: () => void) {
  if (closing) return;
  const reader = readerNode(), f = flight;
  if (!reader || calm() || document.hidden) { f?.end(); hide(); return; }
  let gone = false;
  const leave = () => { if (gone) return; gone = true; closing = null; flight = null; flushSync(hide); };
  const node = contentOf(reader), zoomed = reader.querySelector(".mg-lens.zoomed"), source = f?.fly.source ?? (zoomed ? undefined : sourceOf(id));
  if (!source || !node) {
    closing = leave;
    reader.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "both" }).finished.then(leave, leave);
    return;
  }
  const rtl = rtlOf(reader), spread = f ? undefined : spreadOf(reader, rtl), scene: Scene = spread?.both ? "livre" : "defile";
  const spot = spread?.both ? { ...spread.box, x: rtl ? spread.box.x : spread.box.x + spread.box.w / 2, w: spread.box.w / 2 } : centre(reader, boxOf(source));
  const book = f?.fly ?? new Flight(source, scene, spot, rtl, true);
  closing = () => { leave(); book.free(); };
  reader.dataset.scene = book.scene;
  f?.still();
  const face = book.scene === "livre" ? spread : undefined;
  void book.print(face).then(() => { if (gone) return; reader.classList.add("leaving"); return book.shut(node, face); }).then(() => { if (gone) return; leave(); book.free(); });
}
