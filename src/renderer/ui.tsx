import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Heart, Star, Trophy, X } from "lucide-react";
import type { Item } from "../shared/types.ts";
import { follow, watched } from "../shared/episodes.ts";
import { bookProgress, kindInfo } from "../shared/kinds.ts";
import { coverUrl } from "./api.ts";
import { api } from "./api.ts";
import { useStore } from "./store.tsx";

export const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

export function Cover({ item, className = "" }: { item: Pick<Item, "title" | "cover" | "kind">; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [item.cover]);
  return (
    <span className={`cover ${className}`} style={{ aspectRatio: kindInfo(item.kind).aspect, "--h": hue(item.title) } as React.CSSProperties}>
      {item.cover && !bad ? <img src={coverUrl(item.cover)} alt="" loading="lazy" draggable={false} onError={() => setBad(true)} /> : <span className="cover-text">{item.title}</span>}
    </span>
  );
}

/** Le grand titre centré : le chiffre en noir, l'unité en gris, une phrase dessous. */
export function Head({ n, unit, children }: { n: ReactNode; unit: string; children?: ReactNode }) {
  return <header className="head"><h1>{typeof n === "number" ? n.toLocaleString("fr") : n} <span>{unit}</span></h1>{children && <p>{children}</p>}</header>;
}
/** Les commandes d'une page, posées dans la barre du haut. */
export function Tools({ children }: { children: ReactNode }) {
  const [at, set] = useState<Element | null>(null);
  useLayoutEffect(() => set(document.getElementById("outils")), []);
  return at && createPortal(children, at);
}
/** Un menu du Mac derrière une icône : la liste vient du système, avec sa coche. */
export function Choose({ icon, label, value, on, onChange, children }: { icon: ReactNode; label: string; value: string; on?: boolean; onChange(v: string): void; children: ReactNode }) {
  return <span className={on ? "choose on" : "choose"} title={label}>{icon}<select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select></span>;
}
/** Une action secondaire : un rond, un mot dessous. */
export function Round({ icon, label, name, ...rest }: { icon: ReactNode; label: string; name?: string } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "name">) {
  return <button {...rest} aria-label={name} title={rest.title ?? name}><span>{icon}</span>{label}</button>;
}
/** « l'épisode 6 », « le tome 4 » ; un autre nom reste tel quel. */
export const named = (label: string) => label.replace(/^Épisode (?=\d)/, "l'épisode ").replace(/^(Tome|Chapitre|Volume) (?=\d)/, (_, w: string) => `le ${w.toLowerCase()} `);

/** La pochette en petite tuile arrondie. */
export function Tile({ item }: { item: Pick<Item, "title" | "cover" | "kind"> }) {
  return <span className="tile"><Cover item={item} /></span>;
}
/** Une ligne de liste : tuile, titre, petit texte gris, valeur à droite. */
export function Line({ icon, title, text, onClick, children }: { icon: ReactNode; title: string; text?: string; onClick?(): void; children?: ReactNode }) {
  return <li><button className="line" onClick={onClick}>{icon}<span><b>{title}</b>{text && <small>{text}</small>}</span>{children}</button></li>;
}

/** Note sur 5 par demi-étoiles, stockée de 1 à 10. */
export function Stars({ value = 0, onChange, size = 14 }: { value?: number; onChange?: (v: number | undefined) => void; size?: number }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const label = value ? `${(value / 2).toLocaleString("fr")} sur 5` : "Pas encore noté";
  const row = (
    <span className="stars-row" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={shown >= n * 2 - 1 ? "star lit" : "star"} style={{ width: size, height: size }}>
          <Star size={size} className="star-off" />
          <span style={{ width: `${Math.max(0, Math.min(1, shown / 2 - n + 1)) * 100}%` }}><Star size={size} className="star-on" /></span>
        </span>
      ))}
    </span>
  );
  if (!onChange) return value ? <span className="stars" role="img" aria-label={label}>{row}</span> : null;
  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(1, Math.min(10, Math.ceil(((e.clientX - r.left) / r.width) * 10)));
  };
  return (
    <span className="stars edit" role="slider" tabIndex={0} aria-label="Ma note" aria-valuemin={0} aria-valuemax={10} aria-valuenow={value} aria-valuetext={label}
      onPointerMove={(e) => setHover(at(e))} onPointerLeave={() => setHover(0)} onClick={(e) => { const v = at(e); onChange(v === value ? undefined : v); }}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
        if (d) { e.preventDefault(); onChange(Math.max(0, Math.min(10, value + d)) || undefined); }
      }}>{row}</span>
  );
}

