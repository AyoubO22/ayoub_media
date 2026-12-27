// L'habillage commun des livres et des mangas : barre, repères de chapitres à gauche, curseur avec aperçu à droite, carte « Aa ».
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AArrowUp, List, Maximize, X } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { Cover } from "../ui.tsx";
import { toggleFull, useStored } from "./common.tsx";

export type Tint = "auto" | "clair" | "sepia" | "sombre";
const PAPER: Record<Exclude<Tint, "auto">, [string, string]> = { clair: ["#fdfdfc", "#1d1d1f"], sepia: ["#f6ecd4", "#43341f"], sombre: ["#161618", "#d2d2d5"] };
/** Teinte de lecture, commune à tous les livres ; « auto » suit l'apparence de l'app. */
export function useTint() {
  const [tint, setTint] = useStored<Tint>("lecture-teinte", "auto");
  const real = tint === "auto" ? (document.documentElement.dataset.cfTheme === "light" ? "clair" : "sombre") : tint;
  const [paper, ink] = PAPER[real];
  return { tint, setTint, real, paper, ink, style: { "--paper": paper, "--inked": ink, colorScheme: real === "sombre" ? "dark" : "light" } as React.CSSProperties };
}
/** Le fond et l'encre d'un manga, au choix. */
export const GROUND: Record<string, [string, string]> = { noir: ["#0b0b0d", "#ececef"], gris: ["#37383c", "#f2f2f4"], clair: ["#f1efea", "#1d1d1f"] };
export const stored = <T,>(key: string, init: T): T => { try { return JSON.parse(localStorage.getItem(key)!) ?? init; } catch { return init; } };
const tintNow = () => { const t = stored<Tint>("lecture-teinte", "auto"); return t === "auto" ? (document.documentElement.dataset.cfTheme === "light" ? "clair" : "sombre") : t; };
/** Le papier de la page, connu avant que le lecteur soit chargé. */
export function paperOf(manga: boolean) { const t = tintNow(); return manga ? "#f3f0ea" : t === "sombre" ? "#1e1e21" : PAPER[t][0]; }
/** Le fond autour des pages, connu avant que le lecteur soit chargé. */
export function groundOf(manga: boolean) {
  if (manga) return GROUND[stored("bd-fond", "noir")]?.[0];
  const real = tintNow();
  return real === "sombre" ? "#09090a" : `color-mix(in srgb, ${PAPER[real][0]} 91%, #000)`;
}
export function Tints({ value, onChange }: { value: Tint; onChange(t: Tint): void }) {
  return <div className="tints" role="group" aria-label="Teinte">{([["auto", "Automatique"], ["clair", "Clair"], ["sepia", "Sépia"], ["sombre", "Sombre"]] as [Tint, string][]).map(([k, l]) =>
    <button key={k} aria-pressed={k === value} aria-label={l} title={l} onClick={() => onChange(k)} style={{ background: k === "auto" ? `linear-gradient(105deg, ${PAPER.sombre[0]} 50%, ${PAPER.clair[0]} 50%)` : PAPER[k][0], color: k === "auto" ? "transparent" : PAPER[k][1] }}>Aa</button>)}</div>;
}
export function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange(v: string): void }) {
  return <div className="choice"><span>{label}</span><span className="seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</span></div>;
}
export function Slide({ label, value, min, max, step = 1, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show: string; onChange(v: number): void }) {
  return <label className="slide" style={{ "--p": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}><span>{label}</span><b>{show}</b><input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}

/** Un bouton de la barre et sa carte. Se ferme en cliquant ailleurs ; Échap est géré par le lecteur. */
export function Pop({ label, icon, open, setOpen, children }: { label: string; icon: ReactNode; open: boolean; setOpen(v: boolean): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    // un clic dans le texte d'un EPUB part dans son propre cadre : la fenêtre perd juste le focus
    const blur = () => setTimeout(() => { if (document.activeElement?.tagName === "IFRAME") setOpen(false); });
    window.addEventListener("pointerdown", out); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("pointerdown", out); window.removeEventListener("blur", blur); };
  }, [open]);
  return <div className="pop" ref={ref}><button className="icon" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>{icon}</button>{open && <div className="pop-card" role="dialog" aria-label={label}>{children}</div>}</div>;
}
export const LookIcon = <AArrowUp size={18} />;

