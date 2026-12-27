import { useState } from "react";
import { Check, ChevronRight, Circle, Plus, RefreshCw } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { code, follow, hasEpisodes, out, watched, type Episode, type Schedule } from "../../shared/episodes.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Line, Tile } from "../ui.tsx";

const DAY = 86_400_000;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** « aujourd'hui à 18:30 », « demain », « jeudi 7 janvier » ; en court, « jeu. 7 janv. » */
function when(t: number, short = false): string {
  const d = Math.round((midnight(t) - midnight(Date.now())) / DAY), date = new Date(t);
  if (d === 0) return `aujourd'hui à ${date.toLocaleTimeString("fr", { hour: "2-digit", minute: "2-digit" })}`;
  if (d === 1) return "demain";
  if (d === -1) return "hier";
  if (short && d < 0) return `le ${date.toLocaleDateString("fr", { day: "numeric", month: "short", year: d < -300 ? "numeric" : undefined })}`;
  if (short) return date.toLocaleDateString("fr", { weekday: Math.abs(d) < 14 ? "short" : undefined, day: "numeric", month: "short", year: Math.abs(d) > 300 ? "numeric" : undefined });
  return date.toLocaleDateString("fr", { weekday: Math.abs(d) < 14 ? "long" : undefined, day: "numeric", month: "long", year: Math.abs(d) > 300 ? "numeric" : undefined });
}
const full = (e: Episode, s: Schedule) => `${code(e, s)}${e.name ? ` : ${e.name}` : ""}`;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr")} ${n > 1 ? many : one}`;
const SEQUEL = { encours: "en cours de diffusion", annonce: "annoncée", fini: "déjà sortie" };

