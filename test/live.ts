import { STEAM_SIGN_IN } from "../src/main/importers.ts";
// Interroge les vrais catalogues (réseau nécessaire) : node test/live.ts
import os from "node:os";
import path from "node:path";
import { download, findUpdate } from "../src/main/update.ts";
import { justwatch } from "../src/main/watch.ts";
import { bestMatch, details, search, anilistStreams, anilistTrailer, fromMal } from "../src/main/catalogs.ts";
import { getImage } from "../src/main/http.ts";
import { imageExt } from "../src/main/library.ts";
import { anilistSchedules, tvmazeSchedule } from "../src/main/releases.ts";
import type { Schedule } from "../src/shared/episodes.ts";
import type { Kind } from "../src/shared/types.ts";

const keys = { tmdbKey: "", igdbId: "", igdbSecret: "" };
const cases: [Kind, string, string?][] = [["film", "Parasite", "2019"], ["film", "Spirited Away"], ["serie", "Breaking Bad"], ["anime", "Cowboy Bebop"], ["manga", "Berserk"], ["livre", "L'Étranger Camus"], ["jeu", "Hades"], ["jeu", "Phantom Blade Zero"], ["jeu", "The Legend of Zelda: Breath of the Wild"]];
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

// la vraie liste des versions sur GitHub, puis un vrai téléchargement
if (process.env.GH_CLE) try {
  const o = await findUpdate(process.env.GH_CLE, 0, "arm64");
  if (!o) console.log("ok  mise à jour : rien de publié depuis main pour l'instant");
  else { await download(o, process.env.GH_CLE, path.join(os.tmpdir(), "version.zip"), () => {});
  console.log(`ok  mise à jour : ${o.version}, ${Math.round(o.size / 1e6)} Mo, empreinte juste, ${o.dmg ? "release" : "fabrication"}`); }
} catch (e) { process.exitCode = 1; console.log(`KO  mise à jour : ${(e as Error).message}`); }

// une vraie bande-annonce d'anime
const clip = await anilistTrailer("16498").catch((e) => { console.log((e as Error).message); return undefined; });
if (!clip) process.exitCode = 1;
console.log(`${clip ? "ok" : "KO"}  bande-annonce : ${clip}`);

// les plateformes officielles d'un anime, et la recherche JustWatch
const on = await anilistStreams("154587", "id").catch((e) => { console.log((e as Error).message); return { links: [], episodes: [] }; });
if (!on.links.length) process.exitCode = 1;
console.log(`${on.links.length ? "ok" : "KO"}  en ligne : ${on.links.map((l) => l.site).join(", ")} | ${on.episodes.length} épisodes, ${on.episodes[0]?.title}`);
for (const c of ["FR", "BE", "CH", "US"]) console.log(`ok  justwatch ${c} : ${await fetch(justwatch("Frieren", c)).then((r) => r.status, (e) => e.message)}`);

// deux saisons d'un même anime, par leur numéro MyAnimeList
const two = await fromMal(["40748", "51009"], "ANIME").catch((e) => { console.log((e as Error).message); return new Map(); });
if (two.size !== 2) process.exitCode = 1;
console.log(`${two.size === 2 ? "ok" : "KO"}  myanimelist : ${[...two.values()].map((r) => `${r.title} (${r.total})`).join(", ")}`);

// la page de connexion doit accepter notre adresse de retour
const steam = await fetch(STEAM_SIGN_IN).catch((e) => ({ status: (e as Error).message, text: async () => "" }));
const signin = steam.status === 200 && /Sign In/i.test(await steam.text());
if (!signin) process.exitCode = 1;
console.log(`${signin ? "ok" : "KO"}  connexion Steam : ${steam.status}`);
