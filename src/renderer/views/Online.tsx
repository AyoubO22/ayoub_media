import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ExternalLink, Play } from "lucide-react";
import type { Item, Online as Found, Scan, ScanFound } from "../../shared/types.ts";
import { code, follow, out } from "../../shared/episodes.ts";
import { fluxLine } from "../../shared/flux.ts";
import { PLATFORMS } from "../../shared/platforms.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Dialog } from "../ui.tsx";
import { showPane } from "./Prefs.tsx";

/** L'épisode à regarder ensuite : son numéro, son rang dans la liste et son nom. */
function useNext(item: Item) {
  const { schedule } = useStore();
  if (item.kind === "film") return { label: "", rank: 0, n: undefined, s: undefined };
  const s = schedule(item), now = Date.now();
  if (!s?.eps.length) { const n = (item.progress ?? 0) + 1; return item.total && n > item.total ? null : { label: `Épisode ${n}`, rank: n, n, s: undefined }; }
  const f = follow(item, s, now);
  return f.next && out(f.next, now) ? { label: code(f.next, s), rank: f.seen + 1, n: f.next.n, s: f.next.s } : null;
}

/** Les plateformes officielles qui ont ce titre. */
export function OnlineDialog({ item, onClose }: { item: Item; onClose(): void }) {
  const { run, settings, setAway, go } = useStore();
  const next = useNext(item);
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => { let on = true; void run(api.whereToWatch(item.id, next?.n)).then((r) => { if (on) r ? setFound(r) : onClose(); }); return () => { on = false; }; }, []);
  const visit = async (url: string) => {
    // avant d'ouvrir : le navigateur prend la main tout de suite
    if (next) setAway({ item: item.id, title: item.title, label: next.label, rank: next.rank });
    await run(api.openUrl(url));
    onClose();
  };
  return (
    <Dialog title="Regarder en ligne" sub={about(item, next)} onClose={onClose}>
      {!found ? <Waiting label="Recherche des plateformes" rows={3} /> : <>
        {found.places.some((p) => p.maybe) && <p>{found.failed ? "Les catalogues ne répondent pas. Vérifie ta connexion." : item.kind === "anime" || settings.tmdbKey ? "Aucune plateforme connue pour ce titre." : "Avec une clé TMDB, l'app sait quelles plateformes l'ont dans ton pays."} En attendant, tu peux le chercher ici :</p>}
        {found.places.length ? <ul className="rows places">{found.places.map((p) => (
          <li key={p.site}><button onClick={() => void visit(p.url)}><span><b>{p.site}</b><Note text={[p.free && "gratuit", p.paid && "location ou achat", p.episode ? `droit à l'épisode ${p.episode}` : p.via === "recherche" ? "ouvre sa recherche" : p.via === "liste" && "voir sur TMDB"]} /></span><ExternalLink size={16} /></button></li>
        ))}</ul> : <p>Aucune plateforme connue pour ce titre.</p>}
        <div className="row links"><button className="link" onClick={() => { onClose(); showPane("ligne"); go("reglages"); }}>Choisir mes plateformes</button><button className="link" onClick={() => void visit(found.all)}>Comparer sur JustWatch</button></div>
        {item.kind === "anime" && <p className="hint">La VOSTFR se choisit sur la plateforme.</p>}
      </>}
    </Dialog>
  );
}

/** Les flux Torrentio, séparés des plateformes officielles. */
export function TorrentioDialog({ item, onClose }: { item: Item; onClose(): void }) {
  const { run, play } = useStore();
  const next = useNext(item);
  const [streams, setStreams] = useState<Awaited<ReturnType<typeof api.torrentioStreams>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = async () => {
    setBusy(true);
    setError("");
    const result = await run(api.torrentioStreams(item.id, next?.n, next?.s));
    setBusy(false);
    if (result) setStreams(result);
    else setError("Impossible de récupérer les flux Torrentio.");
    if (result && !result.length) setError("Aucun flux disponible pour ce titre.");
  };
  const start = (stream: NonNullable<typeof streams>[number]) => {
    if (!stream.url) return;
    play({ item: item.id, file: "torrentio", remoteUrl: stream.url, remoteHls: /mpegurl|\.m3u8(?:$|\?)/i.test(stream.url), remoteFile: { id: "torrentio", path: "torrentio.mp4", label: stream.title || stream.name || "Torrentio", ...(item.kind === "serie" ? { season: next?.s ?? item.files.find((f) => f.episode === next?.n)?.season ?? item.files.find((f) => f.episode !== undefined)?.season ?? 1, episode: next?.n } : {}) } });
    onClose();
  };
  // une rubrique par qualité, dans l'ordre reçu
  const groups = [...Map.groupBy((streams ?? []).map((s) => ({ s, l: fluxLine(s) })), (x) => x.l.quality)];
  return <Dialog title="Streaming" sub={about(item, next)} onClose={onClose}>
    {busy && <Waiting label="Recherche des flux" rows={5} />}
    {!busy && error && <p>{error}</p>}
    {groups.map(([quality, list]) => <section key={quality}><h3>{quality}</h3><ul className="rows places">{list.map(({ s, l }, n) => (
      <li key={`${s.url}-${n}`}><button title={[s.name, s.title].filter(Boolean).join("\n")} onClick={() => start(s)}><span><b className={l.langs ? undefined : "vague"}>{l.langs || "Langue non précisée"}</b><Note text={[l.note]} /></span><Play size={16} /></button></li>
    ))}</ul></section>)}
    <p className="hint">Flux fournis par Torrentio. Utilise uniquement des contenus pour lesquels tu disposes des droits nécessaires.</p>
    {!streams && !busy && <footer><button className="primary" onClick={() => void search()}>{error ? "Réessayer" : "Chercher les flux"}</button></footer>}
  </Dialog>;
}
/** « Ligne 9, S1 É6 » */
const about = (item: Item, next: ReturnType<typeof useNext>) => [item.title, next?.label].filter(Boolean).join(", ");
const Note = ({ text }: { text: (string | false | undefined)[] }) => { const t = text.filter(Boolean).join(", "); return t ? <small>{t}</small> : null; };
/** La forme de la liste à venir, le temps de la recevoir. */
const Waiting = ({ label, rows }: { label: string; rows: number }) => <div className="rows waiting" role="status" aria-label={label}>{Array.from({ length: rows }, (_, i) => <span key={i}><i /><i /></span>)}</div>;

