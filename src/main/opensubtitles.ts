// Sous-titres d'OpenSubtitles pour une vidéo de l'utilisateur : d'abord par l'empreinte du fichier, sinon par titre vérifié.
import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { norm } from "../shared/kinds.ts";
import type { Item, MediaFile } from "../shared/types.ts";
import { getJson, request } from "./http.ts";

const API = "https://api.opensubtitles.com/api/v1";
const DAY = 86_400_000;
export interface Wanted { titles: string[]; year?: number; tmdb?: string; film: boolean; season?: number; episode?: number; hash?: string; last?: boolean; part?: boolean }

/** Empreinte d'OpenSubtitles : taille du fichier + somme des premiers et derniers 64 Ko, par mots de 8 octets. */
export async function movieHash(file: string): Promise<string | undefined> {
  const { size } = await stat(file), part = 65_536;
  if (size < part * 2) return;
  const f = await open(file, "r");
  try {
    let sum = BigInt(size);
    for (const at of [0, size - part]) {
      const b = Buffer.alloc(part);
      if ((await f.read(b, 0, part, at)).bytesRead !== part) return;
      for (let i = 0; i < part; i += 8) sum = (sum + b.readBigUInt64LE(i)) & 0xffff_ffff_ffff_ffffn;
    }
    return sum.toString(16).padStart(16, "0");
  } finally { await f.close(); }
}

const SEASON = /[\s:,-]*(?:\b(?:season|saison)\s+(\d+)|\b(\d+)(?:st|nd|rd|th)\s+season|\b(?:the\s+)?final\s+season)\b(.*)$/i;
/** Les catalogues d'anime font une fiche par saison : « Titre Season 2 » → « Titre », saison 2. */
export function wanted(item: Item, media: MediaFile): Wanted {
  const film = item.kind === "film" || (item.kind === "anime" && media.episode === undefined && (item.total ?? 1) === 1);
  const all = [item.title, item.originalTitle].filter((t): t is string => Boolean(t));
  const m = all.map((t) => SEASON.exec(t)).find(Boolean);
  const n = m && (m[1] ?? m[2]);
  const tmdb = item.source?.catalog === (film ? "tmdb-movie" : "tmdb-tv") ? item.source.id : undefined;
  return { titles: [...new Set(all.map((t) => (film ? t : t.replace(SEASON, "").trim() || t)))], year: Number(item.year) || undefined, tmdb, film, season: film ? undefined : n ? Number(n) : media.season, episode: film ? undefined : media.episode,
    last: !film && Boolean(m) && !n && media.season === undefined,
    // « Season 3 Part 2 » repart à l'épisode 1 : impossible de savoir lequel c'est dans la saison
    part: !film && media.season === undefined && /\b(?:part|partie|cour)\s*(?:[2-9]|II+)\b/i.test(m?.[3] ?? "") };
}
const num = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v));
/** Le meilleur résultat qui correspond vraiment ; aucun plutôt qu'un sous-titre d'une autre œuvre. */
export function choose(results: any[], w: Wanted): number | undefined {
  const names = w.titles.map(norm);
  const good = results.map((r) => r?.attributes ?? {}).filter((a) => {
    const d = a.feature_details ?? {};
    if (!a.files?.[0]?.file_id || a.machine_translated || a.ai_translated || a.foreign_parts_only) return false;
    if (a.moviehash_match) return true;
    const movie = String(d.feature_type).toLowerCase() === "movie";
    if (movie !== w.film) return false;
    if (!w.film && (num(d.episode_number) !== w.episode || (num(d.season_number) ?? 1) !== (w.season ?? 1))) return false;
    if (w.tmdb && String(w.film ? d.tmdb_id : d.parent_tmdb_id) === w.tmdb) return true;
    if (w.film && w.year && num(d.year) && Math.abs(num(d.year)! - w.year) > 1) return false;
    return (w.film ? [d.title, d.movie_name?.replace(/^\d{4}\s*-\s*/, "")] : [d.parent_title]).some((t) => t && names.includes(norm(String(t))));
  });
  const score = (a: any) => (a.moviehash_match ? 1e12 : 0) + (a.from_trusted ? 1e9 : 0) + (Number(a.download_count) || 0);
  return good.sort((a, b) => score(b) - score(a))[0]?.files[0].file_id;
}
const call = async (what: string, key: string, init: RequestInit = {}) => {
  try { return await getJson(`${API}/${what}`, { ...init, headers: { Accept: "application/json", "Content-Type": "application/json", "Api-Key": key } }); } catch (e) {
    if (/répondu 406/.test((e as Error).message)) throw new Error("Tu as atteint la limite de téléchargements OpenSubtitles. Réessaie demain.");
    throw e;
  }
};
/** OpenSubtitles demande des paramètres en minuscules et triés. */
const search = (key: string, p: Record<string, string | number | undefined>) =>
  call(`subtitles?${new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v).toLowerCase()]).sort(([a], [b]) => (a < b ? -1 : 1)))}`, key).then((r) => (r.data ?? []) as any[]);

