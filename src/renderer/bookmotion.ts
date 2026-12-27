// Ouvrir un livre ou un manga, en un seul geste : la pochette grandit vers la place exacte de la page et, pendant ce temps,
// sa couverture pivote sur la reliure. La vraie page est déjà dessous et grandit avec elle. Fermer fait le chemin inverse.
// L'idée de tout mener ensemble vient du livre d'Airbnb. Tout passe par transform et opacity : ça reste fluide pendant le chargement.
import { flushSync } from "react-dom";
import { calm, coverOf } from "./motion.ts";
import { paperOf, stored } from "./readers/chrome.tsx";

interface Box { x: number; y: number; w: number; h: number }
/** Le même rectangle, vu par son centre : la taille peut rebondir sans que la page parte de travers. */
interface Pose { cx: number; cy: number; w: number; h: number }
const DIMS = ["cx", "cy", "w", "h"] as const;
const boxOf = (n: Element): Box => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
const poseOf = (b: Box): Pose => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h });
const boxAt = (p: Pose): Box => ({ x: p.cx - p.w / 2, y: p.cy - p.h / 2, w: p.w, h: p.h });
const FLIGHT = 0.95, FRAMES = 60, MS = { duration: FLIGHT * 1000, fill: "both" } as const;

/** Un ressort qu'on peut rediriger en plein vol sans perdre sa vitesse. La taille rebondit un peu, la position presque pas. */
class Spring {
  from: Pose; to: Pose; speed: Pose = { cx: 0, cy: 0, w: 0, h: 0 };
  private bounce: number;
  constructor(from: Pose, to: Pose, bounce: number) { this.from = from; this.to = to; this.bounce = bounce; }
  at(t: number) {
    const now = { ...this.to }, speed = { ...this.speed };
    for (const k of DIMS) {
      const size = k === "w" || k === "h", omega = size ? 11.5 : 13, damp = size ? this.bounce : 0.92;
      const decay = damp * omega, swing = omega * Math.sqrt(1 - damp * damp), d = this.from[k] - this.to[k], b = (this.speed[k] + decay * d) / swing;
      const e = Math.exp(-decay * t), cos = Math.cos(swing * t), sin = Math.sin(swing * t);
      now[k] = this.to[k] + (d * cos + b * sin) * e;
      speed[k] = (this.speed[k] * cos - (d * swing + decay * b) * sin) * e;
    }
    return { now, speed };
  }
  aim(t: number, to: Pose) { const { now, speed } = this.at(t); this.from = now; this.speed = speed; this.to = to; }
  boxes() { return Array.from({ length: FRAMES + 1 }, (_, i) => boxAt(i === FRAMES ? this.to : this.at((i / FRAMES) * FLIGHT).now)); }
}

/** Angle d'une couverture grande ouverte : elle a dépassé la tranche et s'efface. */
const WIDE = 128;
/** Le livre en vol : un cadre à la place de la page, et une couverture articulée sur la reliure, avec sa garde au dos. */
class Flyer {
  frame = document.createElement("div");
  /** Une feuille blanche tient la place de la page tant que le fichier se charge. */
  sheet = document.createElement("i");
  hinge = document.createElement("div");
  source: HTMLElement;
  spring: Spring;
  private leaf = document.createElement("div");
  private back = document.createElement("i");
  private light = document.createElement("i");
  private shade = document.createElement("i");
  private art: HTMLElement;
  private right: boolean;
  private small: number; private W: number; private H: number; private ratio: number;
  private anims: Animation[] = [];
  private turn?: { a: Animation; from: number; to: number };

