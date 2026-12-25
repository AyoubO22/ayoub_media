// Interroge les vrais catalogues (réseau nécessaire) : node test/live.ts
import { bestMatch, details, search } from "../src/main/catalogs.ts";
import { getImage } from "../src/main/http.ts";
import { imageExt } from "../src/main/library.ts";
import type { Kind } from "../src/shared/types.ts";

const keys = { tmdbKey: "", igdbId: "", igdbSecret: "" };
const cases: [Kind, string, string?][] = [["film", "Parasite", "2019"], ["film", "Spirited Away"], ["serie", "Breaking Bad"], ["anime", "Cowboy Bebop"], ["manga", "Berserk"], ["livre", "L'Étranger Camus"], ["jeu", "Hades"], ["musique", "Discovery Daft Punk"]];
await Promise.all(cases.map(async ([kind, q, year]) => {
  try {
    const list = await search(kind, q, keys);
    const hit = bestMatch(list, q.replace(/ (Camus|Daft Punk)$/, ""), year);
    if (!hit) throw new Error(`aucune bonne fiche parmi ${list.length} : ${list.slice(0, 4).map((r) => `${r.title} (${r.year})`).join(" ; ")}`);
    const r = await details(hit, keys);
    const img = r.image ? imageExt(await getImage(r.image)) : "aucune";
    console.log(`ok  ${kind} : ${r.title} | ${r.creator} | ${r.year} | ${r.catalog} | pochette ${img} | ${r.genres?.slice(0, 3)} | résumé ${r.synopsis?.length ?? 0} car. | total ${r.total}`);
  } catch (e) { process.exitCode = 1; console.log(`KO  ${kind} « ${q} » : ${(e as Error).message}`); }
}));