export function Bar({ item, sub, place, toc, onToc, children, onClose }: { item: Item; sub?: string; place: string; toc?: boolean; onToc?: () => void; children?: ReactNode; onClose(): void }) {
  return (
    <header className="r-top rb">
      <span className="rb-title"><Cover item={item} /><b>{item.title}</b>{sub && <span>{sub}</span>}</span>
      <div className="rb-tools">
        {onToc && <button className="icon" aria-label="Sommaire" title="Sommaire" aria-pressed={toc} onClick={onToc}><List size={18} /></button>}
        <output className="rb-pct">{place}</output>
        {children}
        <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={17} /></button>
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur" title="Fermer"><X size={19} /></button>
      </div>
    </header>
  );
}

export interface Mark { label: string; depth: number }
/** Un trait par chapitre au bord gauche ; le sommaire s'ouvre en les survolant. */
export function Rail({ item, marks, current, left, open, setOpen, onGo }: { item: Item; marks: Mark[]; current: number; left?: string; open: boolean; setOpen(v: boolean): void; onGo(i: number): void }) {
  const here = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState(false);
  const timer = useRef(0);
  const shown = open || over;
  useEffect(() => { if (shown) here.current?.scrollIntoView({ block: "center" }); }, [shown]);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!marks.length) return null;
  // un très long sommaire garde des repères lisibles : un trait pour plusieurs entrées
  const every = Math.ceil(marks.length / 44);
  const hover = (v: boolean) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setOver(v), v ? 120 : 260); };
  return (
    <div className={shown ? "rail open" : "rail"} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}>
      <span className="rail-ticks" aria-hidden="true">{marks.map((m, i) => (i % every ? null : <i key={i} className={`${m.depth ? "sub" : ""}${Math.floor(Math.max(0, current) / every) === i / every ? " on" : ""}`} />))}</span>
      {shown && <nav className="toc" aria-label="Sommaire">
        <header><Cover item={item} /><span><b>{item.title}</b>{item.creator && <small>{item.creator}</small>}{left && <small>{left}</small>}</span></header>
        <div>{marks.map((m, i) => <button key={i} ref={i === current ? here : undefined} aria-current={i === current ? "true" : undefined} style={{ paddingLeft: 12 + m.depth * 14 }} onClick={() => { clearTimeout(timer.current); setOver(false); setOpen(false); onGo(i); }}>{m.label}</button>)}</div>
      </nav>}
    </div>
  );
}

export interface Peek { title: string; right?: string; text?: string; img?: string }
/** Le curseur du bord droit : on le tire, l'aperçu montre où l'on arrive, on lâche pour y aller. `value` va de 0 à 1. */
export function Scrub({ value, steps, name, peek, onGo }: { value: number; steps: number; name: string; peek(p: number): Peek | Promise<Peek>; onGo(p: number): void }) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [card, setCard] = useState<Peek | null>(null);
  const turn = useRef(0);
  const p = Math.max(0, Math.min(1, at ?? value));
  const look = (y: number) => {
    const r = track.current!.getBoundingClientRect(), q = Math.max(0, Math.min(1, (y - r.top) / r.height)), mine = ++turn.current;
    setAt(q);
    void Promise.resolve(peek(q)).then((c) => { if (mine === turn.current) setCard(c); }, () => {});
    return q;
  };
  const stop = () => { turn.current++; setAt(null); setCard(null); };
  return (
    <div className={at === null ? "scrub" : "scrub held"} ref={track} role="slider" tabIndex={0} aria-orientation="vertical" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); look(e.clientY); }} onPointerMove={(e) => { if (at !== null) look(e.clientY); }}
      onPointerUp={(e) => { if (at === null) return; const q = look(e.clientY); stop(); onGo(q); }} onPointerCancel={stop}
      onKeyDown={(e) => { const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); onGo(Math.max(0, Math.min(1, value + d / Math.max(1, steps)))); } }}>
      <i style={{ top: `${p * 100}%` }} />
      {at !== null && card && <div className="scrub-card" style={{ top: `${p * 100}%` }}>{card.img && <img src={card.img} alt="" />}<header><b>{card.title}</b>{card.right && <span>{card.right}</span>}</header>{card.text && <p>{card.text}</p>}</div>}
    </div>
  );
}