  constructor(source: HTMLElement, from: Box, to: Box, bounce: number, right: boolean, paper: string, angle = 0) {
    const s = boxOf(source);
    this.source = source;
    this.right = right;
    this.ratio = s.w / s.h;
    this.small = s.h;
    // dessinée à sa plus grande taille : nette une fois arrivée
    this.H = Math.max(from.h, to.h); this.W = this.H * this.ratio;
    this.spring = new Spring(poseOf(from), poseOf(from), bounce);
    this.art = source.cloneNode(true) as HTMLElement;
    this.art.removeAttribute("style");
    const hue = source.style.getPropertyValue("--h");
    if (hue) this.art.style.setProperty("--h", hue);
    this.art.querySelector("img")?.removeAttribute("loading");
    for (const n of [this.frame, this.art]) { n.style.width = `${this.W}px`; n.style.height = `${this.H}px`; }
    const front = document.createElement("div");
    front.className = "fly-front";
    front.append(this.art, this.light);
    this.back.className = "fly-back";
    this.shade.className = "fly-shade";
    this.leaf.className = "fly-leaf";
    this.leaf.append(front, this.back);
    this.frame.className = right ? "book-fly right" : "book-fly";
    this.frame.setAttribute("aria-hidden", "true");
    this.sheet.className = "fly-blank";
    this.sheet.style.background = paper;
    this.back.style.background = `color-mix(in srgb, ${paper} 90%, #8a7a66)`;
    this.hinge.className = "fly-hinge";
    this.hinge.append(this.leaf);
    this.frame.append(this.sheet, this.shade, this.hinge);
    this.leaf.style.transform = this.pose(angle);
    document.body.append(this.frame);
    source.style.visibility = "hidden";
    this.fly(to);
  }
  private pose(angle: number) { return `perspective(${this.H * 2.9}px) rotateY(${this.right ? angle : -angle}deg)`; }
  get angle() { return this.turn ? this.turn.from + (this.turn.to - this.turn.from) * (this.turn.a.effect?.getComputedTiming().progress ?? 1) : 0; }
  /** Ouvre ou referme la couverture ; l'ombre qu'elle jette sur la page suit. */
  swing(from: number, to: number, duration: number) {
    const time = { duration, easing: to > from ? "cubic-bezier(.4, .1, .25, 1)" : "cubic-bezier(.4, 0, .3, 1)", fill: "both" } as const, part = (a: number) => Math.min(1, a / WIDE);
    const a = this.leaf.animate([{ transform: this.pose(from) }, { transform: this.pose(to) }], time);
    this.turn = { a, from, to };
    this.shade.animate([{ opacity: 1 - part(from) }, { opacity: 1 - part(to) }], time);
    this.light.animate([{ opacity: part(from) }, { opacity: part(to) }], time);
    return a.finished.then(() => {}, () => {});
  }
  private get time() { return Math.min(FLIGHT, Number(this.anims[0]?.currentTime ?? 0) / 1000); }
  get box() { return boxAt(this.spring.at(this.time).now); }
  fly(to: Box) {
    this.spring.aim(this.time, poseOf(to));
    const old = this.anims, { W, H, ratio } = this, boxes = this.spring.boxes();
    const small = this.small, corner = (b: Box) => 5 + 5 * Math.max(0, Math.min(1, 1 - (b.h - small) / Math.max(1, H - small)));
    this.anims = [
      this.frame.animate(boxes.map((b) => ({ transform: `translate(${b.x}px, ${b.y}px) scale(${b.w / W}, ${b.h / H})` })), MS),
      this.art.animate(boxes.map((b) => {
        const u = Math.max(b.w / W, b.h / H), sx = b.w / W, sy = b.h / H;
        return { transform: `translate(${(b.w - u * H * ratio) / 2 / sx}px, ${(b.h - u * H) / 2 / sy}px) scale(${u / sx}, ${u / sy})` };
      }), MS),
      this.frame.animate(boxes.map((b) => ({ borderRadius: `${(corner(b) * W) / b.w}px / ${(corner(b) * H) / b.h}px` })), MS),
    ];
    for (const a of old) a.cancel();
    return this.anims[0].finished.then(() => {}, () => {});
  }
  remove() { this.frame.remove(); this.source.style.removeProperty("visibility"); }
}

const fade = (n: Element, from: number, to: number, duration: number) => n.animate([{ opacity: from }, { opacity: to }], { duration, easing: "ease-in-out", fill: "both" }).finished.then(() => {}, () => {});
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
const readerNode = () => document.querySelector<HTMLElement>(".reader");
const CONTENT = ".epub-box, .pdf-wrap, .mg-stage, .pages";

