import { useDeferredValue, useMemo, useState } from "react";
import { GalleryHorizontalEnd, Grid3x3, Plus } from "lucide-react";
import type { Item, Kind, Status } from "../../shared/types.ts";
import { STATUSES, kindInfo, nextFile, norm, statusLabel } from "../../shared/kinds.ts";
import { CoverFlow, type CoverFlowItem } from "../vendor/cover-flow";
import { coverUrl } from "../api.ts";
import { useGlide } from "../look.ts";
import { useStore } from "../store.tsx";
import { Card, Head, hue } from "../ui.tsx";

type Sort = "recent" | "titre" | "note" | "annee" | "fini";
const SORTS: Record<Sort, [string, (a: Item, b: Item) => number]> = {
  recent: ["Ajout récent", (a, b) => b.addedAt.localeCompare(a.addedAt)],
  titre: ["Titre", (a, b) => a.title.localeCompare(b.title, "fr", { numeric: true })],
  note: ["Ma note", (a, b) => (b.rating ?? 0) - (a.rating ?? 0)],
  annee: ["Année de sortie", (a, b) => (b.year ?? "").localeCompare(a.year ?? "")],
  fini: ["Fini récemment", (a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? "")],
};
export const matches = (i: Item, q: string) => {
  const hay = norm([i.title, i.originalTitle, i.creator, i.year, ...i.genres, ...i.tags].filter(Boolean).join(" "));
  return norm(q).split(" ").every((w) => hay.includes(w));
};

export function Shelf({ kind }: { kind: Kind }) {
  const { items, open, add, play } = useStore();
  const info = kindInfo(kind);
  const [status, setStatus] = useState<Status | "tout" | "favoris" | "fichiers" | "platine">("tout");
  const [sort, setSort] = useState<Sort>((localStorage.getItem("tri") as Sort) || "recent");
  const [flow, setFlow] = useState(localStorage.getItem("vue") !== "grille");
  const [tag, setTag] = useState("");
  const mine = useMemo(() => items.filter((i) => i.kind === kind), [items, kind]);
  const tags = useMemo(() => [...new Set(mine.flatMap((i) => i.tags))].sort((a, b) => a.localeCompare(b, "fr")), [mine]);
  const shown = useDeferredValue(useMemo(() => mine
    .filter((i) => status === "tout" || (status === "favoris" ? i.favorite : status === "platine" ? i.trophies?.platinum : status === "fichiers" ? i.files.length : i.status === status))
    .filter((i) => !tag || i.tags.includes(tag))
    .sort((SORTS[sort] ?? SORTS.recent)[1]), [mine, status, sort, tag]));
  const covers = useMemo(() => shown.map((i): CoverFlowItem => ({
    id: i.id, title: i.title, subtitle: [i.creator, i.year].filter(Boolean).join(" · "), image: i.cover && coverUrl(i.cover), color: `hsl(${hue(i.title)} 32% 32%)`,
  })), [shown]);
  const [front, setFront] = useState(0);
  const current = shown[Math.min(front, shown.length - 1)];
  const file = current && nextFile(current);
  const n = useGlide(shown.length);

  if (!mine.length) return (
    <div className="empty"><h1>{info.plural}</h1><p>Cette étagère est vide. Cherche un titre dans le catalogue, ou branche un disque pour retrouver tes fichiers.</p>
      <button className="primary" onClick={() => add(kind)}><Plus size={16} /> Ajouter un {info.one}</button></div>
  );
  const filters = [["tout", "Tout"], ...STATUSES.map((s) => [s, statusLabel(kind, s)]), ["favoris", "Favoris"], ["platine", "Platine"], ["fichiers", "Avec fichier"]] as [typeof status, string][];
  if (!mine.some((i) => i.trophies)) filters.splice(filters.findIndex((f) => f[0] === "platine"), 1);
  const count = (s: typeof status) => mine.filter((i) => s === "tout" || (s === "favoris" ? i.favorite : s === "platine" ? i.trophies?.platinum : s === "fichiers" ? i.files.length : i.status === s)).length;
  const rated = mine.filter((i) => i.rating), doing = count("encours"), done = count("termine");
  const line = [doing && `${doing} en cours`, done && `${done} ${statusLabel(kind, "termine").toLowerCase()}${done > 1 ? "s" : ""}`, rated.length && `${(rated.reduce((s, i) => s + i.rating!, 0) / rated.length / 2).toLocaleString("fr", { maximumFractionDigits: 1 })} de moyenne`].filter(Boolean).join(", ");
  return (
    <div className="shelf">
      <div className="tools">
        <span className="seg">
          <button aria-pressed={flow} aria-label="Cover Flow" title="Cover Flow" onClick={() => { setFlow(true); localStorage.setItem("vue", "flow"); }}><GalleryHorizontalEnd size={16} /></button>
          <button aria-pressed={!flow} aria-label="Grille" title="Grille" onClick={() => { setFlow(false); localStorage.setItem("vue", "grille"); }}><Grid3x3 size={16} /></button>
        </span>
        {tags.length > 0 && <select aria-label="Étiquette" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Toutes les étiquettes</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>}
        <select aria-label="Trier par" value={sort} onChange={(e) => { setSort(e.target.value as Sort); localStorage.setItem("tri", e.target.value); }}>{Object.entries(SORTS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <Head n={n} unit={(shown.length > 1 ? info.plural : info.one).toLowerCase()}>{line}</Head>
      <div className="words" role="group" aria-label="Filtrer">{filters.filter(([s]) => s === "tout" || s === status || count(s)).map(([s, l]) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>{l} <i>{count(s)}</i></button>)}</div>
      {!shown.length ? <p className="none">Rien avec ces filtres.</p> : flow ? (
        <div className="flow">
          <CoverFlow key={`${kind}${status}${sort}${tag}`} items={covers} aspectRatio={info.aspect} noun={info.one} ariaLabel={info.plural} keyboard="self" onChange={setFront} onActivate={(_i, it) => open(it.id)} />
          <div className="flow-act">
            {current && file && <button className="primary" onClick={() => play({ item: current.id, file: file.id })}>{file.position && !file.position.done ? "Reprendre" : "Ouvrir"} {current.files.length > 1 ? file.label : ""}</button>}
            {current && <button onClick={() => open(current.id)}>Voir la fiche</button>}
          </div>
        </div>
      ) : <div className="grid">{shown.map((i, n) => <Card key={i.id} item={i} n={n} />)}</div>}
    </div>
  );
}
