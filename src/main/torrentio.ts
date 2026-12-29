import type { Item, TorrentioStream } from "../shared/types.ts";
import { getJson } from "./http.ts";
import { tmdbImdb } from "./catalogs.ts";

export const TORRENTIO_MANIFEST = "https://torrentio.strem.fun/manifest.json";

function manifestRoot(manifestUrl: string): string {
  const u = new URL(manifestUrl || TORRENTIO_MANIFEST);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Le manifest Torrentio doit commencer par http:// ou https://.");
  const path = u.pathname.replace(/\/manifest\.json\/?$/, "");
  return `${u.origin}${path}`;
}

function streamId(item: Item, imdb: string, episode?: number, wanted?: number): string {
  if (item.kind !== "serie") return imdb;
  const file = item.files.find((f) => f.episode === episode) ?? item.files.find((f) => f.episode !== undefined);
  const season = wanted ?? file?.season ?? 1;
  return `${imdb}:${season}:${episode ?? file?.episode ?? (item.progress ?? 0) + 1}`;
}

/** Résout une fiche Ayoub Media vers l'identifiant IMDb attendu par Torrentio. */
export async function torrentioId(item: Item, tmdbKey: string): Promise<string | undefined> {
  if (item.source?.id.startsWith("tt")) return item.source.id;
  if (!tmdbKey) return undefined;
  const kind = item.kind === "film" ? "movie" : item.kind === "serie" ? "tv" : undefined;
  if (!kind) return undefined;
  const sourceId = item.source?.catalog === `tmdb-${kind}` ? item.source.id : undefined;
  if (sourceId) return tmdbImdb(kind, sourceId, tmdbKey);
  return undefined;
}

export async function torrentioStreams(item: Item, manifestUrl: string, tmdbKey: string, episode?: number, season?: number): Promise<TorrentioStream[]> {
  if (item.kind !== "film" && item.kind !== "serie") throw new Error("Torrentio est disponible pour les films et séries avec un identifiant IMDb.");
  const imdb = await torrentioId(item, tmdbKey);
  if (!imdb) throw new Error("Cette fiche n'a pas d'identifiant IMDb. Ajoute-la depuis TMDB pour utiliser Torrentio.");
  const type = item.kind === "film" ? "movie" : "series";
  const url = `${manifestRoot(manifestUrl)}/stream/${type}/${encodeURIComponent(streamId(item, imdb, episode, season))}.json`;
  const data = await getJson<{ streams?: TorrentioStream[] }>(url);
  return (data.streams ?? []).filter((s) => /^https?:\/\//i.test(s.url ?? "") || /^[a-f\d]{40}$/i.test(s.infoHash ?? ""));
}