/** Saison et numéro tels qu'OpenSubtitles les range : « Final Season » est la dernière, et une saison 2 peut commencer à l'épisode 25. */
export function relocate(features: any[], w: Wanted): Wanted | undefined {
  const names = w.titles.map(norm);
  const same = features.map((f) => f?.attributes ?? {}).filter((a) => a.seasons?.some((s: any) => s.episodes?.length) && ((w.tmdb && String(a.tmdb_id) === w.tmdb) || names.includes(norm(String(a.title ?? "")))));
  if (same.length !== 1 || w.episode === undefined) return; // deux séries du même nom : on ne devine pas
  const seasons = same[0].seasons.filter((s: any) => s.season_number > 0 && s.episodes?.length);
  const season = w.last ? Math.max(...seasons.map((s: any) => s.season_number)) : w.season;
  const list: number[] = (seasons.find((s: any) => s.season_number === season)?.episodes ?? []).map((e: any) => Number(e.episode_number)).sort((a: number, b: number) => a - b);
  const episode = list.includes(w.episode) ? w.episode : list[0] > w.episode ? list[w.episode - 1] : undefined;
  return episode === undefined ? undefined : { ...w, titles: [same[0].title], season, episode, last: false };
}
async function byTitle(w: Wanted, lang: string, key: string): Promise<number | undefined> {
  // sans numéro d'épisode, impossible de savoir lequel prendre
  if (w.part || (!w.film && w.episode === undefined)) return;
  let id: number | undefined;
  if (!w.last) {
    const place = { languages: lang, season_number: w.season, episode_number: w.episode };
    if (w.tmdb) id = choose(await search(key, { ...place, [w.film ? "tmdb_id" : "parent_tmdb_id"]: w.tmdb }), w);
    for (const t of w.titles) if (!id) id = choose(await search(key, { ...place, query: t.replace(/'/g, " ") }), w);
  }
  if (id || w.film || (!w.last && (w.season ?? 1) < 2)) return id;
  for (const t of w.titles) {
    const found = relocate((await call(`features?${new URLSearchParams({ query: t.toLowerCase(), type: "tvshow" })}`, key)).data ?? [], w);
    if (found) return w.last || found.episode !== w.episode ? byTitle({ ...found, season: found.season === 1 ? undefined : found.season }, lang, key) : undefined;
  }
}

/** Le sous-titre gardé, ou trouvé en ligne. `null` : rien qui corresponde, retenu un jour sauf si `again`. */
async function keep(identity: string, find: () => Promise<number | undefined>, key: string, cache: string, again: boolean): Promise<string | null> {
  const dir = path.join(cache, "opensubtitles"), base = path.join(dir, createHash("sha1").update(identity).digest("hex")), kept = `${base}.srt`, none = `${base}.rien`;
  if (await stat(kept).then(() => true, () => false)) return kept;
  if (!again && Date.now() - Number(await readFile(none, "utf8").catch(() => 0)) < DAY) return null;
  if (!key.trim()) throw new Error("Ajoute ta clé OpenSubtitles dans les Réglages.");
  await mkdir(dir, { recursive: true });
  const id = await find();
  if (!id) { await writeFile(none, String(Date.now())); return null; }
  const d = await call("download", key, { method: "POST", body: JSON.stringify({ file_id: id, sub_format: "srt" }) });
  if (!/^https:\/\//i.test(d.link ?? "")) throw new Error("OpenSubtitles n'a pas donné de fichier à télécharger.");
  const raw = Buffer.from(await (await request(d.link)).arrayBuffer()); // un autre serveur : sans la clé
  if (raw.length > 5_000_000 || !raw.includes("-->")) throw new Error("Le sous-titre reçu est illisible.");
  await writeFile(`${kept}.tmp`, raw);
  await rename(`${kept}.tmp`, kept);
  return kept;
}

export async function findSubtitle(file: string, item: Item, media: MediaFile, lang: string, key: string, cache: string, again = false): Promise<string | null> {
  return keep(`${file}|${(await stat(file)).size}|${lang}`, async () => {
    const w = wanted(item, media);
    w.hash = await movieHash(file);
    const id = w.hash ? choose((await search(key, { languages: lang, moviehash: w.hash })).filter((r) => r?.attributes?.moviehash_match), w) : undefined;
    return id ?? byTitle(w, lang, key);
  }, key, cache, again);
}

/** Recherche pour un flux distant (ani-cli) : aucun fichier local n'est disponible pour calculer l'empreinte. */
export function findSubtitleByTitle(item: Item, media: MediaFile, lang: string, key: string, cache: string, again = false): Promise<string | null> {
  return keep(JSON.stringify({ item: item.id, title: item.title, originalTitle: item.originalTitle, year: item.year, season: media.season, episode: media.episode, lang }), () => byTitle(wanted(item, media), lang, key), key, cache, again);
}
