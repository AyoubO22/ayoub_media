import { useMemo, useState } from "react";
import { kindInfo, statusLabel } from "../../shared/kinds.ts";
import { code, watched } from "../../shared/episodes.ts";
import { useGlide } from "../look.ts";
import { useStore } from "../store.tsx";
import { Head, Line, Stars, Tile } from "../ui.tsx";
import { Calendar, dayKey, type Mark, type Marks } from "./Calendar.tsx";
import { Wave } from "./Wave.tsx";

const WEEK = 7 * 86_400_000;
const weekOf = (d: string) => Math.min(52, Math.floor((new Date(`${d}T12:00`).getTime() - new Date(+d.slice(0, 4), 0, 1).getTime()) / WEEK));
const long = (d: string) => new Date(`${d}T12:00`).toLocaleDateString("fr", { weekday: "long", day: "numeric", month: "long" });
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function Journal() {
  const { items, open, schedule } = useStore();
  const today = dayKey(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState<string | null>(null);
  const [week, setWeek] = useState<number | null>(null);
  const year = month.slice(0, 4);
  const marks = useMemo(() => {
    const m: Marks = new Map(), put = (d: string, x: Mark) => m.set(d, [...(m.get(d) ?? []), x]);
    for (const item of items) {
      if (item.finishedAt) put(item.finishedAt.slice(0, 10), { item, done: true, text: statusLabel(item.kind, "termine").toLowerCase() });
      const s = watched(item.status) && item.status !== "pause" ? schedule(item) : undefined;
      for (const e of s?.eps ?? []) if (e.t && e.t > Date.now()) put(dayKey(new Date(e.t)), { item, done: false, text: `${code(e, s!)} sort ce jour-là` });
    }
    return m;
  }, [items, schedule]);
  const done = useMemo(() => items.filter((i) => i.finishedAt?.startsWith(year)).sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!)), [items, year]);
  const weeks = useMemo(() => { const w = Array<number>(53).fill(0); for (const i of done) w[weekOf(i.finishedAt!.slice(0, 10))]++; return w; }, [done]);
  const n = useGlide(week === null ? done.length : weeks[week]);
  const now = year === today.slice(0, 4) ? weekOf(today) / 52 : year < today.slice(0, 4) ? 1.3 : -0.3;
  const here = week === null ? [] : done.filter((i) => weekOf(i.finishedAt!.slice(0, 10)) === week);
  const go = (m: string) => { setMonth(m); setDay(null); setWeek(null); };
  const list = [...marks].filter(([d]) => (day ? d === day : d.startsWith(month))).sort(([a], [b]) => a.localeCompare(b));
  const name = cap(new Date(`${month}-15T12:00`).toLocaleDateString("fr", { month: "long" }));
  return (
    <div className="duo journal">
      <section className="pane left" aria-label="Le mois en liste">
        <Head n={n} unit={n > 1 ? "terminées" : "terminée"}>
          {here.length ? `${here.slice(0, 3).map((i) => i.title).join(", ")}${here.length > 3 ? ` et ${here.length - 3} autres` : ""}, vers le ${new Date(`${here[0].finishedAt!.slice(0, 10)}T12:00`).toLocaleDateString("fr", { day: "numeric", month: "long" })}.`
            : done.length ? <>En {year}. La dernière : <button className="link" onClick={() => open(done[0].id)}>{done[0].title}</button></> : `Rien de terminé en ${year}. Ce que tu finis arrive ici à sa date.`}
        </Head>
        <Wave weeks={weeks} now={now} picked={week} onPick={setWeek} label={`Parcourir l'année ${year}`} onGo={(w) => { const d = done.find((i) => weekOf(i.finishedAt!.slice(0, 10)) === w)?.finishedAt; if (d) go(d.slice(0, 7)); }} />
        <div className="split title"><h2>{day ? cap(long(day)) : name}</h2>{day && <button className="small" onClick={() => setDay(null)}>Tout le mois</button>}</div>
        {!list.length && <p className="none">Rien ce mois-ci.</p>}
        <ul className="lines">{list.flatMap(([d, l]) => l.map((x) => (
          <Line key={d + x.item.id + x.text} onClick={() => open(x.item.id)} icon={<Tile item={x.item} size={40} />} title={x.item.title}
            text={day ? `${cap(kindInfo(x.item.kind).one)}, ${x.text}` : `${cap(new Date(`${d}T12:00`).toLocaleDateString("fr", { weekday: "short", day: "numeric", month: "short" }))}${x.done ? "" : `, ${x.text.replace(" sort ce jour-là", "")}`}`}>
            {x.done ? <Stars value={x.item.rating} size={12} /> : <small>À venir</small>}</Line>
        )))}</ul>
      </section>
      <section className="pane right" aria-label="Calendrier"><Calendar month={month} onMonth={go} marks={marks} picked={day} onPick={(d) => setDay(d === day ? null : d)} />
        {month !== today.slice(0, 7) && <button className="back-now" onClick={() => go(today.slice(0, 7))}>Revenir à aujourd'hui</button>}</section>
    </div>
  );
}
