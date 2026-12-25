import { FileDown, HardDrive, Play, Plus, Search, Shuffle } from "lucide-react";
import { KINDS, kindInfo, nextFile } from "../../shared/kinds.ts";
import type { Item } from "../../shared/types.ts";
import { coverUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { Card, Cover, Head, Line, Tile, progressOf } from "../ui.tsx";
import { News } from "./Episodes.tsx";
import { matches } from "./Shelf.tsx";

const lastUse = (i: Item) => i.files.reduce((m, f) => (f.position && f.position.at > m ? f.position.at : m), "") || i.updatedAt;

export function Home() {
  const { items, query, add, go, open, play } = useStore();
  if (query.trim()) {
    const found = items.filter((i) => matches(i, query));
    return (
      <div className="page">
        <Head n={found.length} unit={found.length > 1 ? "résultats" : "résultat"}>pour « {query.trim()} » dans ta bibliothèque</Head>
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
  const wish = items.filter((i) => i.status === "envie");
  const wait = current.length, now = new Date();
  return (
    <div className="duo home">
      <section className="pane left" aria-label="Aujourd'hui">
        <header className="head date"><h1><span>{now.toLocaleDateString("fr", { weekday: "long" })}</span> {now.toLocaleDateString("fr", { day: "numeric", month: "long" })}</h1>
          <p>{wait ? <>{wait} en cours<span className="pile" aria-hidden="true">{current.slice(0, 4).map((i) => <Tile key={i.id} item={i} size={24} />)}</span></> : "Rien en cours. Choisis quelque chose à commencer."}</p></header>
        <div className="quick">
          <button onClick={() => add("film")}><span><Plus size={20} /></span>Ajouter</button>
          <button onClick={() => go("disques")}><span><HardDrive size={19} /></span>Disque</button>
          <button onClick={() => go("reglages")}><span><FileDown size={19} /></span>Importer</button>
          <button disabled={!wish.length} title="Une œuvre au hasard dans tes envies" onClick={() => open(wish[Math.floor(Math.random() * wish.length)].id)}><span><Shuffle size={19} /></span>Au hasard</button>
        </div>
        <News />
        {rest.length > 0 && <section><h2>En cours</h2><ul className="lines">{rest.slice(0, 8).map((i) => { const p = progressOf(i); return <Line key={i.id} onClick={() => open(i.id)} icon={<Tile item={i} />} title={i.title} text={i.creator?.split(",")[0] || kindInfo(i.kind).plural}>{p > 0 && <small>{Math.round(p * 100)} %</small>}</Line>; })}</ul></section>}
      </section>
      <section className="pane right" aria-label="Ma bibliothèque">
        {first && (
          <div className="resume">
            {first.cover && <span className="resume-bg" style={{ backgroundImage: `url("${coverUrl(first.cover)}")` }} />}
            <button className="resume-art" onClick={() => open(first.id)} aria-label={`Fiche de ${first.title}`}><span data-cover={first.id}><Cover item={first} /></span></button>
            <div>
              <h2>{first.title}</h2>
              <p>{[first.creator, first.year].filter(Boolean).join(", ")}</p>
              {progressOf(first) > 0 && <span className="bar"><i style={{ width: `${progressOf(first) * 100}%` }} /></span>}
              <div className="row">
                {file && <button className="primary big" onClick={() => play({ item: first.id, file: file.id })}><Play size={16} fill="currentColor" /> {file.position ? "Reprendre" : "Commencer"} {first.files.length > 1 ? file.label : ""}</button>}
                <button className={file ? "big" : "primary big"} onClick={() => open(first.id)}>Voir la fiche</button>
              </div>
            </div>
          </div>
        )}
        <Strip title="Prêts à ouvrir" list={todo} />
        <Strip title="Ajoutés récemment" list={recent} />
        <Strip title="Favoris" list={loved} />
      </section>
    </div>
  );
}
function Strip({ title, list }: { title: string; list: Item[] }) {
  if (!list.length) return null;
  return <section><h2>{title}</h2><div className="strip">{list.map((i, n) => <Card key={i.id} item={i} n={n} />)}</div></section>;
}