export function Episodes({ item }: { item: Item }) {
  const { schedule, run, items, open, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<number | null>(null);
  if (!hasEpisodes(item.kind)) return null;
  const s = schedule(item);
  const check = async () => { setBusy(true); await run(api.episodesCheck(item.id)); setBusy(false); };
  const refresh = <button className="icon" disabled={busy} aria-label="Vérifier les sorties" title="Vérifier les sorties" onClick={() => void check()}><RefreshCw size={15} /></button>;
  if (!s?.eps.length && !s?.sequel) return <section className="eps"><div className="split"><h2>Épisodes</h2>{refresh}</div><p className="hint">{busy ? "Recherche du calendrier…" : "Pas de calendrier pour cette fiche."}</p></section>;
  const now = Date.now();
  const f = follow(item, s, now);
  const set = (n: number) => void run(api.seen(item.id, n));
  const seasons = [...Map.groupBy(s.eps.map((e, k) => ({ e, rank: k + 1 })), (x) => x.e.s)];
  const current = shown ?? f.next?.s ?? 0;
  const have = s.sequel && items.find((i) => i.kind === "anime" && i.source?.id === s.sequel!.id);
  const ready = Boolean(f.next && out(f.next, now));
  const notes = [f.behind > 1 && `${plural(f.behind, "épisode", "épisodes")} à rattraper`, f.coming ? `${full(f.coming, s)} sort ${when(f.coming.t!)}` : s.ended ? !ready && "Diffusion terminée" : "Prochaine sortie pas encore datée"].filter(Boolean);
  return (
    <section className="eps">
      <div className="split"><h2>Épisodes</h2>{refresh}</div>
      {s.eps.length > 0 && <>
        <div className="next">
          <span><b>{ready ? full(f.next!, s) : s.ended ? "Tout est vu." : "Tu es à jour."}</b>{notes.map((t) => <small key={String(t)}>{t}.</small>)}</span>
          {ready && <button onClick={() => set(f.seen + 1)}><Check size={16} /> Vu</button>}
        </div>
        <div className="rows seasons">{seasons.map(([n, list]) => (
          <details key={n} open={n === current} onToggle={(e) => { if (e.currentTarget.open && n !== current) setShown(n); else if (!e.currentTarget.open && n === current) setShown(-1); }}>
            <summary><ChevronRight size={14} /><span>{seasons.length > 1 ? `Saison ${n}` : "Tous les épisodes"}</span><small>{list.filter((x) => x.rank <= f.seen).length} sur {list.length}</small></summary>
            {n === current && <Season list={list} seen={f.seen} now={now} set={set} />}
          </details>
        ))}</div>
      </>}
      {s.sequel && <div className="next"><span><b>{s.sequel.title}</b><small>Suite {SEQUEL[s.sequel.status]}{s.sequel.year ? ` (${s.sequel.year})` : ""}</small></span>
        {have ? <button onClick={() => open(have.id)}>Voir</button> : <button disabled={busy} onClick={async () => { setBusy(true); const r = await run(api.addSequel(item.id)); setBusy(false); if (r) toast(`« ${r.title} » est dans ta liste.`); }}><Plus size={16} /> Ajouter</button>}</div>}
    </section>
  );
}
/** Une saison. Très longue, elle ne montre d'abord que les épisodes autour du prochain. */
function Season({ list, seen, now, set }: { list: { e: Episode; rank: number }[]; seen: number; now: number; set(n: number): void }) {
  const [all, setAll] = useState(false);
  const long = list.length > 16, at = list.findIndex((x) => x.rank > seen), from = Math.max(0, Math.min((at < 0 ? list.length : at) - 3, list.length - 10));
  const titled = list.some((x) => x.e.name);
  return <><ol>{(long && !all ? list.slice(from, from + 10) : list).map(({ e, rank }) => {
    const done = rank <= seen, ready = out(e, now);
    return <li key={rank}><button aria-pressed={done} disabled={!ready && !done} title={done ? "Revenir avant cet épisode" : "J'ai vu jusqu'ici"} onClick={() => set(done ? rank - 1 : rank)}>{done ? <Check size={16} /> : <Circle size={16} />}{titled && <i>{e.n}</i>}<span>{e.name || `Épisode ${e.n}`}</span>{!ready && <small>{e.t ? when(e.t, true) : "Pas de date"}</small>}</button></li>;
  })}</ol>{long && <button className="link more" onClick={() => setAll(!all)}>{all ? "Réduire la liste" : `Voir les ${list.length} épisodes`}</button>}</>;
}

/** Accueil : ce qui est sorti et que je n'ai pas vu, puis ce qui arrive. */
export function News() {
  const { items, schedule, open } = useStore();
  const now = Date.now();
  const mine = items.flatMap((item) => { const s = watched(item.status) && item.status !== "pause" ? schedule(item) : undefined; return s ? [{ item, s, f: follow(item, s, now) }] : []; });
  // une vieille série en retard de 80 épisodes n'est pas une nouveauté : seulement les sorties des 30 derniers jours
  const fresh = mine.flatMap((x) => { const l = x.s.eps.slice(x.f.seen).filter((e) => out(e, now) && e.t! > now - 30 * DAY); return l.length ? [{ ...x, e: l[l.length - 1], n: l.length }] : []; }).sort((a, b) => b.e.t! - a.e.t!);
  const soon = mine.flatMap((x) => (x.f.coming && x.f.coming.t! < now + 30 * DAY ? [{ ...x, e: x.f.coming }] : [])).sort((a, b) => a.e.t! - b.e.t!).slice(0, 12);
  const next = mine.filter((x) => x.s.sequel && x.s.sequel.status !== "fini" && !items.some((i) => i.kind === "anime" && i.source?.id === x.s.sequel!.id));
  const row = (item: Item, title: string, text: string) => <Line key={item.id + title} onClick={() => open(item.id)} icon={<Tile item={item} />} title={title} text={text} />;
  return <>
    <Few title="Nouveaux épisodes" list={fresh.map((x) => row(x.item, x.item.title, x.n > 1 ? `${x.n} épisodes, le dernier ${when(x.e.t!, true)}` : `${code(x.e, x.s)}, sorti ${when(x.e.t!, true)}`))} />
    <Few title="Bientôt" list={[...soon.map((x) => row(x.item, x.item.title, `${code(x.e, x.s)}, ${when(x.e.t!, true)}`)), ...next.map((x) => row(x.item, x.s.sequel!.title, `Suite ${SEQUEL[x.s.sequel!.status]}`))]} />
  </>;
}
/** Les cinq premières lignes, le reste à la demande. */
function Few({ title, list }: { title: string; list: React.ReactNode[] }) {
  const [all, setAll] = useState(false), long = list.length > 6;
  if (!list.length) return null;
  return <section><div className="split"><h2>{title}</h2>{long && <button className="link" aria-label={all ? `Réduire ${title}` : `Tout voir dans ${title}`} onClick={() => setAll(!all)}>{all ? "Réduire" : "Tout voir"}</button>}</div><ul className="lines news">{long && !all ? list.slice(0, 5) : list}</ul></section>;
}
