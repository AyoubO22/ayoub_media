// Où j'en suis dans une série ou un anime, et ce qui sort.
import type { Item, Kind, Status } from "./types.ts";

/** t : date de sortie en ms, null si elle n'est pas annoncée */
export interface Episode { s: number; n: number; name: string; t: number | null }
export interface Sequel { id: string; title: string; status: "encours" | "annonce" | "fini"; year?: number }
export interface Schedule { ref: string; checked: number; ended: boolean; eps: Episode[]; sequel?: Sequel; /** titres français déjà demandés à TheTVDB */ fr?: boolean; /** numéro TVmaze déjà trouvé */ tvmaze?: string }
export type Schedules = Record<string, Schedule>;

export const hasEpisodes = (k: Kind) => k === "serie" || k === "anime";
export const watched = (s: Status) => s === "encours" || s === "termine" || s === "pause";
export const out = (e: Episode, now: number) => e.t !== null && e.t <= now;

/** Rang (à partir de 1) d'un épisode dans la liste, 0 s'il est inconnu. */
export const rankOf = (sch: Schedule, season: number | undefined, episode: number | undefined) =>
  episode === undefined ? 0 : sch.eps.findIndex((e) => e.s === (season ?? 1) && e.n === episode) + 1;

export function follow(item: Pick<Item, "status" | "progress" | "finishedAt" | "addedAt">, sch: Schedule, now: number) {
  const aired = sch.eps.filter((e) => out(e, now)).length;
  let seen = Math.min(item.progress ?? 0, sch.eps.length);
  // marquée vue sans compter les épisodes : tout ce qui était sorti ce jour-là est vu
  if (item.status === "termine") {
    const day = new Date(`${(item.finishedAt ?? item.addedAt).slice(0, 10)}T23:59:59`).getTime();
    seen = Math.max(seen, sch.eps.filter((e) => out(e, Math.min(day, now))).length);
  }
  return {
    seen, aired,
    /** sortis et pas encore vus */
    behind: Math.max(0, aired - seen),
    /** le suivant à regarder, sorti ou non */
    next: sch.eps[seen] as Episode | undefined,
    /** la prochaine sortie datée */
    coming: sch.eps.find((e) => e.t !== null && e.t > now),
  };
}

/** Un nouvel épisode vient de sortir et je n'attendais que lui : les séries en retard de longue date ne comptent pas. */
export function justOut(item: Parameters<typeof follow>[0], sch: Schedule, now: number): boolean {
  const { behind, next } = follow(item, sch, now);
  return behind > 0 && Boolean(next?.t) && now - next!.t! < 14 * 86_400_000;
}

/** Une série d'une seule saison se passe du numéro de saison. */
export const code = (e: Episode, sch: Schedule) => (sch.eps[sch.eps.length - 1].s > 1 ? `S${e.s} É${e.n}` : `Épisode ${e.n}`);

/** L'épisode à regarder ensuite : son numéro, son rang dans la liste et son nom ; `null` s'il n'y en a plus de sorti. */
export function upNext(item: Item, sch: Schedule | undefined, now: number): { label: string; rank: number; n?: number; s?: number } | null {
  if (item.kind === "film") return { label: "", rank: 0 };
  if (!sch?.eps.length) { const n = (item.progress ?? 0) + 1; return item.total && n > item.total ? null : { label: `Épisode ${n}`, rank: n, n }; }
  const f = follow(item, sch, now);
  return f.next && out(f.next, now) ? { label: code(f.next, sch), rank: f.seen + 1, n: f.next.n, s: f.next.s } : null;
}
