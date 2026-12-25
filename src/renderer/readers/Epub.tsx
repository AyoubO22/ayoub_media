import { useEffect, useRef, useState } from "react";
import ePub, { type Book, type NavItem, type Rendition } from "epubjs";
import { ArrowLeft, ChevronLeft, ChevronRight, List, Box, Maximize, Minus, Plus } from "lucide-react";
import { fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { useReadAlong } from "./ReadAlong.tsx";
import { closeOr, toggleFull, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";

const THEMES: Record<string, [string, string]> = { clair: ["#fbfaf7", "#1d1d1f"], sepia: ["#f3e9d6", "#43341f"], sombre: ["#141517", "#cfd0d3"] };
const FONTS: Record<string, string> = { livre: "", serif: "'New York', 'Iowan Old Style', Georgia, serif", sans: "-apple-system, 'Helvetica Neue', Arial, sans-serif" };

export default function EpubReader({ item, file, onClose, onNext, on3d }: ReaderProps) {
  const { toast } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const book = useRef<Book | null>(null);
  const rend = useRef<Rendition | null>(null);
  const cfi = useRef(file.position && !file.position.done && file.position.loc?.startsWith("epubcfi") ? file.position.loc : undefined);
  // place venue du livre en 3D : seulement une part du livre, à convertir une fois le texte découpé
  const from3d = useRef(file.position && !file.position.done && !cfi.current ? file.position.value / 100 : 0);
  const [flow, setFlow] = useStored("epub-flux", "pages");
  const [tint, setTint] = useStored("epub-teinte", "clair");
  const [size, setSize] = useStored("epub-taille", 110);
  const [font, setFont] = useStored("epub-police", "livre");
  const [toc, setToc] = useState<NavItem[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [pct, setPct] = useState(file.position?.value ?? 0);
  const [chapter, setChapter] = useState("");
  const pos = usePosition(item, file, 3000, "readTime");
  const live = useRef({ save: pos.save, move: (_d: number) => {} });
  live.current.save = pos.save;
  const [ready, setReady] = useState(false);
  // epub.js revient à la dernière page connue après un redimensionnement : tant qu'un saut n'est pas arrivé, il doit viser sa destination
  const goal = useRef<{ target: string } | null>(null);
  const jump = async (target: string) => {
    const r = rend.current;
    if (!r) return;
    const mine = (goal.current = { target });
    try { await r.display(target); } finally { window.setTimeout(() => { if (goal.current === mine) goal.current = null; }, 1000); }
  };
  const along = useReadAlong({ item, file, box, book, rend, jump });

  useEffect(() => {
    let on = true;
    void (async () => {
      const data = await (await fetch(fileUrl(item.id, file.id))).arrayBuffer();
      if (!on) return;
      const b = ePub(data);
      book.current = b;
      await b.ready;
      if (!on) return;
      setToc(b.navigation.toc);
      setReady(true);
      await b.locations.generate(1500);
      if (on && from3d.current) { const p = from3d.current; from3d.current = 0; await jump(b.locations.cfiFromPercentage(p)); }
      if (on) report();
    })().catch((e) => { if (on) { toast(`EPUB illisible : ${e?.message ?? e}. Les livres protégés par un DRM ne s'ouvrent pas ici.`, true); onClose(); } });
    return () => { on = false; book.current?.destroy(); book.current = null; };
  }, []);

  const report = () => {
    const b = book.current, r = rend.current;
    const loc = r?.location;
    if (!b || !loc?.start) return;
    cfi.current = loc.start.cfi;
    const ch = b.navigation.get(loc.start.href);
    if (ch?.label) setChapter(ch.label.trim());
    if (!b.locations.length() || from3d.current) return; // pourcentage inconnu tant que le livre n'est pas découpé
    const p = loc.atEnd ? 100 : b.locations.percentageFromCfi(loc.start.cfi) * 100;
    setPct(p);
    live.current.save({ value: Math.round(p * 10) / 10, total: 100, loc: loc.start.cfi, done: Boolean(loc.atEnd) || p > 98 });
  };

  useEffect(() => {
    if (!ready || !book.current) return;
    const r = book.current.renderTo(box.current!, { width: "100%", height: "100%", flow: flow === "pages" ? "paginated" : "scrolled-doc", spread: "auto", minSpreadWidth: 1000, allowScriptedContent: false });
    rend.current = r;
    for (const [k, [background, color]] of Object.entries(THEMES)) r.themes.register(k, { body: { background: `${background} !important`, color: `${color} !important` }, "p, span, div, li, h1, h2, h3, h4, blockquote, td": { color: "inherit !important", "background-color": "transparent !important" }, a: { color: "inherit !important" }, img: { "max-width": "100% !important" } });
    r.themes.select(tint);
    along.attach(r);
    r.themes.fontSize(`${size}%`);
    if (FONTS[font]) r.themes.font(FONTS[font]);
    r.on("relocated", report);
    r.on("keydown", (e: KeyboardEvent) => window.dispatchEvent(new KeyboardEvent("keydown", { key: e.key })));
    void r.display(cfi.current).catch(() => r.display());
    const ro = new ResizeObserver(() => { const n = box.current; if (n && n.clientWidth) try { (r as unknown as { resize(w: number, h: number, target?: string): void }).resize(n.clientWidth, n.clientHeight, goal.current?.target); } catch { /* pas encore affiché */ } });
    ro.observe(box.current!);
    return () => { ro.disconnect(); r.destroy(); rend.current = null; };
  }, [ready, flow]);
  useEffect(() => { rend.current?.themes.select(tint); }, [tint]);
  useEffect(() => { rend.current?.themes.fontSize(`${size}%`); }, [size]);
  useEffect(() => { rend.current?.themes.font(FONTS[font] || "inherit"); }, [font]);

  const move = (d: number) => { along.moved(); goal.current = null; void (d > 0 ? rend.current?.next() : rend.current?.prev()); };
  useKeys({ ArrowLeft: () => move(-1), ArrowRight: () => move(1), " ": () => move(1), PageDown: () => move(1), PageUp: () => move(-1), "+": () => setSize(Math.min(220, size + 10)), "-": () => setSize(Math.max(70, size - 10)), f: toggleFull, n: () => onNext?.(), Escape: closeOr(onClose) });
  const tree = (l: NavItem[]) => <ul>{l.map((t) => <li key={t.id + t.href}><button onClick={() => { along.moved(); void jump(t.href); }}>{t.label.trim()}</button>{(t.subitems?.length ?? 0) > 0 && tree(t.subitems!)}</li>)}</ul>;
  return (
    <div className="doc epub" style={{ "--paper": THEMES[tint][0], "--inked": THEMES[tint][1] } as React.CSSProperties}>
      <header className="r-top solid">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button>
        <button className="icon" aria-pressed={showToc} aria-label="Sommaire" title="Sommaire" onClick={() => setShowToc(!showToc)}><List size={18} /></button>
        <b>{item.title}</b><span>{chapter}</span><span className="grow" /><button className="icon" aria-label="Livre en 3D" title="Livre en 3D" onClick={on3d}><Box size={18} /></button>{along.ui}
        <button className="icon" aria-label="Texte plus petit" onClick={() => setSize(Math.max(70, size - 10))}><Minus size={16} /></button><small>{size} %</small><button className="icon" aria-label="Texte plus grand" onClick={() => setSize(Math.min(220, size + 10))}><Plus size={16} /></button>
        <select aria-label="Police" value={font} onChange={(e) => { setFont(e.target.value); e.target.blur(); }}><option value="livre">Police du livre</option><option value="serif">Serif</option><option value="sans">Sans serif</option></select>
        <select aria-label="Affichage" value={flow} onChange={(e) => { setFlow(e.target.value); e.target.blur(); }}><option value="pages">Par pages</option><option value="continu">Défilement</option></select>
        <select aria-label="Teinte" value={tint} onChange={(e) => { setTint(e.target.value); e.target.blur(); }}><option value="clair">Clair</option><option value="sepia">Sépia</option><option value="sombre">Sombre</option></select>
        <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
      </header>
      <div className="doc-body">
        {showToc && <nav className="toc" aria-label="Sommaire">{tree(toc)}</nav>}
        <div className="epub-wrap">
          <button className="turn" aria-label="Page précédente" onClick={() => move(-1)}><ChevronLeft size={22} /></button>
          <div ref={box} className="epub-box" />
          <button className="turn" aria-label="Page suivante" onClick={() => move(1)}><ChevronRight size={22} /></button>
          <span className="pct">{Math.round(pct)} %</span>
        </div>
      </div>
    </div>
  );
}