/** La vraie page suit exactement le cadre : c'est elle qui se pose, pas une image. */
let carried: Animation | undefined;
function carry(reader: HTMLElement, page: Box, spring: Spring, alone = false) {
  carried?.cancel();
  const node = reader.querySelector<HTMLElement>(CONTENT);
  if (!node) return;
  const o = boxOf(node);
  // à la fermeture, seule la page repart : ses voisines restent là
  if (alone) node.style.clipPath = `inset(${Math.max(0, page.y - o.y)}px ${Math.max(0, o.x + o.w - page.x - page.w)}px ${Math.max(0, o.y + o.h - page.y - page.h)}px ${Math.max(0, page.x - o.x)}px)`;
  node.style.transformOrigin = "0 0";
  const a = (carried = node.animate(spring.boxes().map((b) => {
    const sx = b.w / page.w, sy = b.h / page.h;
    return { transform: `translate(${b.x - o.x - (page.x - o.x) * sx}px, ${b.y - o.y - (page.y - o.y) * sy}px) scale(${sx}, ${sy})` };
  }), MS));
  const done = () => { a.cancel(); if (carried === a) carried = undefined; };
  a.finished.then(done, () => {});
}

/** L'app recule quand un livre passe devant, et revient quand il se referme. */
let depth: Animation | undefined;
function recede(back: boolean, from?: number) {
  const app = document.querySelector<HTMLElement>(".app");
  if (!app) return;
  const now = from ?? new DOMMatrix(getComputedStyle(app).transform).a;
  depth?.cancel();
  depth = app.animate([{ transform: `scale(${now})` }, { transform: `scale(${back ? 0.94 : 1})` }], { duration: back ? 420 : 480, easing: "cubic-bezier(.2, .8, .2, 1)", fill: back ? "forwards" : "none" });
}

let flight: { flyer: Flyer; reader: HTMLElement; ready: boolean; opened: Promise<void>; end(): void } | null = null;
let closing: (() => void) | null = null;

/** La pochette d'où part le livre : celle de la fiche ouverte, sinon celle de la page. */
function sourceOf(id: string): HTMLElement | undefined {
  const sheet = document.querySelector<HTMLElement>(`.panel[data-item="${CSS.escape(id)}"] .hero-art .cover`);
  return [sheet, coverOf(id)?.querySelector<HTMLElement>(".cover")].find((n) => { if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; }) ?? undefined;
}
/** La page qu'on voit le plus dans le lecteur, et la couleur de son papier (les mangas sont des images). */
function pageOf(reader: HTMLElement): { box: Box; paper?: string } | undefined {
  let best: { box: Box; paper?: string } | undefined, most = 0;
  for (const n of reader.querySelectorAll(".book-sheet, .pdfViewer .page, .mg-band, .mg-side:not(.none)")) {
    const b = boxOf(n), seen = Math.max(0, Math.min(innerWidth, b.x + b.w) - Math.max(0, b.x)) * Math.max(0, Math.min(innerHeight, b.y + b.h) - Math.max(0, b.y));
    if (seen > most + 1) { most = seen; best = { box: b, paper: n.matches(".book-sheet, .page") ? getComputedStyle(n).backgroundColor : undefined }; }
  }
  return best;
}
/** Où sera la page, avant que le fichier soit lu : la pochette vise juste du premier coup. La dernière page vue sert de repère. */
const seen = new Map<string, Box>();
const keyOf = (type: string) => `${type} ${innerWidth} ${innerHeight}`;
function guess(type: string, ratio: number): Box {
  const known = seen.get(keyOf(type));
  if (known) return known;
  if (type === "epub") {
    const w = Math.min(({ etroite: 520, moyenne: 660, large: 860 }[stored("livre-colonne", "moyenne")] ?? 660) + 128, innerWidth - 72), h = Math.max(440, Math.min(innerHeight - 82, w * 1.45));
    return { x: (innerWidth - w) / 2, y: 69, w, h };
  }
  if (type === "manga" && stored("bd-lecture", "bande") === "bande") {
    const w = Math.min(innerWidth, { etroite: 560, moyenne: 780, large: 1100 }[stored("bd-colonne", "moyenne")] ?? 780);
    return { x: (innerWidth - w) / 2, y: 56, w, h: w / ratio };
  }
  const h = innerHeight - 82, w = h * ratio;
  return { x: (innerWidth - w) / 2, y: 56, w, h };
}

