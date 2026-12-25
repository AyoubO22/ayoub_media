// Où regarder en ligne : seulement les plateformes officielles, d'après AniList et TMDB (données JustWatch).
import type { Item, Kind, Online, Place, Settings } from "../shared/types.ts";
import { brand, PLATFORMS } from "../shared/platforms.ts";
import { anilistStreams, bestMatch, search, tmdbProviders } from "./catalogs.ts";

const tidy = (s: string) => s.replace(/\s+(Standard )?with Ads$/i, "").replace(/\s+(Amazon|Apple TV) Channel$/i, "").trim();
/** « Episode 8 - Titre » → 8 */
export const episodeIn = (title: string) => { const m = /\bepisode\s+(\d+)\b/i.exec(title); return m ? Number(m[1]) : undefined; };
export const justwatch = (title: string, country: string) => `https://www.justwatch.com/${country === "FR" ? "fr/recherche" : country === "BE" ? "be/recherche" : country === "CH" ? "ch/Suche" : "us/search"}?q=${encodeURIComponent(title)}`;

/** Mes plateformes d'abord, puis le gratuit, puis les liens qui mènent droit à l'épisode. */
export function rank(places: Place[], mine: string[]): Place[] {
  const by = new Map<string, Place>();
  for (const p of places) {
    const old = by.get(brand(p.site));
    if (!old) by.set(brand(p.site), p);
    else by.set(brand(p.site), { ...(p.episode && !old.episode ? p : old), free: old.free || p.free });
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
    const p = await tmdbProviders(kind, id, k.tmdbKey, country);
    for (const s of p.included) places.push({ site: tidy(s), url: p.url });
    for (const s of p.free) places.push({ site: tidy(s), url: p.url, free: true });
    for (const s of p.paid) if (!p.included.includes(s)) places.push({ site: tidy(s), url: p.url, paid: true });
  });
  await Promise.all(tries);
  return { places: rank(places.filter((p) => /^https?:\/\//i.test(p.url)), k.platforms.filter((p) => PLATFORMS.includes(p))), all: justwatch(i.title, country), country, failed: failed > 0 && !places.length };
}
