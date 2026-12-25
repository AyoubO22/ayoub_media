import { useEffect, useRef } from "react";
import { inks } from "../look.ts";
import { calm } from "../motion.ts";

const H = 108, OVER = 24, EDGE = 26;
/** L'année en une onde : un pic par semaine où j'ai fini quelque chose. `now` : place d'aujourd'hui, de 0 à 1. */
export function Wave({ weeks, now, picked, onPick, onGo, label }: { weeks: number[]; now: number; picked: number | null; onPick(w: number | null): void; onGo(w: number): void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useRef({ v: weeks.map(() => 0), open: 0, picked, draw: () => {} });
  st.current.picked = picked;
  const key = weeks.join();
  useEffect(() => {
    const cv = ref.current!, s = st.current;
    const n = weeks.length, top = Math.max(1, ...weeks), goal = weeks.map((w) => w / top);
    const draw = () => {
      const w = cv.clientWidth, dpr = devicePixelRatio || 1, g = cv.getContext("2d")!;
      if (!w) return;
      const h = H + 2 * OVER;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.translate(0, OVER);
      const ink = inks(cv), mid = H / 2, x = (f: number) => EDGE + (w - 2 * EDGE) * f;
      const peaks = s.v.map((c, i) => ({ x: x(i / (n - 1)), c, h: 34 * c ** 1.1 })).filter((p) => p.c > 0.001);
      const amp = (px: number) => 1.2 + Math.min(1, Math.max(0, (s.open * 1.3 - px / w) / 0.3)) * Math.sqrt(peaks.reduce((a, p) => { const d = (px - p.x) / 13.5; return Math.abs(d) > 4 ? a : a + (p.h * Math.exp(-d * d)) ** 2; }, 0));
      const shape = (a: number, b: number, k: number) => {
        const path = new Path2D();
        if (b <= a) return path;
        const xs = []; for (let p = a; p < b; p += 1.5) xs.push(p); xs.push(b);
        xs.forEach((p, i) => path[i ? "lineTo" : "moveTo"](p, mid - amp(p) * k));
        xs.reverse().forEach((p) => path.lineTo(p, mid + amp(p) * k));
        path.closePath();
        return path;
      };
      let tint: string | CanvasGradient = ink.read("--line");
      if (peaks.length) {
        tint = g.createLinearGradient(0, 0, w, 0);
        for (let i = 0; i <= 60; i++) {
          let sum = 0, all = 0;
          for (const p of peaks) { const c = Math.max(0.3, p.c), d = ((i / 60) * w - p.x) / 18, k = (Math.min(1, p.c / 0.2) * c * c) / (1 + d * d) ** 2; sum += k * c; all += k; }
          tint.addColorStop(i / 60, ink.at(sum / all));
        }
      }
      const cut = Math.min(w, Math.max(0, x(now)));
      g.fillStyle = tint;
      g.fill(shape(0, cut, 1));
      g.globalAlpha = 0.4; g.fill(shape(cut, w, 1)); g.globalAlpha = 1;
      if (now > 0 && now < 1) { g.fillStyle = ink.read("--faint"); g.fillRect(cut - 0.75, 6, 1.5, H - 12); }
      if (s.picked !== null) {
        const px = x(s.picked / (n - 1));
        g.fillStyle = ink.read("--ink"); g.fillRect(px - 1, 0, 2, H);
        g.beginPath(); g.arc(px, mid, 5, 0, 7); g.fillStyle = ink.read("--bg"); g.fill(); g.lineWidth = 3; g.strokeStyle = ink.read("--ink"); g.stroke();
      }
    };
    s.draw = draw;
    const from = [...s.v], open = s.open, t0 = performance.now();
    let id = 0;
    const step = (t: number) => {
      const k = calm() ? 1 : Math.min(1, Math.max(0, t - t0) / 700), e = 1 - (1 - k) ** 3;
      s.v = goal.map((c, i) => (from[i] ?? 0) + (c - (from[i] ?? 0)) * e); s.open = open + (1 - open) * e;
      draw();
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    const size = new ResizeObserver(draw), look = new MutationObserver(draw);
    size.observe(cv); look.observe(document.documentElement, { attributeFilter: ["data-cf-theme", "data-palette"] });
    return () => { cancelAnimationFrame(id); size.disconnect(); look.disconnect(); };
  }, [key, now]);
  useEffect(() => st.current.draw(), [picked]);

  const full = weeks.flatMap((w, i) => (w ? [i] : []));
  const near = (e: React.PointerEvent | React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), f = ((e.clientX - r.left - EDGE) / (r.width - 2 * EDGE)) * (weeks.length - 1);
    return full.length ? full.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a)) : null;
  };
  return <canvas ref={ref} className="wave" style={{ height: H + 2 * OVER, margin: `${-OVER}px 0` }} role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={weeks.length} aria-valuenow={(picked ?? 0) + 1} aria-valuetext={picked === null ? "Aucune semaine choisie" : `Semaine ${picked + 1}, ${weeks[picked]} terminées`}
    onPointerMove={(e) => { const w = near(e); if (w !== picked) onPick(w); }} onPointerLeave={() => onPick(null)} onBlur={() => onPick(null)} onClick={(e) => { const w = near(e); if (w !== null) onGo(w); }}
    onKeyDown={(e) => {
      if (e.key === "Enter" && picked !== null) onGo(picked);
      if (!full.length || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      e.preventDefault();
      const i = picked === null ? -1 : full.indexOf(picked);
      onPick(e.key === "ArrowRight" ? full[Math.min(full.length - 1, i + 1)] : full[Math.max(0, i - 1)]);
    }} />;
}
