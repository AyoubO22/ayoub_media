import { useState } from "react";
import { KINDS, kindInfo, totalTime } from "../../shared/kinds.ts";
import type { Item, Kind } from "../../shared/types.ts";
import { heat, useGlide } from "../look.ts";
import { useStore } from "../store.tsx";
import { Head, Line, Stars, Tile, span } from "../ui.tsx";
import { useStored } from "../readers/common.tsx";
import { Bubbles } from "./Bubbles.tsx";

function Bars({ title, data, empty }: { title: string; data: { label: string; full: string; n: number }[]; empty: string }) {
  const max = Math.max(...data.map((d) => d.n));
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {max ? <ol className="bars">{data.map((d, k) => (
        <li key={d.full} tabIndex={0} aria-label={`${d.full} : ${d.n}`}><span className="tip">{d.full} : {d.n}</span><em>{d.n || ""}</em><i style={{ height: `${(d.n / max) * 100}%`, background: heat(0.3 + 0.42 * (d.n / max)), "--n": k } as React.CSSProperties} /><span>{d.label}</span></li>
      ))}</ol> : <p className="none">{empty}</p>}
    </figure>
  );
}
export function Stats() {
  const { items, go, setQuery, open } = useStore();
  const [tab, setTab] = useStored("stats-vue", "bulles");
  const [by, setBy] = useStored("stats-bulles", "type");
  const years = [...new Set(items.flatMap((i) => (i.finishedAt ? [i.finishedAt.slice(0, 4)] : [])))].sort().reverse();
  const [year, setYear] = useState("");
  const y = years.includes(year) ? year : years[0] ?? String(new Date().getFullYear());
  const months = Array.from({ length: 12 }, (_, m) => {
    const d = new Date(+y, m, 15);
    return { label: d.toLocaleDateString("fr", { month: "narrow" }), full: d.toLocaleDateString("fr", { month: "long", year: "numeric" }), n: items.filter((i) => i.finishedAt?.startsWith(`${y}-${String(m + 1).padStart(2, "0")}`)).length };
  });
  const notes = Array.from({ length: 10 }, (_, k) => ({ label: ((k + 1) / 2).toLocaleString("fr"), full: `${((k + 1) / 2).toLocaleString("fr")} sur 5`, n: items.filter((i) => i.rating === k + 1).length }));
  const rated = items.filter((i) => i.rating);
  const best = [...rated].sort((a, b) => b.rating! - a.rating! || (b.finishedAt ?? "").localeCompare(a.finishedAt ?? "")).slice(0, 6);
  const avg = (l: Item[]) => { const r = l.filter((i) => i.rating); return r.length ? (r.reduce((s, i) => s + i.rating!, 0) / r.length / 2).toLocaleString("fr", { maximumFractionDigits: 1 }) : "–"; };
  const top = Object.entries(items.flatMap((i) => i.genres).reduce<Record<string, number>>((m, g) => ({ ...m, [g]: (m[g] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 18);
  const days = new Set(items.flatMap((i) => [...Object.entries(i.readTime ?? {}), ...(i.kind === "livre" ? Object.entries(i.listenTime ?? {}) : [])]).filter(([, s]) => s >= 60).map(([d]) => d));
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const cursor = new Date();
  cursor.setHours(12);
  if (!days.has(key(cursor))) cursor.setDate(cursor.getDate() - 1); // la journée n'est pas finie : la série tient encore
  let streak = 0;
  for (; days.has(key(cursor)); cursor.setDate(cursor.getDate() - 1)) streak++;
  const reading = items.reduce((s, i) => s + totalTime(i.readTime), 0), listened = items.filter((i) => i.kind === "livre").reduce((s, i) => s + totalTime(i.listenTime), 0);
  const hours = items.filter((i) => i.kind === "jeu").reduce((s, i) => s + (i.progress ?? 0), 0);
  const done = items.filter((i) => i.status === "termine").length, total = useGlide(items.length);
  const kinds = KINDS.map((k) => ({ k, l: items.filter((i) => i.kind === k.id) })).filter((x) => x.l.length).sort((a, b) => b.l.length - a.l.length);
  const works = (n: number) => `${n.toLocaleString("fr")} ${n > 1 ? "œuvres" : "œuvre"}`;
  const bubbles = by === "genre" ? top.map(([g, n]) => ({ id: g, label: g, n, text: works(n) })) : kinds.map(({ k, l }) => ({ id: k.id, label: k.plural, n: l.length, text: works(l.length) }));
  const facts: [string, string][] = [
    ["Note moyenne", avg(rated)], ["Temps de lecture", span(reading)], ["Audiolivres", span(listened)],
    ["Jours de lecture d'affilée", String(streak)], ["Heures de jeu", Math.round(hours).toLocaleString("fr")], ["Platines", String(items.filter((i) => i.trophies?.platinum).length)],
  ];
  const seg = (value: string, set: (v: string) => void, all: [string, string][], label: string) => <span className="seg text" role="group" aria-label={label}>{all.map(([v, l]) => <button key={v} aria-pressed={value === v} onClick={() => set(v)}>{l}</button>)}</span>;
  return (
    <div className="duo stats">
      <section className="pane left" aria-label="En chiffres">
        <Head n={total} unit={total > 1 ? "œuvres" : "œuvre"}>{done ? `${done.toLocaleString("fr")} ${done > 1 ? "terminées" : "terminée"}` : "Rien de terminé pour l'instant"}</Head>
        <dl className="facts">{facts.filter(([, v]) => !["0", "–", "0 min"].includes(v)).map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl>
        {tab === "bulles" && by === "type" ? best.length > 0 && <><h2>Mes mieux notées</h2><ul className="lines">{best.map((i) => <Line key={i.id} onClick={() => open(i.id)} icon={<Tile item={i} />} title={i.title} text={kindInfo(i.kind).plural}><Stars value={i.rating} size={12} /></Line>)}</ul></> : <><h2>Par type</h2>
        <ul className="lines kinds">{kinds.map(({ k, l }) => <li key={k.id}><button className="line" onClick={() => go(k.id)}><span><b>{k.plural}</b>{avg(l) !== "–" && <small>{avg(l)} de moyenne</small>}</span><b>{l.length}</b></button></li>)}</ul></>}
      </section>
      <section className="pane right" aria-label="En images">
        <div className="tools">{seg(tab, setTab, [["bulles", "Bulles"], ["graphiques", "Graphiques"]], "Affichage")}
          {tab === "bulles" ? seg(by, setBy, [["type", "Par type"], ["genre", "Par genre"]], "Classer") : years.length > 1 && <select aria-label="Année" value={y} onChange={(e) => setYear(e.target.value)}>{years.map((v) => <option key={v}>{v}</option>)}</select>}</div>
        {tab === "bulles" ? (bubbles.length ? <Bubbles list={bubbles} onPick={(id) => (by === "genre" ? setQuery(id) : go(kindInfo(id as Kind).id))} /> : <p className="none">{by === "genre" ? "Pas encore de genres sur tes fiches." : "Ajoute une première œuvre pour voir les bulles."}</p>)
          : <><Bars title={`Terminées en ${y}, par mois`} data={months} empty="Rien de terminé cette année-là." /><Bars title="Répartition de mes notes" data={notes} empty="Note une première œuvre pour voir la répartition." /></>}
      </section>
    </div>
  );
}
