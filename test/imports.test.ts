import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { readImport } from "../src/main/importers.ts";
import { bestMatch, mergeMusic, search } from "../src/main/catalogs.ts";
import { setFetch } from "../src/main/http.ts";
import { decodeText, parseProbe } from "../src/main/ffmpeg.ts";
import { parseVtt } from "../src/renderer/readers/vtt.ts";
import { zip } from "./fixtures.mjs";

const pick = (o: any, ...k: string[]) => k.map((x) => o[x]);
test("Goodreads", async () => {
  const csv = `Book Id,Title,Author,ISBN,ISBN13,My Rating,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Exclusive Shelf,My Review\n1,"Dune (Dune, #1)",Frank Herbert,"=""0441""","=""9780441172719""",5,604,2005,1965,2024/03/02,2024/01/01,read,"Top<br/>vraiment"\n2,Emma,Jane Austen,,,0,,,1815,,2024/01/01,to-read,\n`;
  const { source, entries: [a, b] } = await readImport("g.csv", Buffer.from(csv), "jeu");
  assert.equal(source, "Goodreads");
  assert.deepEqual(pick(a, "kind", "title", "year", "isbn", "rating", "status", "finishedAt", "review", "total"), ["livre", "Dune", "1965", "9780441172719", 10, "termine", "2024-03-02", "Top\nvraiment", 604]);
  assert.deepEqual(pick(b, "rating", "status", "finishedAt"), [undefined, "envie", undefined]);
});
test("Letterboxd", async () => {
  const z = zip([
    ["x/watched.csv", "Date,Name,Year,Letterboxd URI\n2024-01-01,Heat,1995,u\n2024-01-01,Alien,1979,u\n"], ["x/watchlist.csv", "Date,Name,Year,Letterboxd URI\n2024-01-01,Ran,1985,u\n"],
    ["x/diary.csv", "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-01-01,Heat,1995,u,4,,,2023-05-05\n2024-02-01,Heat,1995,u,4.5,Yes,,2024-02-01\n"], ["x/ratings.csv", "Date,Name,Year,Letterboxd URI,Rating\n2024-01-01,Alien,1979,u,3.5\n"],
  ]);
  const { entries } = await readImport("l.zip", z, "jeu");
  assert.deepEqual(entries.map((e) => pick(e, "title", "status", "rating", "finishedAt", "times")), [["Ran", "envie", undefined, undefined, undefined], ["Heat", "termine", 9, "2024-02-01", 2], ["Alien", "termine", 7, undefined, undefined]]);
});
test("MyAnimeList", async () => {
  const xml = `<?xml version="1.0"?><myanimelist><anime><series_title><![CDATA[Frieren]]></series_title><series_episodes>28</series_episodes><my_watched_episodes>12</my_watched_episodes><my_start_date>2024-01-05</my_start_date><my_finish_date>0000-00-00</my_finish_date><my_score>9</my_score><my_status>Watching</my_status></anime></myanimelist>`;
  const { entries: [a] } = await readImport("a.xml.gz", gzipSync(xml), "jeu");
  assert.deepEqual(pick(a, "kind", "title", "total", "progress", "startedAt", "finishedAt", "rating", "status"), ["anime", "Frieren", 28, 12, "2024-01-05", undefined, 9, "encours"]);
});
test("un fichier sans titre est refusé", async () => {
  await assert.rejects(readImport("x.csv", Buffer.from("a,b\n1,2\n"), "jeu"), /titre/);
});
test("la bonne fiche, ou aucune", () => {
  const r = (title: string, year?: string) => ({ catalog: "x", id: title + year, title, year });
  assert.equal(bestMatch([r("Dune", "2021"), r("Dune", "1984")], "Dune", "1984")?.year, "1984");
  assert.equal(bestMatch([r("Dune", "2021")], "Dune", "1984"), undefined);
  assert.equal(bestMatch([r("Heathers")], "Heat"), undefined);
  assert.equal(bestMatch([r("Kaguya-sama: Love is War")], "Kaguya sama")?.title, "Kaguya-sama: Love is War");
});
test("AniList en panne : on passe à Jikan", async () => {
  setFetch((async (u: string) => (u.includes("anilist") ? new Response("", { status: 500 }) : Response.json({ data: [{ mal_id: 1, title: "Monster" }] }))) as typeof fetch);
  assert.equal((await search("anime", "monster", { tmdbKey: "", igdbId: "", igdbSecret: "" }))[0].title, "Monster");
  setFetch((async () => { throw new TypeError("x"); }) as unknown as typeof fetch);
  await assert.rejects(search("livre", "dune", { tmdbKey: "", igdbId: "", igdbSecret: "" }), /openlibrary\.org/);
});
test("analyse ffmpeg", () => {
  const p = parseProbe(`Input #0, matroska,webm, from 'a.mkv':
  Duration: 01:30:02.50, start: 0.000000, bitrate: 1 kb/s
  Stream #0:0(eng): Video: hevc (Main 10), yuv420p10le(tv), 1920x1080, 24 fps (default)
  Stream #0:1(fre): Audio: ac3, 48000 Hz, 5.1(side), fltp, 448 kb/s (default)
    Metadata:
      title           : VFF
  Stream #0:2[0x3](eng): Audio: dts (dca) (DTS), 48000 Hz
  Stream #0:3(fre): Subtitle: hdmv_pgs_subtitle
  Stream #0:4: Video: mjpeg, yuvj420p, 600x900 (attached pic)`);
  assert.equal(p.duration, 5402.5);
  assert.deepEqual(p.video, { codec: "hevc", tenBit: true });
  assert.deepEqual(p.audio.map((a) => [a.lang, a.title, a.codec]), [["fre", "VFF", "ac3"], ["eng", "", "dts"]]);
  assert.deepEqual(p.subs.map((s) => [s.id, s.text]), [["e3", false]]);
});
test("sous-titres", () => {
  assert.equal(decodeText(Buffer.from("Été", "latin1")), "Été");
  assert.equal(decodeText(Buffer.from("Été")), "Été");
  assert.deepEqual(parseVtt("WEBVTT\n\n1\n00:01.500 --> 00:02.000 align:start\n<i>Salut</i> &amp; à\nbientôt\n\n01:00:00.000 --> 01:00:01.000\nfin"), [{ start: 1.5, end: 2, text: "Salut & à\nbientôt" }, { start: 3600, end: 3601, text: "fin" }]);
});

