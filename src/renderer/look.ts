import { useEffect, useRef, useState } from "react";
import { calm } from "./motion.ts";

export const PALETTES = { rouge: "Rouge", peche: "Pêche", orange: "Orange", jaune: "Jaune", vert: "Vert", turquoise: "Turquoise", bleu: "Bleu", lilas: "Lilas", rose: "Rose", graphite: "Graphite" };
export type Palette = keyof typeof PALETTES;
export const palette = (): Palette => { const p = localStorage.getItem("palette"); return p && p in PALETTES ? (p as Palette) : "rouge"; };
export function paint(p: Palette) { localStorage.setItem("palette", p); document.documentElement.dataset.palette = p; }

const STOPS = [0, 0.3, 0.5, 0.72, 1];
const place = (t: number) => { const i = Math.max(1, STOPS.findIndex((s) => s >= Math.min(1, t))); return [i, (Math.min(1, Math.max(0, t)) - STOPS[i - 1]) / (STOPS[i] - STOPS[i - 1])] as const; };
/** Couleur de la palette, de 0 (pâle) à 1 (intense) ; suit le thème toute seule. */
export const heat = (t: number) => { const [i, k] = place(t); return `color-mix(in srgb, var(--h${i}) ${Math.round(k * 100)}%, var(--h${i - 1}))`; };
/** La même, calculée pour un dessin sur canvas. */
export function inks(el: Element) {
  const css = getComputedStyle(el), read = (n: string) => css.getPropertyValue(n).trim();
  const rgb = [0, 1, 2, 3, 4].map((n) => { const h = parseInt(read(`--h${n}`).slice(1), 16); return [h >> 16, (h >> 8) & 255, h & 255]; });
  return { read, at: (t: number) => { const [i, k] = place(t); return `rgb(${rgb[i].map((v, c) => Math.round(rgb[i - 1][c] + (v - rgb[i - 1][c]) * k)).join(" ")})`; } };
}

/** Un nombre qui glisse vers sa nouvelle valeur. */
export function useGlide(to: number): number {
  const [n, set] = useState(to);
  const now = useRef(to);
  useEffect(() => {
    if (calm() || document.hidden || now.current === to) { now.current = to; set(to); return; }
    const from = now.current, t0 = performance.now();
    let id = requestAnimationFrame(function step(t) {
      const k = Math.min(1, (t - t0) / 420), v = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
      now.current = v; set(v);
      if (k < 1) id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [to]);
  return n;
}
