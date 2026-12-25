import { useState } from "react";
import { Check, Circle, Plus, RefreshCw } from "lucide-react";
import type { Item } from "../../shared/types.ts";
import { code, follow, hasEpisodes, out, watched, type Episode, type Schedule } from "../../shared/episodes.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover } from "../ui.tsx";

const DAY = 86_400_000;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** « aujourd'hui à 18:30 », « demain », « jeudi 7 janvier » */
function when(t: number): string {
  const d = Math.round((midnight(t) - midnight(Date.now())) / DAY), date = new Date(t);
  if (d === 0) return `aujourd'hui à ${date.toLocaleTimeString("fr", { hour: "2-digit", minute: "2-digit" })}`;
  if (d === 1) return "demain";
  if (d === -1) return "hier";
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
  if (!s?.eps.length && !s?.sequel) return <section className="eps"><div className="ep-now"><h2>Épisodes</h2>{refresh}</div><p>{busy ? "Recherche du calendrier…" : "Pas de calendrier d'épisodes pour cette fiche. Tu peux noter ton avancement plus haut."}</p></section>;
  const now = Date.now();
  const f = follow(item, s, now);
  const set = (n: number) => void run(api.seen(item.id, n));
  const seasons = [...Map.groupBy(s.eps.map((e, k) => ({ e, rank: k + 1 })), (x) => x.e.s)];
  const current = shown ?? f.next?.s ?? 0;
  const have = s.sequel && items.find((i) => i.kind === "anime" && i.source?.id === s.sequel!.id);
  return (
    <section className="eps">
      <div className="ep-now"><h2>Épisodes</h2>{refresh}</div>
      {s.eps.length > 0 && <>
        <div className="ep-now">
          {f.next && out(f.next, now) ? <><span><small>À voir</small><b>{full(f.next, s)}</b></span><button className="primary" onClick={() => set(f.seen + 1)}><Check size={16} /> Vu</button></>
            : <b>{s.ended ? "Tout est vu." : "Tu es à jour."}</b>}
        </div>
        <p>{[f.behind > 1 && `${plural(f.behind, "épisode", "épisodes")} à rattraper`, f.coming ? `${full(f.coming, s)} sort ${when(f.coming.t!)}` : s.ended ? "diffusion terminée" : "prochaine sortie pas encore datée"].filter(Boolean).join(". ").replace(/^./, (c) => c.toUpperCase())}.</p>
        {seasons.map(([n, list]) => (
          <details key={n} open={n === current} onToggle={(e) => { if (e.currentTarget.open && n !== current) setShown(n); else if (!e.currentTarget.open && n === current) setShown(-1); }}>
            <summary>{seasons.length > 1 ? `Saison ${n}` : "Tous les épisodes"}<small>{list.filter((x) => x.rank <= f.seen).length} sur {list.length}</small></summary>
            {n === current && <ol>{list.map(({ e, rank }) => {
              const seen = rank <= f.seen, ready = out(e, now);
              return <li key={rank}><button aria-pressed={seen} disabled={!ready && !seen} title={seen ? "Revenir avant cet épisode" : "J'ai vu jusqu'ici"} onClick={() => set(seen ? rank - 1 : rank)}>{seen ? <Check size={16} /> : <Circle size={16} />}<small>{e.n}</small><span>{e.name || `Épisode ${e.n}`}</span><small>{!ready ? (e.t ? when(e.t) : "pas de date") : ""}</small></button></li>;
            })}</ol>}
          </details>
        ))}
      </>}
      {s.sequel && <div className="ep-now"><span><small>Suite {SEQUEL[s.sequel.status]}{s.sequel.year ? ` (${s.sequel.year})` : ""}</small><b>{s.sequel.title}</b></span>
        {have ? <button onClick={() => open(have.id)}>Voir</button> : <button disabled={busy} onClick={async () => { setBusy(true); const r = await run(api.addSequel(item.id)); setBusy(false); if (r) toast(`« ${r.title} » est dans ta liste.`); }}><Plus size={15} /> Ajouter</button>}</div>}
    </section>
  );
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
  const row = (item: Item, title: string, text: string) => <li key={item.id + title}><button onClick={() => open(item.id)}><Cover item={item} /><span><b>{title}</b><small>{text}</small></span></button></li>;
  return <>
    {fresh.length > 0 && <section><h2>Nouveaux épisodes</h2><ul className="news">{fresh.map((x) => row(x.item, x.item.title, x.n > 1 ? `${x.n} épisodes, le dernier ${when(x.e.t!)}` : `${full(x.e, x.s)}, sorti ${when(x.e.t!)}`))}</ul></section>}
    {soon.length + next.length > 0 && <section><h2>Bientôt</h2><ul className="news">{soon.map((x) => row(x.item, x.item.title, `${full(x.e, x.s)}, ${when(x.e.t!)}`))}{next.map((x) => row(x.item, x.s.sequel!.title, `Suite ${SEQUEL[x.s.sequel!.status]}`))}</ul></section>}
  </>;
}
