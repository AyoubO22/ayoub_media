// La bande-annonce : la vraie quand un catalogue la connaît, sinon une recherche YouTube toute prête.
import type { Item, Settings } from "../shared/types.ts";
import { anilistTrailer, bestMatch, search, tmdbTrailer } from "./catalogs.ts";

export const youtube = (id: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
export const trailerSearch = (i: Pick<Item, "title" | "year">) => `https://www.youtube.com/results?search_query=${encodeURIComponent([i.title, i.year, "bande-annonce"].filter(Boolean).join(" "))}`;

export async function trailerOf(i: Item, k: Settings): Promise<string> {
  let id: string | undefined;
  try {
    if (i.kind === "anime") { if (i.source?.catalog === "anilist") id = await anilistTrailer(i.source.id); }
    else if (k.tmdbKey) {
      const kind = i.kind === "serie" ? "tv" as const : "movie" as const;
      const known = i.source?.catalog === `tmdb-${kind}` ? i.source.id : bestMatch(await search(i.kind, i.title, k), i.title, i.year)?.id;
      if (known) id = await tmdbTrailer(kind, known, k.tmdbKey);
    }
  } catch (e) { console.error("[bande-annonce]", (e as Error).message); }
  return id ? youtube(id) : trailerSearch(i);
}
