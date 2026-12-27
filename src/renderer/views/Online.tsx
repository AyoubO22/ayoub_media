import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ExternalLink, X } from "lucide-react";
import type { Item, Online as Found, Scan, ScanFound } from "../../shared/types.ts";
import { code, follow, out } from "../../shared/episodes.ts";
import { PLATFORMS, brand } from "../../shared/platforms.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Dialog } from "../ui.tsx";
import { showPane } from "./Prefs.tsx";

/** L'épisode à regarder ensuite : son numéro, son rang dans la liste et son nom. */
function useNext(item: Item) {
  const { schedule } = useStore();
  if (item.kind === "film") return { label: "", rank: 0, n: undefined };
  const s = schedule(item), now = Date.now();
  if (!s?.eps.length) { const n = (item.progress ?? 0) + 1; return item.total && n > item.total ? null : { label: `Épisode ${n}`, rank: n, n }; }
  const f = follow(item, s, now);
  return f.next && out(f.next, now) ? { label: code(f.next, s), rank: f.seen + 1, n: f.next.n } : null;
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
  const mine = settings.platforms.map(brand);
  return (
    <Dialog title="Regarder en ligne" onClose={onClose}>
      <p className="hint">{item.title}{next?.label ? `, ${next.label.toLowerCase()}` : ""}. S'ouvre dans ton navigateur.</p>
      {!found ? <p>Recherche des plateformes…</p> : <>
        {found.places.some((p) => p.maybe) && <p>{found.failed ? "Les catalogues ne répondent pas. Vérifie ta connexion." : item.kind === "anime" || settings.tmdbKey ? "Aucune plateforme connue pour ce titre." : "Avec une clé TMDB, l'app sait quelles plateformes l'ont dans ton pays."} En attendant, tu peux le chercher ici :</p>}
        {found.places.length ? <ul className="places">{found.places.map((p) => (
          <li key={p.site}><button onClick={() => void visit(p.url)}><b>{p.site}</b><small>{[p.free && "gratuit", p.paid && "location ou achat", p.episode ? `droit à l'épisode ${p.episode}` : p.via === "recherche" ? "ouvre sa recherche" : p.via === "liste" ? "voir sur TMDB" : "ouvre la page du titre", mine.includes(brand(p.site)) && "ta plateforme"].filter(Boolean).join(", ")}</small><ExternalLink size={15} /></button></li>
        ))}</ul> : <p>Aucune plateforme connue pour ce titre.</p>}
        <div className="row"><button className="link" onClick={() => { onClose(); showPane("ligne"); go("reglages"); }}>Choisir mes plateformes</button><button className="link" onClick={() => void visit(found.all)}>Comparer sur JustWatch</button></div>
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
    const result = await run(api.torrentioStreams(item.id, next?.n));
    setBusy(false);
    if (result) setStreams(result);
    else setError("Impossible de récupérer les flux Torrentio.");
    if (result && !result.length) setError("Aucun flux disponible pour ce titre.");
  };
  const start = (stream: NonNullable<typeof streams>[number]) => {
    if (!stream.url) return;
    play({ item: item.id, file: "torrentio", remoteUrl: stream.url, remoteHls: /mpegurl|\.m3u8(?:$|\?)/i.test(stream.url), remoteFile: { id: "torrentio", path: "torrentio.mp4", label: stream.title || stream.name || "Torrentio", ...(item.kind === "serie" ? { season: item.files.find((f) => f.episode === next?.n)?.season ?? item.files.find((f) => f.episode !== undefined)?.season ?? 1, episode: next?.n } : {}) } });
    onClose();
  };
  return <Dialog title="Streaming" onClose={onClose}>
    <p className="hint">{item.title}{next?.label ? `, ${next.label.toLowerCase()}` : ""}. Les flux sont fournis par Torrentio.</p>
    {!streams && <button className="primary" disabled={busy} onClick={() => void search()}>{busy ? "Recherche des flux…" : "Chercher les flux"}</button>}
    {error && <p className="hint">{error}</p>}
    {streams && streams.length > 0 && <ul className="places">{streams.map((s, n) => <li key={`${s.url}-${n}`}><button onClick={() => start(s)}><b>{s.name || "Torrentio"}</b><small>{s.title || "Flux vidéo"}</small><ExternalLink size={15} /></button></li>)}</ul>}
    <p className="hint">Utilise uniquement des contenus pour lesquels tu disposes des droits nécessaires.</p>
  </Dialog>;
}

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
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim()) void search([q.trim()]); }}><input type="search" aria-label="Titre à chercher" value={q} onChange={(e) => setQ(e.target.value)} /><button disabled={busy || !q.trim()}>Chercher</button></form>
    {busy && <p className="hint" role="status">Recherche dans les sources françaises. La première fois, ça peut prendre une vingtaine de secondes.</p>}
    {found && !found.length && <p>Aucune source n'a ce titre. Essaie un titre plus court, ou en anglais.</p>}
    {found && found.length > 0 && <ul className="places">{found.map((f) => <li key={f.manga}><button disabled={opening} onClick={async () => { if (await open({ source: f.source, manga: f.manga, title: f.title })) onClose(); }}><b>{f.title}</b><small>{f.source}, {f.count > 1 ? `${f.count} chapitres ou tomes` : "1 chapitre"}</small><BookOpen size={15} /></button></li>)}</ul>}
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
  return <div className="back" role="alertdialog" aria-label="Retour du navigateur"><span><b>{away.title}</b>{away.label ? `${away.label} vu ?` : "Vu ?"}</span><button className="primary" onClick={yes}><Check size={15} /> Vu</button><button onClick={() => setAway(null)}><X size={15} /> Pas encore</button></div>;
}

export function Platforms() {
  const { settings, save } = useStore();
  const on = settings.platforms;
  return <div className="chips" role="group" aria-label="Mes plateformes">{PLATFORMS.map((p) => <button key={p} aria-pressed={on.includes(p)} onClick={() => void save({ platforms: on.includes(p) ? on.filter((x) => x !== p) : [...on, p] })}>{p}</button>)}</div>;
}
