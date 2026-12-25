import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Maximize, SkipForward } from "lucide-react";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { closeOr, toggleFull, useIdle, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";

type Mode = "simple" | "double" | "bande";
export function ComicReader({ item, file, onClose, onNext }: ReaderProps) {
  const { run } = useStore();
  const [count, setCount] = useState(0);
  const [mode, setMode] = useStored<Mode>(`bd-mode-${item.id}`, "simple");
  // les mangas se lisent de droite à gauche
  const [rtl, setRtl] = useStored(`bd-sens-${item.id}`, item.kind === "manga");
  const [fit, setFit] = useStored<"entier" | "largeur">("bd-cadre", "entier");
  const [page, setPage] = useState(file.position && !file.position.done ? Math.max(0, file.position.value - 1) : 0);
  const [wide, setWide] = useState<Record<number, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  const pos = usePosition(item, file, 3000, "readTime");
  const idle = useIdle(2500, false);
  const url = (i: number) => `app://local/page/${encodeURIComponent(item.id)}/${file.id}/${i}`;

  useEffect(() => { void run(api.comicPages(item.id, file.id)).then((n) => { if (n) { setCount(n); setPage((p) => Math.min(p, n - 1)); } else onClose(); }); }, []);

  // en double page la couverture reste seule, et une planche déjà double aussi
  const spreads = useMemo(() => {
    const out: number[][] = [];
    for (let i = 0; i < count; i++) {
      if (mode === "double" && i > 0 && i + 1 < count && !wide[i] && !wide[i + 1]) out.push([i, ++i]);
      else out.push([i]);
    }
    return out;
  }, [count, mode, wide]);
  const at = Math.max(0, spreads.findIndex((s) => s.includes(page)));
  const spread = spreads[at] ?? [];
  const end = page >= count - 1 || spread.includes(count - 1);
  useEffect(() => {
    if (!count) return;
    pos.save({ value: page + 1, total: count, done: end });
    if (mode !== "bande") {
      box.current?.scrollTo(0, 0);
      for (const i of [...(spreads[at + 1] ?? []), ...(spreads[at + 2] ?? []), ...(spreads[at - 1] ?? [])]) new Image().src = url(i);
    }
  }, [page, count, mode]);

  const move = (d: number) => {
    if (!count) return;
    if (mode === "bande") { box.current?.scrollBy({ top: d * box.current.clientHeight * 0.85, behavior: "smooth" }); return; }
    const s = spreads[at + d];
    if (s) setPage(s[0]);
    else if (d > 0 && onNext) onNext();
  };
  const jump = (i: number) => { if (!count) return; setPage(i); if (mode === "bande") box.current?.querySelector(`[data-p="${i}"]`)?.scrollIntoView(); };
  useKeys({
    ArrowLeft: () => move(rtl ? 1 : -1), ArrowRight: () => move(rtl ? -1 : 1), " ": () => move(1), PageDown: () => move(1), PageUp: () => move(-1), ArrowDown: () => (mode === "bande" || fit === "largeur" ? box.current?.scrollBy({ top: 160 }) : move(1)),
    ArrowUp: () => (mode === "bande" || fit === "largeur" ? box.current?.scrollBy({ top: -160 }) : move(-1)), Home: () => jump(0), End: () => jump(count - 1), f: toggleFull, n: () => onNext?.(), Escape: closeOr(onClose),
  });
  // bande verticale : la page courante est celle au milieu de l'écran
  const ready = useRef(false);
  useEffect(() => {
    ready.current = false;
    if (mode !== "bande" || !count) return;
    const root = box.current!;
    root.querySelector(`[data-p="${page}"]`)?.scrollIntoView();
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && ready.current) setPage(Number((e.target as HTMLElement).dataset.p)); }, { root, rootMargin: "-49% 0px -49% 0px" });
    root.querySelectorAll("[data-p]").forEach((n) => io.observe(n));
    const t = setTimeout(() => { ready.current = true; }, 400);
    return () => { io.disconnect(); clearTimeout(t); };
  }, [mode, count]);

  return (
    <div className={`comic${idle ? " idle" : ""}`}>
      <header className="r-top">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button><b>{item.title}</b><span>{file.label}</span><span className="grow" />
        <select aria-label="Affichage" value={mode} onChange={(e) => { setMode(e.target.value as Mode); e.target.blur(); }}><option value="simple">Une page</option><option value="double">Double page</option><option value="bande">Défilement</option></select>
        {mode !== "bande" && <select aria-label="Sens de lecture" value={rtl ? "rtl" : "ltr"} onChange={(e) => { setRtl(e.target.value === "rtl"); e.target.blur(); }}><option value="rtl">Droite à gauche</option><option value="ltr">Gauche à droite</option></select>}
        {mode !== "bande" && <select aria-label="Cadrage" value={fit} onChange={(e) => { setFit(e.target.value as typeof fit); e.target.blur(); }}><option value="entier">Page entière</option><option value="largeur">Pleine largeur</option></select>}
        <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
      </header>
      <div ref={box} className={`pages ${mode} ${fit}`} onClick={(e) => { if (mode === "bande") return; const r = e.currentTarget.getBoundingClientRect(); const right = e.clientX - r.left > r.width / 2; move(right !== rtl ? 1 : -1); }}>
        {mode === "bande" ? Array.from({ length: count }, (_, i) => <img key={i} data-p={i} src={url(i)} loading="lazy" alt={`Page ${i + 1}`} onLoad={(e) => { e.currentTarget.style.minHeight = "0"; }} />)
          : (rtl ? [...spread].reverse() : spread).map((i) => <img key={i} src={url(i)} alt={`Page ${i + 1}`} draggable={false} onLoad={(e) => { const w = e.currentTarget.naturalWidth > e.currentTarget.naturalHeight; if (w !== Boolean(wide[i])) setWide((x) => ({ ...x, [i]: w })); }} />)}
      </div>
      <footer className="r-bot slim" dir={rtl && mode !== "bande" ? "rtl" : "ltr"}>
        <input type="range" min={1} max={count || 1} value={page + 1} aria-label="Page" style={{ "--p": `${count > 1 ? (page / (count - 1)) * 100 : 0}%` } as React.CSSProperties} onChange={(e) => jump(Number(e.target.value) - 1)} />
        <span dir="ltr">{spread.length > 1 ? `${spread[0] + 1}-${spread[1] + 1}` : page + 1} / {count}</span>
        {end && onNext && <button className="primary" onClick={onNext}><SkipForward size={15} /> Suivant</button>}
      </footer>
    </div>
  );
}
