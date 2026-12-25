import { useEffect, useRef, useState, type ReactNode } from "react";
import { Heart, Star, Trophy, X } from "lucide-react";
import type { Item } from "../shared/types.ts";
import { follow, watched } from "../shared/episodes.ts";
import { bookProgress, kindInfo } from "../shared/kinds.ts";
import { coverUrl } from "./api.ts";
import { api } from "./api.ts";
import { calm } from "./motion.ts";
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

/** Lumière de fond tirée de la pochette ; elle se fond dans la suivante. */
export function Ambient({ item }: { item?: Pick<Item, "cover" | "title"> }) {
  const src = item?.cover;
  return <div className="ambient" aria-hidden="true">{item && <span key={src ?? item.title} style={src ? { backgroundImage: `url("${coverUrl(src)}")` } : { background: `hsl(${hue(item.title)} 40% 40%)` }} />}</div>;
}
/** La pochette s'incline sous le pointeur. */
const tilt = {
  onPointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== "mouse" || calm()) return;
    const n = e.currentTarget, r = n.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    n.style.setProperty("--ry", `${(x - 0.5) * 16}deg`); n.style.setProperty("--rx", `${(0.5 - y) * 12}deg`);
    n.style.setProperty("--mx", `${x * 100}%`); n.style.setProperty("--my", `${y * 100}%`);
  },
  onPointerLeave(e: React.PointerEvent<HTMLElement>) { for (const k of ["--rx", "--ry"]) e.currentTarget.style.removeProperty(k); },
};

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
      <span className="card-art" data-cover={item.id} {...tilt}>
        <Cover item={item} />
        {item.favorite && <Heart className="card-fav" size={16} fill="currentColor" aria-label="Favori" />}
        {item.trophies?.platinum && <span className="card-platine" title="Platine"><Trophy size={13} /><span className="sr">Platine</span></span>}
        {behind > 0 && <span className="card-new" title={behind > 1 ? `${behind} épisodes sortis à voir` : "1 épisode sorti à voir"}>{behind}<span className="sr"> à voir</span></span>}
        {p > 0 && p < 1 && item.status !== "termine" && <span className="bar"><i style={{ width: `${p * 100}%` }} /></span>}
      </span>
      <b>{item.title}</b>
      <small>{[item.creator?.split(",")[0], item.year].filter(Boolean).join(", ") || "\u00a0"}</small>
      <Stars value={item.rating} size={12} />
    </button>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? "dialog wide" : "dialog"} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-in">
        <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Fermer"><X size={18} /></button></header>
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
export function Field({ label, value, onSave, type = "text", placeholder }: { label: string; value: string; onSave(v: string): void; type?: string; placeholder?: string }) {
  const [text, set, flush] = useDraft(value, onSave);
  return <label className="field"><span>{label}</span><input type={type} value={text} placeholder={placeholder} min={type === "number" ? 0 : undefined} onChange={(e) => set(e.target.value)} onBlur={flush} /></label>;
}
export const span = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };
export const frDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString("fr", { day: "numeric", month: "long", year: "numeric" });
