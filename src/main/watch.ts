// Où regarder en ligne : seulement les plateformes officielles, d'après AniList et TMDB (données JustWatch).
import type { Item, Kind, Online, Place, Settings } from "../shared/types.ts";
import { brand, PLATFORMS, searchOn } from "../shared/platforms.ts";
import { anilistStreams, bestMatch, search, tmdbProviders } from "./catalogs.ts";
import { exactPages } from "./exact.ts";

const tidy = (s: string) => s.replace(/\s+(Standard )?with Ads$/i, "").replace(/\s+(Amazon|Apple TV) Channel$/i, "").trim();
/** « Episode 8 - Titre » → 8 */
export const episodeIn = (title: string) => { const m = /\bepisode\s+(\d+)\b/i.exec(title); return m ? Number(m[1]) : undefined; };
export const justwatch = (title: string, country: string) => `https://www.justwatch.com/${country === "FR" ? "fr/recherche" : country === "BE" ? "be/recherche" : country === "CH" ? "ch/Suche" : "us/search"}?q=${encodeURIComponent(title)}`;

/** L'épisode, puis la page du titre, puis une recherche. */
const near = (p: Place) => (p.episode ? 3 : !p.via ? 2 : p.via === "recherche" ? 1 : 0);
/** Mes plateformes d'abord, puis le gratuit, puis les liens qui mènent droit à l'épisode. */
export function rank(places: Place[], mine: string[]): Place[] {
  const by = new Map<string, Place>();
  for (const p of places) {
    const old = by.get(brand(p.site));
    if (!old) by.set(brand(p.site), p);
    else by.set(brand(p.site), { ...(near(p) > near(old) ? p : old), free: old.free || p.free, paid: old.paid && p.paid });
  }
  const want = mine.map(brand), score = (p: Place) => (want.includes(brand(p.site)) ? 4 : 0) + (p.free ? 2 : 0) + (p.episode ? 1 : 0);
  return [...by.values()].sort((a, b) => score(b) - score(a));
}

export async function whereToWatch(i: Item, episode: number | undefined, k: Settings, country: string): Promise<Online> {
  const places: Place[] = [];
  const tries: Promise<void>[] = [];
  let failed = 0;
  const go = (f: () => Promise<void>) => tries.push(f().catch((e) => { failed++; console.error("[en ligne]", (e as Error).message); }));
  if (i.kind === "anime") go(async () => {
    const c = i.source?.catalog;
    const id = c === "anilist" || c === "myanimelist" ? i.source!.id : bestMatch((await search("anime", i.title, k)).filter((r) => r.catalog === "anilist"), i.title, i.year)?.id;
    if (!id) return;
    const m = await anilistStreams(id, c === "myanimelist" ? "idMal" : "id");
    for (const l of m.links) places.push({ site: l.site, url: l.url, free: brand(l.site) === "youtube" });
    for (const e of m.episodes) if (episode !== undefined && episodeIn(e.title) === episode) places.push({ site: e.site, url: e.url, episode });
  });
  if (k.tmdbKey) go(async () => {
    const kind = i.kind === "film" ? "movie" as const : "tv" as const, as: Kind = i.kind === "film" ? "film" : "serie";
    let id = i.source?.catalog === `tmdb-${kind}` ? i.source.id : undefined;
    for (const t of new Set([i.title, i.originalTitle])) if (!id && t) id = bestMatch(await search(as, t, k), t, i.year)?.id;
    if (!id) return;
    const [p, exact] = await Promise.all([tmdbProviders(kind, id, k.tmdbKey, country), exactPages(kind, id, [i.title, i.originalTitle ?? ""]).catch((e) => { console.error("[en ligne]", (e as Error).message); return new Map<string, string>(); })]);
    // TMDB ne donne que sa propre liste : la page exacte si on la connaît, sinon la recherche de la plateforme
    const add = (name: string, more: Partial<Place>) => {
      const site = tidy(name), page = exact.get(brand(site)), find = searchOn(site, i.title);
      places.push({ site, ...(page ? { url: page } : find ? { url: find, via: "recherche" } : { url: p.url, via: "liste" }), ...more });
    };
    for (const s of p.included) add(s, {});
    for (const s of p.free) add(s, { free: true });
    for (const s of p.paid) if (!p.included.includes(s)) add(s, { paid: true });
  });
  await Promise.all(tries);
  // rien de connu : chercher le titre directement sur mes plateformes
  if (!places.length) for (const s of k.platforms.length ? k.platforms : PLATFORMS.filter((s) => i.kind === "anime" || !/^(Crunchyroll|ADN)$/.test(s))) { const url = searchOn(s, i.title); if (url && PLATFORMS.includes(s)) places.push({ site: s, url, via: "recherche", maybe: true }); }
  return { places: rank(places.filter((p) => /^https?:\/\//i.test(p.url)), k.platforms.filter((p) => PLATFORMS.includes(p))), all: justwatch(i.title, country), country, failed: failed > 0 && places.every((p) => p.maybe) };
}