export function openBook(id: string, type: string, rtl: boolean, show: () => void) {
  closing?.();
  const source = !readerNode() && !calm() && !document.hidden ? sourceOf(id) : undefined;
  if (!source) { show(); return; }
  const start = boxOf(source), to = guess(type, start.w / start.h);
  flushSync(show);
  const reader = readerNode();
  if (!reader) return;
  reader.classList.add("arriving");
  reader.dataset.page = type;
  reader.dataset.hinge = rtl ? "right" : "left";
  const flyer = new Flyer(source, start, to, 0.8, rtl, paperOf(type === "manga"));
  recede(true);
  let over = false;
  const end = () => { if (over) return; over = true; clearTimeout(late); reader.classList.remove("arriving", "opening"); flyer.remove(); depth?.cancel(); if (flight?.flyer === flyer) flight = null; };
  // un fichier très lent ou illisible : le lecteur reprend la main avec son attente
  const late = window.setTimeout(end, 5000);
  const mine = (flight = { flyer, reader, ready: false, opened: Promise.resolve(), end });
  // le livre décolle, puis s'ouvre en chemin, que la page soit chargée ou non
  mine.opened = (async () => {
    await wait(130);
    if (over) return;
    void flyer.swing(0, WIDE, 760);
    await wait(540);
    if (!over) await fade(flyer.hinge, 1, 0, 200);
  })();
}

/** Appelé par les lecteurs quand la page à lire est affichée : elle prend la place de la feuille blanche. */
export function bookReady() {
  const f = flight;
  if (!f || f.ready) return;
  void (async () => {
    await new Promise(requestAnimationFrame);
    const page = flight === f && !f.ready && f.reader.isConnected ? pageOf(f.reader) : undefined;
    if (!page) return;
    f.ready = true;
    seen.set(keyOf(f.reader.dataset.page ?? ""), page.box);
    void f.flyer.fly(page.box);
    carry(f.reader, page.box, f.flyer.spring);
    f.reader.classList.add("opening");
    f.reader.classList.remove("arriving");
    await fade(f.flyer.sheet, 1, 0, 180);
    await f.opened;
    if (flight === f) f.end();
  })();
}

export function closeBook(id: string, hide: () => void) {
  if (closing) return;
  const reader = readerNode();
  if (!reader || calm() || document.hidden) { flight?.end(); hide(); return; }
  const f = flight, midway = f?.flyer.box, angle = f?.flyer.angle ?? WIDE, shown = f ? f.ready : true, now = midway ?? pageOf(reader)?.box;
  const dim = f && angle < 5 ? 1 : f ? Number(getComputedStyle(f.flyer.hinge).opacity) : 0;
  const receded = f ? new DOMMatrix(getComputedStyle(document.querySelector(".app")!).transform).a : 0.94;
  carried?.cancel();
  const page = shown ? pageOf(reader) : undefined;
  if (page && !f) seen.set(keyOf(reader.dataset.page ?? ""), page.box);
  f?.end();
  if (!shown) reader.classList.add("arriving"); // fermé avant de s'ouvrir : la page n'a pas à apparaître
  depth?.cancel(); // la place de la pochette se mesure app à sa taille normale
  const source = sourceOf(id), home = source && boxOf(source);
  recede(false, receded);
  if (!source || !home || !now) { closing = () => { closing = null; hide(); }; void fade(reader, 1, 0, 200).then(() => closing?.()); return; }
  // l'arrivée est petite : un rebond aussi fort qu'à l'ouverture écraserait la pochette
  const flyer = new Flyer(source, now, home, 0.92, reader.dataset.hinge === "right", paperOf(reader.dataset.page === "manga"), angle);
  reader.classList.add("leaving");
  const shut = angle > 5 ? 420 : 200;
  if (page) {
    // une page plus haute que la fenêtre : du papier à la place de ce qui dépassait
    const view = boxOf(reader.querySelector(CONTENT)!), cut = (y: number) => `${Math.max(0, Math.min(100, ((y - page.box.y) / page.box.h) * 100))}%`, paper = flyer.sheet.style.background;
    flyer.sheet.style.background = `linear-gradient(${paper} ${cut(view.y)}, transparent ${cut(view.y)} ${cut(view.y + view.h)}, ${paper} ${cut(view.y + view.h)})`;
    carry(reader, page.box, flyer.spring, true);
  }
  void flyer.swing(angle, 0, shut);
  void fade(flyer.hinge, dim, 1, 90);
  let gone = false;
  const finish = () => { if (gone) return; gone = true; closing = null; hide(); };
  closing = () => { finish(); flyer.remove(); };
  // la page reste sous la couverture jusqu'à ce qu'elle soit refermée
  if (page) void wait(shut - 90).then(() => { reader.style.opacity = "0"; });
  void wait(shut).then(finish);
  void wait(FLIGHT * 1000).then(async () => { finish(); flyer.source.style.removeProperty("visibility"); await fade(flyer.frame, 1, 0, 90); flyer.remove(); });
}
