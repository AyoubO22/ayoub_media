import { useState } from "react";
import { FileDown, HardDrive, Play, Search } from "lucide-react";
import { KINDS, nextFile, statusLabel, totalTime } from "../../shared/kinds.ts";
import type { Item } from "../../shared/types.ts";
import { useStore } from "../store.tsx";
import { Ambient, Card, Cover, progressOf, span } from "../ui.tsx";
import { News } from "./Episodes.tsx";
import { matches } from "./Shelf.tsx";

const lastUse = (i: Item) => i.files.reduce((m, f) => (f.position && f.position.at > m ? f.position.at : m), "") || i.updatedAt;

export function Home() {
  const { items, query, add, go, open, play } = useStore();
  if (query.trim()) {
    const found = items.filter((i) => matches(i, query));
    return (
      <div className="page">
        <h1>« {query.trim()} »</h1>
        {!found.length && <div className="none"><p>Rien dans ta bibliothèque.</p><button onClick={() => add("film")}><Search size={16} /> Chercher dans les catalogues</button></div>}
        {KINDS.map((k) => { const l = found.filter((i) => i.kind === k.id); return l.length > 0 && <section key={k.id}><h2>{k.plural}</h2><div className="grid">{l.map((i, n) => <Card key={i.id} item={i} n={n} />)}</div></section>; })}
      </div>
    );
  }
  if (!items.length) return (
    <div className="empty">
      <h1>Tout ce que tu regardes, lis et joues</h1>
      <p>Une seule étagère pour tes films, séries, anime, mangas, livres et jeux. Tes notes restent sur ton Mac, dans des fichiers à toi.</p>
      <div className="starts">
        <button onClick={() => add("film")}><Search size={22} /><b>Chercher une œuvre</b><span>Titre, pochette et résumé se remplissent seuls.</span></button>
        <button onClick={() => go("disques")}><HardDrive size={22} /><b>Brancher un disque</b><span>L'app retrouve tes vidéos, mangas et livres.</span></button>
        <button onClick={() => go("reglages")}><FileDown size={22} /><b>Importer un historique</b><span>Goodreads, Letterboxd, MyAnimeList, Steam, CSV.</span></button>
      </div>
    </div>
  );
  const current = items.filter((i) => i.status === "encours").sort((a, b) => lastUse(b).localeCompare(lastUse(a)));
  const [first, ...rest] = current;
  const file = first && nextFile(first);
  const recent = [...items].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 14);
  const loved = items.filter((i) => i.favorite);
  const todo = items.filter((i) => i.status === "envie" && i.files.length).slice(0, 14);
  return (
    <div className="page home">
      <Ambient item={first ?? recent[0]} />
      {first && (
        <section className="resume">
          <button className="resume-art" onClick={() => open(first.id)} aria-label={`Fiche de ${first.title}`}><span data-cover={first.id}><Cover item={first} /></span></button>
          <div>
            <h1>{first.title}</h1>
            <p>{[first.creator, first.year].filter(Boolean).join(", ")}</p>
            {progressOf(first) > 0 && <span className="bar"><i style={{ width: `${progressOf(first) * 100}%` }} /></span>}
            <div className="row">
              {file && <button className="primary big" onClick={() => play({ item: first.id, file: file.id })}><Play size={18} fill="currentColor" /> {file.position ? "Reprendre" : "Commencer"} {first.files.length > 1 ? file.label : ""}</button>}
              <button className={file ? "" : "primary"} onClick={() => open(first.id)}>Voir la fiche</button>
            </div>
          </div>
        </section>
      )}
      <News />
      <Strip title="En cours" list={rest} />
      <Strip title="Prêts à ouvrir" list={todo} />
      <Strip title="Ajoutés récemment" list={recent} />
      <Strip title="Favoris" list={loved} />
    </div>
  );
}
function Strip({ title, list }: { title: string; list: Item[] }) {
  if (!list.length) return null;
  return <section><h2>{title}</h2><div className="strip">{list.map((i, n) => <Card key={i.id} item={i} n={n} />)}</div></section>;
}

