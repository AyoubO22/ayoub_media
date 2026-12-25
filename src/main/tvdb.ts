// TheTVDB : titres d'épisodes et recherche de séries en français. Demande une clé, gratuite ou d'abonné (avec un code PIN).
import type { CatalogResult, Settings } from "../shared/types.ts";
import type { Episode } from "../shared/episodes.ts";
import { getJson } from "./http.ts";

type Keys = Partial<Pick<Settings, "tvdbKey" | "tvdbPin">>;
const API = "https://api4.thetvdb.com/v4";
let token = { who: "", value: "", until: 0 };
async function get(p: string, k: Keys): Promise<any> {
  const who = `${k.tvdbKey}|${k.tvdbPin ?? ""}`;
  if (token.who !== who || token.until < Date.now()) {
    const d = await getJson(`${API}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apikey: k.tvdbKey, ...(k.tvdbPin && { pin: k.tvdbPin }) }) });
    token = { who, value: d.data.token, until: Date.now() + 20 * 86_400_000 }; // valable un mois
  }
  try { return (await getJson(`${API}${p}`, { headers: { Authorization: `Bearer ${token.value}` } })).data; }
  catch (e) { if (/refuse l'accès/.test((e as Error).message)) token.until = 0; throw e; }
}
/** Lève une erreur si TheTVDB refuse la clé. */
export async function tvdbCheck(k: Keys) { token.until = 0; await get("/search?query=lost&type=series&limit=1", k); }

export async function tvdbSearch(q: string, k: Keys): Promise<CatalogResult[]> {
  const l: any[] = await get(`/search?${new URLSearchParams({ query: q, type: "series", limit: "20" })}`, k) ?? [];
  return l.map((s) => ({
    catalog: "tvdb", id: String(s.tvdb_id), title: s.translations?.fra ?? s.translations?.eng ?? s.name, originalTitle: s.name, year: s.year || undefined, creator: s.network || undefined,
    image: s.image_url || undefined, synopsis: s.overviews?.fra ?? s.overview, genres: s.genres ?? [], url: s.slug ? `https://thetvdb.com/series/${s.slug}` : undefined,
  }));
}
interface Named { seasonNumber: number; number: number; name?: string | null; aired?: string | null }
export async function tvdbFrench(id: string, k: Keys): Promise<Named[]> {
  const out: Named[] = [], seen = new Set<string>();
  for (let page = 0; page < 40; page++) {
    const d = await get(`/series/${id}/episodes/default/fra?page=${page}`, k);
    const fresh = ((d?.episodes ?? d?.series?.episodes ?? []) as Named[]).filter((e) => !seen.has(`${e.seasonNumber}.${e.number}`));
    if (!fresh.length) break;
    for (const e of fresh) { seen.add(`${e.seasonNumber}.${e.number}`); out.push(e); }
  }
  return out;
}
/** Remplace les titres, sauf quand les dates montrent que les deux sites ne numérotent pas pareil. */
export function inFrench(eps: Episode[], fr: Named[]): Episode[] {
  const by = new Map(fr.map((e) => [`${e.seasonNumber}.${e.number}`, e]));
  return eps.map((e) => {
    const f = by.get(`${e.s}.${e.n}`), t = Date.parse(f?.aired ?? "");
    return f?.name && (e.t === null || Number.isNaN(t) || Math.abs(t - e.t) < 4 * 86_400_000) ? { ...e, name: f.name } : e;
  });
}
