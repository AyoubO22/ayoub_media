// Fabrique la page et déplace le choix avec les flèches de la télécommande.
// La télé de 2018 lit le web de 2017 : la fabrication convertit ou refuse ce qu'elle ne comprend pas.
import { ICONS } from "./icons.ts";

type Kid = Node | string | number | null | undefined | false | Kid[];
export function h(tag: string, props: { [k: string]: unknown } | null, ...kids: Kid[]): HTMLElement {
  const e = document.createElement(tag);
  for (const k in props) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === "function") (e as unknown as { [k: string]: unknown })[k] = v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  add(e, kids);
  return e;
}
function add(e: HTMLElement, kids: Kid[]) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(e, k);
    else e.appendChild(typeof k === "object" ? k : document.createTextNode(String(k)));
  }
}
export function icon(name: keyof typeof ICONS, size: number, full?: boolean): HTMLElement {
  const s = h("span", { class: "ico", style: `width:${size}px;height:${size}px` });
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${full ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return s;
}
export const empty = (e: Node) => { while (e.firstChild) e.removeChild(e.firstChild); };

// ---------- défilement ----------
/** Une zone qui défile : `.view` la fenêtre, `.roll` le contenu qui glisse. La position voulue est gardée ici, pas lue pendant l'animation. */
interface Roll extends HTMLElement { sx?: number; sy?: number }
export function roll(kind: "x" | "y", props: { [k: string]: unknown } | null, ...kids: Kid[]): HTMLElement {
  const p = props || {};
  return h("div", Object.assign({}, p, { class: `view ${kind} ${p.class || ""}` }), h("div", { class: "roll" }, kids));
}
/** Où est un élément sur l'écran, une fois les défilements finis. */
export function where(e: HTMLElement) {
  let x = 0, y = 0;
  for (let n: Roll | null = e; n; n = n.offsetParent as Roll | null) { x += n.offsetLeft - (n.sx || 0); y += n.offsetTop - (n.sy || 0); }
  return { x, y, w: e.offsetWidth, h: e.offsetHeight };
}
export function slide(r: Roll, x: number, y: number) {
  const v = r.parentElement!;
  r.sx = Math.max(0, Math.min(x, r.scrollWidth - v.clientWidth));
  r.sy = Math.max(0, Math.min(y, r.offsetHeight - v.clientHeight));
  r.style.transform = `translate3d(${-r.sx}px,${-r.sy}px,0)`;
  shown();
}
/** Amène un élément dans la partie visible, avec de l'air autour. */
export function reveal(e: HTMLElement) {
  for (let n: Roll | null = e.parentElement; n; n = n.parentElement) {
    if (!n.classList.contains("roll")) continue;
    const v = n.parentElement!, a = where(e), b = where(v), side = v.classList.contains("x"), pad = side ? 60 : 130;
    let x = n.sx || 0, y = n.sy || 0;
    if (side) {
      if (a.x < b.x + pad) x += a.x - b.x - pad; else if (a.x + a.w > b.x + b.w - pad) x += a.x + a.w - (b.x + b.w - pad);
    } else if (a.y < b.y + pad) y += a.y - b.y - pad; else if (a.y + a.h > b.y + b.h - 60) y += a.y + a.h - (b.y + b.h - 60);
    if (x !== (n.sx || 0) || y !== (n.sy || 0)) slide(n, x, y);
  }
}
/** Les pochettes proches de l'écran se chargent, pas les autres : une télé a peu de mémoire. */
let soon = 0;
export function shown() {
  if (soon) return;
  soon = window.setTimeout(() => {
    soon = 0;
    const l = document.querySelectorAll("img[data-src]");
    for (let i = 0; i < l.length; i++) {
      const e = l[i] as HTMLImageElement, a = where(e);
      if (a.y > -900 && a.y < 1980 && a.x > -900 && a.x < 2820) { e.src = e.getAttribute("data-src")!; e.removeAttribute("data-src"); }
    }
  }, 60);
}

// ---------- choix ----------
export type Way = "left" | "right" | "up" | "down";
/** Le calque du dessus : lui seul reçoit les flèches. */
export const layer = (): HTMLElement => { const l = document.querySelectorAll("[data-layer]"); return (l[l.length - 1] as HTMLElement) || document.body; };
const list = (box: Element) => { const l = box.querySelectorAll("[data-f]"), out: HTMLElement[] = []; for (let i = 0; i < l.length; i++) { const e = l[i] as HTMLElement; if (e.offsetWidth && !e.hasAttribute("disabled")) out.push(e); } return out; };
/** L'anneau suit une classe, pas « :focus » : certaines télés l'oublient quand un message Samsung passe devant. */
export function mark(e: HTMLElement) {
  const l = document.querySelectorAll(".sel");
  for (let i = 0; i < l.length; i++) if (l[i] !== e) l[i].classList.remove("sel");
  e.classList.add("sel");
}
document.addEventListener("focusin", (e) => { const t = e.target as HTMLElement; if (t.hasAttribute && t.hasAttribute("data-f")) mark(t); });
export function focus(e: HTMLElement | null | undefined): boolean {
  if (!e) return false;
  e.focus();
  mark(e);
  reveal(e);
  return true;
}
/** Le premier élément à choisir dans une zone : celui qu'elle désigne, sinon le premier. */
export const entry = (box: Element): HTMLElement | null => (box.querySelector("[data-first]") as HTMLElement | null) || list(box)[0] || null;

export function move(way: Way): boolean {
  const all = list(layer()), from = document.activeElement as HTMLElement;
  if (all.indexOf(from) < 0) return focus(entry(layer()));
  const a = where(from), flat = way === "left" || way === "right";
  let best: HTMLElement | null = null, low = Infinity;
  for (const e of all) {
    if (e === from) continue;
    const b = where(e);
    const gap = way === "right" ? b.x - (a.x + a.w) : way === "left" ? a.x - (b.x + b.w) : way === "down" ? b.y - (a.y + a.h) : a.y - (b.y + b.h);
    if (gap < -8) continue;
    // de côté : l'écart entre les deux bandes, nul si elles se recouvrent ; à égalité, le plus aligné
    const off = flat ? Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h)) : Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
    if (!flat && column(e) !== column(from)) continue; // haut et bas restent dans leur panneau
    if (flat && off > 0 && zone(e) === zone(from)) continue; // au bout d'une ligne, on ne saute pas à la suivante
    const score = gap + off * 3 + (flat ? Math.abs(b.y - a.y) : Math.abs(b.x - a.x)) * 0.1;
    if (score < low) { low = score; best = e; }
  }
  if (!best) return false;
  // en changeant de zone, on arrive sur l'élément qu'elle désigne
  const z = zone(best);
  if (z && z !== zone(from)) { const d = z.querySelector("[data-first]") as HTMLElement | null; if (d) best = d; }
  return focus(best);
}
const column = (e: HTMLElement) => e.closest(".side, .pane, .panel, [data-layer]");
const zone = (e: HTMLElement) => e.closest("[data-zone]");
