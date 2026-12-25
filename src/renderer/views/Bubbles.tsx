import { useEffect, useRef, useState } from "react";

export interface Bubble { id: string; label: string; n: number; text: string }
/** Chaque bulle se colle à deux autres, au plus près du centre : le même rangement que Mensualia. */
export function pack(sizes: number[], w: number, h: number) {
  if (!sizes.length || w <= 0 || h <= 0) return [];
  const top = Math.max(1, ...sizes), gap = 0.035, k = w / h, c: { x: number; y: number; r: number }[] = [];
  for (const r of sizes.map((s) => Math.max(0.24, (s / top) ** 0.42))) {
    if (!c.length) { c.push({ x: 0, y: 0, r }); continue; }
    let best = { x: c[0].x + c[0].r + r + gap, y: 0 }, cost = c.length === 1 ? 0 : Infinity;
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
      const a = c[i], b = c[j], da = a.r + r + gap, db = b.r + r + gap, dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d >= da + db) continue;
      const t = (da * da - db * db + d * d) / (2 * d), h2 = da * da - t * t;
      if (h2 < 0) continue;
      for (const q of [Math.sqrt(h2), -Math.sqrt(h2)]) {
        const x = a.x + (t * dx - q * dy) / d, y = a.y + (t * dy + q * dx) / d, n = (Math.abs(x) + r) ** 2 / k + (Math.abs(y) + r) ** 2 * k;
        if (n < cost && c.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + r + gap - 1e-6)) { best = { x, y }; cost = n; }
      }
    }
    c.push({ ...best, r });
  }
  const l = Math.min(...c.map((o) => o.x - o.r)), r = Math.max(...c.map((o) => o.x + o.r)), t = Math.min(...c.map((o) => o.y - o.r)), b = Math.max(...c.map((o) => o.y + o.r));
  const e = Math.min(w / (r - l), h / (b - t), 130);
  return c.map((o) => ({ x: w / 2 + (o.x - (l + r) / 2) * e, y: h / 2 + (o.y - (t + b) / 2) * e, r: o.r * e }));
}
export function Bubbles({ list, onPick }: { list: Bubble[]; onPick(id: string): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState([0, 0]);
  useEffect(() => { const o = new ResizeObserver(([e]) => setBox([e.contentRect.width, e.contentRect.height])); o.observe(ref.current!); return () => o.disconnect(); }, []);
  const at = pack(list.map((b) => b.n), box[0], box[1]);
  return <div className="bubbles" ref={ref}>{at.map((p, i) => {
    const b = list[i], d = p.r * 2;
    return <button key={b.id} className={i ? "bubble" : "bubble first"} title={`${b.label} : ${b.text}`} aria-label={`${b.label} : ${b.text}`} onClick={() => onPick(b.id)}
      style={{ width: d, height: d, translate: `${p.x - p.r}px ${p.y - p.r}px`, "--n": i } as React.CSSProperties}>
      <span style={{ fontSize: Math.max(10.5, d * 0.09) }}>{b.label}</span>{d > 62 && <b style={{ fontSize: Math.max(13, d * 0.15) }}>{b.n.toLocaleString("fr")}</b>}
    </button>;
  })}</div>;
}
