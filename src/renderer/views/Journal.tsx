import { Fragment, useMemo, useState } from "react";
import { kindInfo, statusLabel } from "../../shared/kinds.ts";
import { code, watched } from "../../shared/episodes.ts";
import { useGlide } from "../look.ts";
import { useStore } from "../store.tsx";
import { Head, Line, Stars, Tile } from "../ui.tsx";
import { Calendar, dayKey, type Mark, type Marks } from "./Calendar.tsx";

const at = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00`).toLocaleDateString("fr", o);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function Journal() {
  const { items, open, schedule } = useStore();
  const today = dayKey(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState<string | null>(null);
  const year = month.slice(0, 4);
  const marks = useMemo(() => {
    const m: Marks = new Map(), put = (d: string, x: Mark) => m.set(d, [...(m.get(d) ?? []), x]);
    for (const item of items) {
      if (item.finishedAt) put(item.finishedAt.slice(0, 10), { item, done: true, text: statusLabel(item.kind, "termine").toLowerCase() });
      const s = watched(item.status) && item.status !== "pause" ? schedule(item) : undefined;
      for (const e of s?.eps ?? []) if (e.t && e.t > Date.now()) put(dayKey(new Date(e.t)), { item, done: false, text: `${code(e, s!)} sort ce jour-là`, part: code(e, s!) });
    }
    return m;
  }, [items, schedule]);
  const done = useMemo(() => items.filter((i) => i.finishedAt?.startsWith(year)).sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!)), [items, year]);
  const n = useGlide(done.length);
  const go = (m: string) => { setMonth(m); setDay(null); };
  const days = [...marks].filter(([d]) => (day ? d === day : d.startsWith(month))).sort(([a], [b]) => a.localeCompare(b));
  // ce qui est fini, du plus récent au plus ancien, puis ce qui va sortir
  const only = (ok: boolean) => days.flatMap(([d, l]) => { const some = l.filter((x) => x.done === ok); return some.length ? [[d, some] as const] : []; });
  const past = only(true).reverse(), soon = only(false);
  const works = (some: Mark[]) => <ul className="lines">{some.map((x) => (
    <Line key={x.item.id + x.text} onClick={() => open(x.item.id)} icon={<Tile item={x.item} />} title={x.item.title} text={x.part ?? cap(kindInfo(x.item.kind).one)}>{x.done && <Stars value={x.item.rating} size={12} />}</Line>
  ))}</ul>;
  // un seul jour choisi : sa date est déjà dans le titre
  const list = (l: typeof past) => day ? l.map(([d, some]) => <Fragment key={d}>{works(some)}</Fragment>) : <ul className="days-list">{l.map(([d, some]) => (
    <li key={d}><time dateTime={d}><b>{+d.slice(8)}</b><small>{at(d, { weekday: "short" })}</small></time>{works(some)}</li>
  ))}</ul>;
  return (
    <div className="duo journal">
      <section className="pane left" aria-label="Le mois en liste">
        <Head n={n} unit={n > 1 ? "terminées" : "terminée"}>
          {done.length ? <>En {year}. La dernière : <button className="link" onClick={() => open(done[0].id)}>{done[0].title}</button></> : `Rien de terminé en ${year}. Ce que tu finis arrive ici à sa date.`}
        </Head>
        <div className="split"><h2>{day ? cap(at(day, { weekday: "long", day: "numeric", month: "long" })).replace(" 1 ", " 1er ") : cap(at(`${month}-15`, { month: "long" }))}</h2>{day && <button className="link" onClick={() => setDay(null)}>Tout le mois</button>}</div>
        {!days.length && <p className="hint">Rien ce mois-ci.</p>}
        {list(past)}
        {soon.length > 0 && <>{past.length > 0 && <h2 className="soon">À venir</h2>}{list(soon)}</>}
      </section>
      <section className="pane right" aria-label="Calendrier"><Calendar month={month} onMonth={go} marks={marks} picked={day} onPick={(d) => setDay(d === day ? null : d)} /></section>
    </div>
  );
}