export function Journal() {
  const { items, open } = useStore();
  const done = items.filter((i) => i.finishedAt).sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!));
  const years = Map.groupBy(done, (i) => i.finishedAt!.slice(0, 4));
  if (!done.length) return <div className="empty"><h1>Journal</h1><p>Quand tu termines quelque chose, il arrive ici à sa date. Plus ton avis est long, plus la pochette est grande.</p></div>;
  return (
    <div className="page journal">
      <h1>Journal</h1>
      {[...years].map(([y, list]) => (
        <section key={y}>
          <h2>{y} <i>{list.length}</i></h2>
          {[...Map.groupBy(list, (i) => i.finishedAt!.slice(0, 7))].map(([m, l]) => (
            <div className="month" key={m}>
              <h3>{new Date(`${m}-15`).toLocaleDateString("fr", { month: "long" })}</h3>
              <div>{l.map((i) => (
                <button key={i.id} onClick={() => open(i.id)} title={`${i.title}, ${statusLabel(i.kind, i.status).toLowerCase()} le ${new Date(`${i.finishedAt}T12:00`).toLocaleDateString("fr")}`} style={{ width: 74 + Math.min(70, i.review.length / 12) }}><Cover item={i} /></button>
              ))}</div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function Bars({ title, data, empty }: { title: string; data: { label: string; full: string; n: number }[]; empty: string }) {
  const max = Math.max(...data.map((d) => d.n));
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {max ? <ol className="bars">{data.map((d, k) => (
        <li key={d.full} tabIndex={0} aria-label={`${d.full} : ${d.n}`}><span className="tip">{d.full} : {d.n}</span><em>{d.n || ""}</em><i style={{ height: `${(d.n / max) * 100}%`, "--n": k } as React.CSSProperties} /><span>{d.label}</span></li>
      ))}</ol> : <p className="none">{empty}</p>}
    </figure>
  );
}
export function Stats() {
  const { items } = useStore();
  const years = [...new Set(items.flatMap((i) => (i.finishedAt ? [i.finishedAt.slice(0, 4)] : [])))].sort().reverse();
  const [year, setYear] = useState("");
  const y = years.includes(year) ? year : years[0] ?? String(new Date().getFullYear());
  const months = Array.from({ length: 12 }, (_, m) => {
    const d = new Date(+y, m, 15);
    return { label: d.toLocaleDateString("fr", { month: "narrow" }), full: d.toLocaleDateString("fr", { month: "long", year: "numeric" }), n: items.filter((i) => i.finishedAt?.startsWith(`${y}-${String(m + 1).padStart(2, "0")}`)).length };
  });
  const notes = Array.from({ length: 10 }, (_, k) => ({ label: ((k + 1) / 2).toLocaleString("fr"), full: `${((k + 1) / 2).toLocaleString("fr")} sur 5`, n: items.filter((i) => i.rating === k + 1).length }));
  const rated = items.filter((i) => i.rating);
  const avg = (l: Item[]) => { const r = l.filter((i) => i.rating); return r.length ? (r.reduce((s, i) => s + i.rating!, 0) / r.length / 2).toLocaleString("fr", { maximumFractionDigits: 1 }) : "–"; };
  const top = Object.entries(items.flatMap((i) => i.genres).reduce<Record<string, number>>((m, g) => ({ ...m, [g]: (m[g] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const days = new Set(items.flatMap((i) => [...Object.entries(i.readTime ?? {}), ...(i.kind === "livre" ? Object.entries(i.listenTime ?? {}) : [])]).filter(([, s]) => s >= 60).map(([d]) => d));
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const cursor = new Date();
  cursor.setHours(12);
  if (!days.has(key(cursor))) cursor.setDate(cursor.getDate() - 1); // la journée n'est pas finie : la série tient encore
  let streak = 0;
  for (; days.has(key(cursor)); cursor.setDate(cursor.getDate() - 1)) streak++;
  const reading = items.reduce((s, i) => s + totalTime(i.readTime), 0), listened = items.filter((i) => i.kind === "livre").reduce((s, i) => s + totalTime(i.listenTime), 0);
  const hours = items.filter((i) => i.kind === "jeu").reduce((s, i) => s + (i.progress ?? 0), 0);
  return (
    <div className="page stats">
      <header className="head"><h1>Statistiques</h1>{years.length > 1 && <select aria-label="Année" value={y} onChange={(e) => setYear(e.target.value)}>{years.map((v) => <option key={v}>{v}</option>)}</select>}</header>
      <dl className="tiles">
        <div><dt>Œuvres</dt><dd>{items.length}</dd></div>
        <div><dt>Terminées</dt><dd>{items.filter((i) => i.status === "termine").length}</dd></div>
        <div><dt>Note moyenne</dt><dd>{avg(rated)}</dd></div>
        <div><dt>Temps de lecture</dt><dd>{span(reading)}</dd></div>
        <div><dt>Audiolivres</dt><dd>{span(listened)}</dd></div>
        <div><dt>Jours de lecture d'affilée</dt><dd>{streak}</dd></div>
        {items.some((i) => i.trophies) && <div><dt>Platines</dt><dd>{items.filter((i) => i.trophies?.platinum).length}</dd></div>}
        <div><dt>Heures de jeu</dt><dd>{Math.round(hours).toLocaleString("fr")}</dd></div>
      </dl>
      <Bars title={`Terminées en ${y}, par mois`} data={months} empty="Rien de terminé cette année-là." />
      <Bars title="Répartition de mes notes" data={notes} empty="Note une première œuvre pour voir la répartition." />
      <table><caption>Par type</caption><thead><tr><th>Type</th><th>Total</th><th>Terminés</th><th>En cours</th><th>Note moyenne</th></tr></thead>
        <tbody>{KINDS.map((k) => { const l = items.filter((i) => i.kind === k.id); return <tr key={k.id}><th>{k.plural}</th><td>{l.length}</td><td>{l.filter((i) => i.status === "termine").length}</td><td>{l.filter((i) => i.status === "encours").length}</td><td>{avg(l)}</td></tr>; })}</tbody></table>
      {top.length > 0 && <p className="genres">Genres les plus présents : {top.map(([g, n]) => `${g} (${n})`).join(", ")}.</p>}
    </div>
  );
}