/** Part déjà vue ou lue, de 0 à 1. */
export function progressOf(item: Item): number {
  if (item.kind === "livre" && item.files.some((f) => f.position)) { const b = bookProgress(item); return Math.max(b.read, b.listened); }
  if (item.total && item.progress && item.kind !== "jeu") return Math.min(1, item.progress / item.total);
  const f = item.files.length === 1 ? item.files[0].position : undefined;
  if (f?.total) return f.done ? 1 : Math.min(1, f.value / f.total);
  return item.files.length > 1 ? item.files.filter((x) => x.position?.done).length / item.files.length : 0;
}

export function Card({ item, n = 0 }: { item: Item; n?: number }) {
  const { open, schedule } = useStore();
  const p = progressOf(item);
  const sch = watched(item.status) ? schedule(item) : undefined;
  const behind = sch?.eps.length ? follow(item, sch, Date.now()).behind : 0;
  return (
    <button className="card" style={{ "--n": Math.min(n, 24) } as React.CSSProperties} onClick={() => open(item.id)} onContextMenu={(e) => { e.preventDefault(); void api.cardMenu(item.id); }}>
      <span className={item.kind === "livre" || item.kind === "manga" ? "card-art tome" : "card-art"} data-cover={item.id}>
        <Cover item={item} />
        {(item.kind === "livre" || item.kind === "manga") && p > 0 && p < 1 && item.status !== "termine" && <i className="ruban" aria-hidden="true" />}
        {item.favorite && <span className="badge card-fav" title="Favori"><Heart size={12} fill="currentColor" aria-label="Favori" /></span>}
        {item.trophies?.platinum && <span className="badge card-platine" title="Platine"><Trophy size={13} /><span className="sr">Platine</span></span>}
        {behind > 0 && <span className="badge card-new" title={behind > 1 ? `${behind} épisodes sortis à voir` : "1 épisode sorti à voir"}>{behind}<span className="sr"> à voir</span></span>}
        {p > 0 && p < 1 && item.status !== "termine" && <span className="bar"><i style={{ width: `${p * 100}%` }} /></span>}
      </span>
      <b>{item.title}</b>
      <small>{[item.creator?.split(",")[0], item.year].filter(Boolean).join(", ")}</small>
      <Stars value={item.rating} size={12} />
    </button>
  );
}

export function Dialog({ title, sub, onClose, children, wide }: { title: string; sub?: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? "fenetre wide" : "fenetre"} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="fenetre-in">
        <header><span><h2>{title}</h2>{sub && <p>{sub}</p>}</span><button className="icon" onClick={onClose} aria-label="Fermer"><X size={16} /></button></header>
        {children}
      </div>
    </dialog>
  );
}

/** Champ qui s'enregistre seul : après une pause, en quittant le champ ou en fermant la fiche. */
export function useDraft(value: string, save: (v: string) => void): [string, (v: string) => void, () => void] {
  const [text, setText] = useState(value);
  const st = useRef({ dirty: false, text: value, save, timer: 0 });
  st.current.save = save;
  useEffect(() => { if (!st.current.dirty) { st.current.text = value; setText(value); } }, [value]);
  const flush = () => {
    clearTimeout(st.current.timer);
    if (!st.current.dirty) return;
    st.current.dirty = false;
    st.current.save(st.current.text);
  };
  useEffect(() => {
    // Cmd+Q pendant la frappe : enregistrer avant que la fenêtre se ferme
    window.addEventListener("beforeunload", flush);
    return () => { window.removeEventListener("beforeunload", flush); flush(); };
  }, []);
  return [text, (v) => { st.current.dirty = true; st.current.text = v; setText(v); clearTimeout(st.current.timer); st.current.timer = window.setTimeout(flush, 900); }, flush];
}
export function Field({ label, value, onSave, type = "text", placeholder, grow }: { label: string; value: string; onSave(v: string): void; type?: string; placeholder?: string; grow?: boolean }) {
  const [text, set, flush] = useDraft(value, onSave);
  return <label className={grow ? "field grow" : "field"}><span>{label}</span><input type={type} className={text ? undefined : "empty"} value={text} placeholder={placeholder} min={type === "number" ? 0 : undefined} onChange={(e) => set(e.target.value)} onBlur={flush} /></label>;
}
export const span = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };
export const frDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString("fr", { day: "numeric", month: "long", year: "numeric" });
/** Le résultat d'un import, sans les zéros. */
export const importText = (r: { source: string; added: number; updated: number; skipped: number }) => `${r.source} : ${[r.added && `${r.added} ajoutées`, r.updated && `${r.updated} mises à jour`, r.skipped && `${r.skipped} déjà là`].filter(Boolean).join(", ") || "rien à ajouter"}.`;