/** Ouvre le manga en ligne là où on s'est arrêté, ou dans la source choisie. */
export function useScan(item: Item): [(pick?: Scan) => Promise<boolean>, boolean] {
  const { run, play } = useStore();
  const [busy, setBusy] = useState(false);
  return [async (pick) => {
    setBusy(true);
    const r = await run(api.openScan(item.id, pick));
    setBusy(false);
    if (r) play({ item: item.id, file: r.file, chapters: r.chapters });
    return Boolean(r);
  }, busy];
}
/** Les sources de scans qui ont ce manga. */
export function ScansDialog({ item, onClose }: { item: Item; onClose(): void }) {
  const { run } = useStore();
  const [open, opening] = useScan(item);
  const [q, setQ] = useState(item.title);
  const [found, setFound] = useState<ScanFound[] | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const search = async (queries: string[]) => {
    const me = ++turn.current;
    setBusy(true);
    setFound(null);
    const r = await run(api.searchScans(queries));
    if (me !== turn.current) return;
    setBusy(false);
    setFound(r ?? null);
  };
  // le titre, le titre d'origine, et sans sous-titre : « Frieren: Beyond Journey's End » est rangé à « Frieren »
  useEffect(() => { void search([...new Set([item.title, item.originalTitle, item.title.split(/:| - /)[0].trim()].filter((x): x is string => (x?.length ?? 0) > 3 || x === item.title))]); return () => { turn.current++; }; }, []);
  return <Dialog title="Lire en ligne" onClose={onClose}>
    <form className="row ask" onSubmit={(e) => { e.preventDefault(); if (q.trim()) void search([q.trim()]); }}><input type="search" aria-label="Titre à chercher" value={q} onChange={(e) => setQ(e.target.value)} /><button disabled={busy || !q.trim()}>Chercher</button></form>
    {busy && <><p className="hint">La première recherche peut prendre une vingtaine de secondes.</p><Waiting label="Recherche dans les sources françaises" rows={3} /></>}
    {found && !found.length && <p>Aucune source n'a ce titre. Essaie un titre plus court, ou en anglais.</p>}
    {found && found.length > 0 && <ul className="rows places">{found.map((f) => <li key={f.manga}><button disabled={opening} onClick={async () => { if (await open({ source: f.source, manga: f.manga, title: f.title })) onClose(); }}><span><b>{f.title}</b><small>{f.source}, {f.count > 1 ? `${f.count} chapitres ou tomes` : "1 chapitre"}</small></span><BookOpen size={16} /></button></li>)}</ul>}
    <p className="hint">Les pages viennent de sites tiers, par Suwayomi. Utilise uniquement des contenus pour lesquels tu disposes des droits nécessaires.</p>
  </Dialog>;
}

/** Au retour du navigateur : l'épisode a-t-il été vu ? */
export function Back() {
  const { away, setAway, byId, run } = useStore();
  const [on, setOn] = useState(false);
  const left = useRef(false);
  useEffect(() => {
    setOn(false); left.current = false;
    if (!away) return;
    const out = () => { left.current = true; }, back = () => { if (left.current) setOn(true); };
    window.addEventListener("blur", out); window.addEventListener("focus", back);
    return () => { window.removeEventListener("blur", out); window.removeEventListener("focus", back); };
  }, [away]);
  if (!away || !on || !byId.has(away.item)) return null;
  const yes = () => { void run(away.rank ? api.seen(away.item, away.rank) : api.update(away.item, { status: "termine" })); setAway(null); };
  return <div className="back" role="alertdialog" aria-label="Retour du navigateur"><span><b>{away.title}</b><small>{away.label ? `${away.label} vu ?` : "Vu ?"}</small></span><button onClick={() => setAway(null)}>Pas encore</button><button className="primary" onClick={yes}><Check size={16} /> Vu</button></div>;
}

export function Platforms() {
  const { settings, save } = useStore();
  const on = settings.platforms;
  return <div className="chips" role="group" aria-label="Mes plateformes">{PLATFORMS.map((p) => <button key={p} aria-pressed={on.includes(p)} onClick={() => void save({ platforms: on.includes(p) ? on.filter((x) => x !== p) : [...on, p] })}>{p}</button>)}</div>;
}
