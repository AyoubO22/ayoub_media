// Comprendre un nom de fichier : titre, année, saison, épisode, tome.
import path from "node:path";
import { extOf } from "../shared/kinds.ts";

const JUNK = /\b(2160p|1080[pi]|720p|576p|480p|uhd|hdr10\+?|x26[45]|h\.?26[45]|hevc|xvid|divx|10 ?bits?|blu-?ray|bd-?rip|br-?rip|bdremux|web-?dl|web-?rip|hd-?tv|hd-?rip|dvd-?rip|vff|vfq|vfi|vostfr|truefrench|subfrench|e-?ac3|dts-?hd|truehd)\b.*$/i;
// mots courants (« Charlotte's Web », « The French Dispatch ») : des étiquettes seulement dans un nom façon release
const MAYBE_JUNK = /\s(4k|hdr|dv|avc|av1|remux|web|dvd|multi|vf2?|vost|vo|french|aac|ac3|dts|atmos|flac|proper|repack|extended|uncut|unrated|imax|remastered|internal|nf|amzn|dsnp)\b.*$/i;
const SEASON_DIR = /^(?:saison|season|series|s)[ ._-]*(\d{1,2})$/i;

function tidy(s: string): string {
  return s.replace(/[._]+/g, " ").replace(/\s+/g, " ").replace(/^[\s\-–,]+|[\s\-–,([]+$/g, "").trim();
}

/** Titre et année d'un nom sans extension. */
export function parseTitle(raw: string, beforeEpisode = false): { title: string; year?: string } {
  let s = raw.replace(/^\s*(\[[^\]]*\]\s*)+/, "").replace(/[._]+/g, " ");
  let year: string | undefined;
  // la dernière année « (1999) », ou nue mais jamais en première position (« 2012 », « 1917 »)
  const paren = [...s.matchAll(/[([]((?:19|20)\d{2})[)\]]/g)].pop();
  const bare = paren ?? [...s.matchAll(/(?<=\S[\s-]+)((?:19|20)\d{2})(?=\s|$)/g)].pop();
  if (bare) {
    year = bare[1];
    s = s.slice(0, bare.index);
  }
  s = s.replace(/[[({][^\])}]*[\])}]/g, " ");
  let cut = s.replace(JUNK, "");
  if (!year && !beforeEpisode && !raw.trim().includes(" ")) cut = cut.replace(MAYBE_JUNK, "");
  return { title: tidy(cut) || tidy(s) || tidy(raw), year };
}

export interface VideoName { title: string; year?: string; season?: number; episode?: number; fansub: boolean }

export function parseVideo(file: string): VideoName {
  const base = path.basename(file).slice(0, -(extOf(file).length + 1));
  const dirs = path.dirname(file).split("/").filter(Boolean).reverse();
  let dirSeason: number | undefined;
  let showDir = "";
  for (const d of dirs.slice(0, 2)) {
    const m = tidy(d).match(SEASON_DIR);
    if (m) dirSeason = Number(m[1]);
    else { showDir = d; break; }
  }
  const fansub = /^\s*\[[^\]]+\]/.test(base);
  const s = base.replace(/^\s*(\[[^\]]*\]\s*)+/, "").replace(/_/g, " ");

  const PATTERNS: [RegExp, boolean][] = [
    [/\bS(\d{1,2})[ ._-]*E(\d{1,4})/i, true],
    [/\b(\d{1,2})x(\d{2,3})\b/, true],
    [/\bsaison[ ._-]*(\d{1,2})[ ._-]*(?:episode|épisode|ep)[ ._-]*(\d{1,4})/i, true],
    [/(?:\b(?:episode|épisode|ep|e)[ ._-]*)(\d{1,4})\b/i, false],
    [/\s-\s(\d{1,4})(?:v\d)?(?=\s|$|\[|\()/, false],
    [/^(\d{1,3})(?=$|[ ._-])/, false],
  ];
  for (const [i, [re, both]] of PATTERNS.entries()) {
    const m = s.match(re);
    if (!m) continue;
    // « 12 hommes en colère » n'est un épisode que dans un dossier de saison, « 01 » seul l'est toujours
    if (i === 5 && dirSeason === undefined && m[0] !== s) continue;
    const before = s.slice(0, m.index);
    const own = before.trim() ? parseTitle(before, true) : null;
    const from = own?.title ? own : parseTitle(showDir || base);
    return {
      title: from.title,
      year: from.year,
      season: both ? Number(m[1]) : dirSeason,
      episode: Number(both ? m[2] : m[1]),
      fansub,
    };
  }
  return { ...parseTitle(s), fansub };
}

/** Série et numéro de tome (ou chapitre) d'un manga ou d'un livre. */
export function parseVolume(file: string, isDir = false): { title: string; year?: string; volume?: number; chapter: boolean } {
  const base = isDir ? path.basename(file) : path.basename(file).slice(0, -(extOf(file).length + 1));
  const s = base.replace(/^\s*(\[[^\]]*\]\s*)+/, "").replace(/_/g, " ");
  const m = s.match(/(?:^|[\s.,(-])(?:(tome|vol(?:ume)?|t|v)|(chapitre|chapter|chap|ch|c)|#)[ .]*(\d{1,4}(?:\.\d)?)(?=$|[^\d])/i)
    ?? s.match(/()()(?:^|\s)(\d{1,3})\s*(?:$|(?=[([]))/);
  if (!m) return { ...parseTitle(s), chapter: false };
  const own = s.slice(0, m.index).trim();
  const from = parseTitle(own || path.basename(path.dirname(file)));
  return { title: from.title, year: from.year, volume: Number(m[3]), chapter: Boolean(m[2]) };
}
