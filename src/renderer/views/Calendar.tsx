import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { heat } from "../look.ts";
import { calm } from "../motion.ts";
import { Tile } from "../ui.tsx";

export interface Mark { item: Item; done: boolean; text: string }
export type Marks = Map<string, Mark[]>;
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Mois « 2026-12 », décalé de n. */
export const shift = (m: string, n: number) => dayKey(new Date(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).slice(0, 7);
const DAYS = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];

function Page({ month, marks, picked, onPick, onGo, flat }: { month: string; marks: Marks; picked?: string | null; onPick?(d: string): void; onGo?(n: number): void; flat?: boolean }) {
  const y = +month.slice(0, 4), m = +month.slice(5) - 1, first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7;
  const rows = Math.ceil((lead + new Date(y, m + 1, 0).getDate()) / 7), today = dayKey(new Date());
  const cells = Array.from({ length: rows * 7 }, (_, i) => new Date(y, m, i - lead + 1));
  const top = Math.max(1, ...cells.map((d) => (d.getMonth() === m ? marks.get(dayKey(d))?.length ?? 0 : 0)));
  return <div className="sheet" aria-hidden={flat || undefined}>
    <header><h2>{first.toLocaleDateString("fr", { month: "long" })} <span>{y}</span></h2>
      <button className="icon" tabIndex={flat ? -1 : 0} aria-label="Mois précédent" onClick={() => onGo?.(-1)}><ChevronLeft size={18} /></button>
      <button className="icon" tabIndex={flat ? -1 : 0} aria-label="Mois suivant" onClick={() => onGo?.(1)}><ChevronRight size={18} /></button></header>
    <div className="week" aria-hidden="true">{DAYS.map((d) => <span key={d}>{d}</span>)}</div>
    <div className="days">{cells.map((d) => {
      const k = dayKey(d), inside = d.getMonth() === m, l = inside ? marks.get(k) ?? [] : [];
      if (!l.length) return <span key={k} className={!inside ? "day off" : k === today ? "day today" : "day"}><i>{d.getDate()}</i></span>;
      return <button key={k} tabIndex={flat ? -1 : 0} className="day full" aria-pressed={k === picked} title={l.map((x) => x.item.title).join(", ")} aria-label={`${d.toLocaleDateString("fr", { weekday: "long", day: "numeric", month: "long" })} : ${l.map((x) => `${x.item.title}, ${x.text}`).join(" ; ")}`} onClick={() => onPick?.(k)}
        style={{ background: heat(0.3 + 0.55 * ((l.length - 1) / Math.max(1, top - 1)) + (top === 1 ? 0.12 : 0)), "--n": d.getDate() } as React.CSSProperties}>
        <span className={l.length > 1 ? "logos two" : "logos"}>{l.slice(0, 2).reverse().map((x) => <Tile key={x.item.id + x.text} item={x.item} size={l.length > 1 ? 25 : 31} />)}</span>
        <em className={k === today ? "now" : ""}>{l.every((x) => x.done) && <Check size={9} strokeWidth={4} />}{d.getDate()}</em>
      </button>;
    })}</div>
  </div>;
}
/** Le calendrier à spirale : la page se soulève par le bas et passe derrière les anneaux. */
export function Calendar({ month, onMonth, marks, picked, onPick }: { month: string; onMonth(m: string): void; marks: Marks; picked: string | null; onPick(d: string): void }) {
  const [turn, setTurn] = useState<{ leaf: string; under: string; way: "up" | "down" } | null>(null);
  const last = useRef(month);
  useEffect(() => {
    const from = last.current;
    last.current = month;
    if (from === month || calm()) return;
    setTurn(month > from ? { leaf: from, under: month, way: "up" } : { leaf: month, under: from, way: "down" });
    const t = setTimeout(() => setTurn(null), 640);
    return () => clearTimeout(t);
  }, [month]);
  const go = (n: number) => onMonth(shift(month, n));
  return <div className="calendar">
    <div className="stack" aria-hidden="true"><i /><i /></div>
    <Page key={turn?.under ?? month} month={turn?.under ?? month} marks={marks} picked={picked} onPick={onPick} onGo={go} />
    {turn && <div className={`leaf ${turn.way}`} key={turn.leaf + turn.way}><Page flat month={turn.leaf} marks={marks} onGo={go} /></div>}
    <div className="rings" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div>
  </div>;
}
