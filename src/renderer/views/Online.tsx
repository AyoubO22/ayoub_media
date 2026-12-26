import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, X } from "lucide-react";
import type { Item, Online as Found, TorrentioStream } from "../../shared/types.ts";
import { code, follow, out } from "../../shared/episodes.ts";
import { PLATFORMS, brand } from "../../shared/platforms.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Dialog } from "../ui.tsx";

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
  const { run, settings, setAway, go, play } = useStore();
  const next = useNext(item);
  const [found, setFound] = useState<Found | null>(null);
  const [torrentio, setTorrentio] = useState<TorrentioStream[] | null>(null);
  const [torrentioBusy, setTorrentioBusy] = useState(false);
  const [torrentioError, setTorrentioError] = useState("");
  useEffect(() => { let on = true; void run(api.whereToWatch(item.id, next?.n)).then((r) => { if (on) r ? setFound(r) : onClose(); }); return () => { on = false; }; }, []);
  const visit = async (url: string) => {
    // avant d'ouvrir : le navigateur prend la main tout de suite
    if (next) setAway({ item: item.id, title: item.title, label: next.label, rank: next.rank });
    await run(api.openUrl(url));
    onClose();
  };
  const mine = settings.platforms.map(brand);
  const findTorrentio = async () => {
    setTorrentioBusy(true);
    setTorrentioError("");
    try {
      const streams = await run(api.torrentioStreams(item.id, next?.n));
      setTorrentio(streams ?? []);
      if (!streams?.length) setTorrentioError("Aucun flux HTTP lisible. Un manifest Debrid configuré est généralement nécessaire pour lire depuis l'app.");
    } catch (e) {
      setTorrentioError((e as Error).message);
    } finally { setTorrentioBusy(false); }
  };
  const playTorrentio = (stream: TorrentioStream) => {
    if (!stream.url) return;
    play({ item: item.id, file: "torrentio", remoteUrl: stream.url, remoteHls: /mpegurl|\.m3u8(?:$|\?)/i.test(stream.url), remoteFile: { id: "torrentio", path: "torrentio.mp4", label: stream.title || stream.name || "Torrentio" } });
    onClose();
  };
  return (
    <Dialog title="Regarder en ligne" onClose={onClose}>
      <p className="hint">{item.title}{next?.label ? `, ${next.label.toLowerCase()}` : ""}. S'ouvre dans ton navigateur.</p>
      {!found ? <p>Recherche des plateformes…</p> : <>
        {found.places.some((p) => p.maybe) && <p>{found.failed ? "Les catalogues ne répondent pas. Vérifie ta connexion." : item.kind === "anime" || settings.tmdbKey ? "Aucune plateforme connue pour ce titre." : "Avec une clé TMDB, l'app sait quelles plateformes l'ont dans ton pays."} En attendant, tu peux le chercher ici :</p>}
        {found.places.length ? <ul className="places">{found.places.map((p) => (
          <li key={p.site}><button onClick={() => void visit(p.url)}><b>{p.site}</b><small>{[p.free && "gratuit", p.paid && "location ou achat", p.episode ? `droit à l'épisode ${p.episode}` : p.via === "recherche" ? "ouvre sa recherche" : p.via === "liste" ? "voir sur TMDB" : "ouvre la page du titre", mine.includes(brand(p.site)) && "ta plateforme"].filter(Boolean).join(", ")}</small><ExternalLink size={15} /></button></li>
        ))}</ul> : <p>Aucune plateforme connue pour ce titre.</p>}
        {(item.kind === "film" || item.kind === "serie") && <section>
          <h3>Torrentio</h3>
          {!torrentio && <button className="primary" disabled={torrentioBusy} onClick={() => void findTorrentio()}>{torrentioBusy ? "Recherche des flux…" : "Chercher un flux Torrentio"}</button>}
          {torrentioError && <p className="hint">{torrentioError}</p>}
          {torrentio && torrentio.length > 0 && <ul className="places">{torrentio.map((s, n) => <li key={`${s.url}-${n}`}><button onClick={() => playTorrentio(s)}><b>{s.name || "Torrentio"}</b><small>{s.title || "Flux vidéo HTTP"}</small><ExternalLink size={15} /></button></li>)}</ul>}
          <p className="hint">Utilise uniquement des contenus pour lesquels tu disposes des droits nécessaires.</p>
        </section>}
        <div className="row"><button className="link" onClick={() => { onClose(); go("reglages"); }}>Choisir mes plateformes</button><button className="link" onClick={() => void visit(found.all)}>Comparer sur JustWatch</button></div>
        <p className="hint">Un abonnement est souvent nécessaire. La VOSTFR se choisit sur la plateforme.</p>
      </>}
    </Dialog>
  );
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