test("musique : titres et albums mêlés, sans doublon ni karaoké en tête", () => {
  const r = (title: string, creator: string, format: string) => ({ catalog: "x", id: title + creator + format, title, creator, format });
  const got = mergeMusic([
    [r("Papaoutai (Karaoke Version)", "Karaoke Hits", "Titre"), r("Racine carrée", "Stromae", "Album"), r("Papaoutai", "Stromae", "Titre")],
    [r("papaoutai", "Stromae", "Titre"), r("Papaoutai", "Stromae", "Single")],
  ], "stromae papaoutai");
  assert.deepEqual(got.map((x) => [x.title, x.format]), [["papaoutai", "Titre"], ["Papaoutai", "Single"], ["Racine carrée", "Album"], ["Papaoutai (Karaoke Version)", "Titre"]]);
});
test("musique : l'original avant les reprises", () => {
  const r = (title: string, creator: string, popularity?: number) => ({ catalog: "x", id: title + creator, title, creator, format: "Titre", popularity });
  const got = mergeMusic([[r("Aïcha | Cheb Khaled - American 50s' jazz Algerian Raï Fusion", "Taoufik3"), r('Aicha (Cheb Khaled "Soul Cover")', "Grimmusik"), r("Aïcha", "Khaled", 0.8)]], "cheb khaled aicha");
  assert.equal(got[0].creator, "Khaled");
  assert.equal(mergeMusic([[r("Bohemian Rhapsody", "Groupe Inconnu"), r("Bohemian Rhapsody", "Queen", 0.95)]], "bohemian rhapsody")[0].creator, "Queen");
});
test("musique : une source en panne n'empêche pas les autres ; jeux : pochette récente de Steam", async () => {
  const keys = { tmdbKey: "", igdbId: "", igdbSecret: "" };
  setFetch((async (u: string) => (u.includes("deezer.com/search/track") ? Response.json({ data: [{ id: 7, title: "Rare", artist: { name: "Moi" }, album: { title: "A", cover_xl: "c" }, preview: "p" }] }) : new Response("", { status: 500 }))) as typeof fetch);
  const [m] = await search("musique", "rare moi", keys);
  assert.deepEqual([m.title, m.id, m.format, m.preview], ["Rare", "track/7", "Titre", "p"]);
  setFetch((async (u: string) => u.includes("storesearch") ? Response.json({ items: [{ type: "app", id: 41, name: "Zero™" }] })
    : u.includes("GetItems") ? Response.json({ response: { store_items: [{ appid: 41, assets: { asset_url_format: "steam/apps/41/${FILENAME}?t=1", library_capsule: "ab/library_capsule.jpg", header: "cd/header.jpg" } }] } }) : new Response("", { status: 500 })) as typeof fetch);
  const [g] = await search("jeu", "zero", keys);
  assert.equal(g.image, "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/41/ab/library_capsule.jpg?t=1");
  assert.ok(g.images!.length >= 2);
});
