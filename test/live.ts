// Interroge les vrais catalogues (réseau nécessaire) : node test/live.ts
import os from "node:os";
import path from "node:path";
import { download, findUpdate } from "../src/main/update.ts";
import { bestMatch, details, search } from "../src/main/catalogs.ts";
import { getImage } from "../src/main/http.ts";
import { imageExt } from "../src/main/library.ts";
import { anilistSchedules, tvmazeSchedule } from "../src/main/releases.ts";
import type { Schedule } from "../src/shared/episodes.ts";
import type { Kind } from "../src/shared/types.ts";

const keys = { tmdbKey: "", igdbId: "", igdbSecret: "" };
const cases: [Kind, string, string?][] = [["film", "Parasite", "2019"], ["film", "Spirited Away"], ["serie", "Breaking Bad"], ["anime", "Cowboy Bebop"], ["manga", "Berserk"], ["livre", "L'Étranger Camus"], ["jeu", "Hades"], ["musique", "Discovery Daft Punk"], ["musique", "Bohemian Rhapsody"], ["jeu", "Phantom Blade Zero"], ["jeu", "The Legend of Zelda: Breath of the Wild"]];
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

const tell = (name: string, s?: Omit<Schedule, "ref" | "checked">) => {
  const next = s?.eps.find((e) => e.t && e.t > Date.now());
  if (!s?.eps.length) process.exitCode = 1;
  console.log(`${s?.eps.length ? "ok" : "KO"}  épisodes ${name} : ${s?.eps.length} | dernier ${JSON.stringify(s?.eps.at(-1))} | fini ${s?.ended} | prochain ${next ? `${next.n} le ${new Date(next.t!).toISOString()}` : "aucun"} | suite ${s?.sequel?.title}`);
};
try {
  const show = async (q: string) => tell(q, await tvmazeSchedule((await search("serie", q, keys))[0].id));
  await show("Breaking Bad"); await show("The Simpsons");
  const a = await anilistSchedules([1, 21, 16498], "id"), m = await anilistSchedules([1], "idMal");
  tell("Cowboy Bebop", a.get(1)); tell("One Piece", a.get(21)); tell("L'Attaque des Titans", a.get(16498)); tell("Cowboy Bebop (MAL)", m.get(1));
} catch (e) { process.exitCode = 1; console.log(`KO  calendrier : ${(e as Error).message}`); }

// chaque catalogue de musique doit répondre, et trouver aussi bien un titre qu'un album ou un artiste
for (const q of ["Ninho", "Kalash Criminel Sale Sonorité", "cheb khaled aicha", "stromae papaoutai", "Nujabes Feather"]) {
  try {
    const l = await search("musique", q, keys);
    const by = Object.entries(Object.groupBy(l, (r) => `${r.catalog} ${r.format}`)).map(([k, v]) => `${k} ${v!.length}`).join(", ");
    if (l.length < 5) process.exitCode = 1;
    console.log(`${l.length >= 5 ? "ok" : "KO"}  musique « ${q} » : ${l.slice(0, 4).map((r) => `${r.title}, ${r.creator} (${r.format})`).join(" ; ")} | ${by}`);
  } catch (e) { process.exitCode = 1; console.log(`KO  musique « ${q} » : ${(e as Error).message}`); }
}

// la vraie liste des versions sur GitHub, puis un vrai téléchargement
if (process.env.GH_CLE) try {
  const o = await findUpdate(process.env.GH_CLE, 0, "arm64");
  if (!o) throw new Error("aucune version");
  await download(o, process.env.GH_CLE, path.join(os.tmpdir(), "version.zip"), () => {});
  console.log(`ok  mise à jour : ${o.version}, ${Math.round(o.size / 1e6)} Mo, empreinte juste`);
} catch (e) { process.exitCode = 1; console.log(`KO  mise à jour : ${(e as Error).message}`); }
