// La page exacte d'un film ou d'une série sur sa plateforme, d'après Wikidata, qui relie les numéros TMDB à ceux des plateformes.
import { norm } from "../shared/kinds.ts";
import { getJson } from "./http.ts";

const API = "https://www.wikidata.org/w/api.php?format=json&";
/** Propriété Wikidata → plateforme, et le site que son adresse doit viser. */
const IDS: Record<"movie" | "tv", [string, string, RegExp][]> = {
  movie: [["P1874", "netflix", /(^|\.)netflix\.com$/], ["P7595", "disney", /(^|\.)disneyplus\.com$/], ["P8055", "prime", /(^|\.)primevideo\.com$/], ["P9586", "apple tv", /^tv\.apple\.com$/]],
  tv: [["P1874", "netflix", /(^|\.)netflix\.com$/], ["P7596", "disney", /(^|\.)disneyplus\.com$/], ["P8055", "prime", /(^|\.)primevideo\.com$/], ["P9751", "apple tv", /^tv\.apple\.com$/], ["P11330", "crunchyroll", /(^|\.)crunchyroll\.com$/]],
};
const values = (e: any, p: string): string[] => (e?.claims?.[p] ?? []).filter((c: any) => c.rank !== "deprecated").map((c: any) => c.mainsnak?.datavalue?.value).filter((v: unknown) => typeof v === "string");

/** Plateforme → adresse. Rien plutôt qu'une page douteuse : le titre et le site sont vérifiés. */
export async function exactPages(kind: "movie" | "tv", tmdb: string, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(), key = kind === "movie" ? "P4947" : "P4983";
  if (!/^\d+$/.test(tmdb)) return out;
  const found = await getJson(`${API}action=query&list=search&srlimit=2&srsearch=${encodeURIComponent(`haswbstatement:${key}=${tmdb}`)}`);
  const hits = found.query?.search ?? [];
  if (hits.length !== 1) return out;
  const q = String(hits[0].title);
  const all = (await getJson(`${API}action=wbgetentities&props=labels|claims&ids=${[q, ...IDS[kind].map((x) => x[0])].join("|")}`)).entities ?? {};
  const names = titles.map(norm).filter(Boolean);
  if (!values(all[q], key).includes(tmdb) || !Object.values<any>(all[q].labels ?? {}).some((l) => names.includes(norm(l.value)))) return out;
  for (const [p, site, host] of IDS[kind]) {
    const id = values(all[q], p)[0];
    if (!id || !/^[\w./-]+$/.test(id)) continue;
    for (const f of values(all[p], "P1630")) {
      const url = f.replace("$1", id);
      if (URL.canParse(url) && new URL(url).protocol === "https:" && host.test(new URL(url).hostname)) { out.set(site, url); break; }
    }
  }
  return out;
}
