import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { trim } from "../src/main/cache.ts";
import { bestMatch } from "../src/main/catalogs.ts";
import { cleanVtt, parseProbe } from "../src/main/ffmpeg.ts";
import { readImport } from "../src/main/importers.ts";
import { Library } from "../src/main/library.ts";
import { parseVideo, parseVolume, titleDir } from "../src/main/names.ts";
import { Releases } from "../src/main/releases.ts";
import { groupFiles } from "../src/main/scan.ts";
import { TorrentEngine } from "../src/main/torrents.ts";
import { readerFor } from "../src/shared/kinds.ts";
import type { Item } from "../src/shared/types.ts";

const temp = async (t: { after(f: () => unknown): void }) => { const d = await mkdtemp(path.join(os.tmpdir(), "ayoub-")); t.after(() => rm(d, { recursive: true, force: true })); return d; };

test("cache : les plus récents d'abord, jamais au-delà de la limite, jamais ce qui se lit", async (t) => {
  const dir = await temp(t);
  for (const [i, n] of ["vieux", "moyen", "neuf"].entries()) {
    await mkdir(path.join(dir, n));
    await writeFile(path.join(dir, n, "a.bin"), Buffer.alloc(1_000_000, 1));
    for (const p of [path.join(dir, n, "a.bin"), path.join(dir, n)]) await utimes(p, 1000 + i, 1000 + i);
  }
  await trim(dir, 2_200_000);
  assert.deepEqual((await readdir(dir)).sort(), ["moyen", "neuf"]);
  await trim(dir, 0, () => null); // un torrent s'ouvre : on ne sait pas encore lequel
  assert.equal((await readdir(dir)).length, 2);
  await trim(dir, 0, () => new Set(["moyen"]));
  assert.deepEqual(await readdir(dir), ["moyen"]);
  await trim(path.join(dir, "absent"), 0); // pas encore de cache : rien à faire
});

/** Faux client torrent : « bon » s'ouvre, le reste ne répond jamais. */
class Fake {
  static all: any[] = [];
  on() { return this; }
  destroy(cb?: () => void) { cb?.(); }
  add(magnet: string, options: Record<string, unknown>) {
    const on: Record<string, ((...a: any[]) => void)[]> = {}, emit = (n: string) => on[n]?.forEach((f) => f());
    const file = (name: string, length: number) => ({ name, length, path: `Pack/${name}`, picked: false, select() { this.picked = true; }, deselect() { this.picked = false; } });
    const torrent = { ready: false, bitfield: { buffer: new Uint8Array([7]) }, options, magnet, files: [file("e1.mkv", 5), file("e2.mkv", 9), file("lisez.txt", 99)], gone: false, on(n: string, f: () => void) { (on[n] ??= []).push(f); return this; }, destroy(cb?: () => void) { this.gone = true; emit("close"); cb?.(); } };
    if (magnet.includes("b0")) setTimeout(() => { torrent.ready = true; emit("ready"); }, 5);
    Fake.all.push(torrent);
    return torrent;
  }
}
test("torrent : un seul fichier téléchargé, un seul torrent par pack, un échec se réessaie, tout s'arrête", async () => {
  const engine = new TorrentEngine(Fake as any, {}, 40), good = { infoHash: "B0".repeat(20) };
  const [a, same] = await Promise.all([engine.open("1", { ...good, fileIdx: 0 }), engine.open("1", { ...good, fileIdx: 0 })]);
  assert.equal(a, same); assert.equal(Fake.all.length, 1); assert.equal(Fake.all[0].options.deselect, true);
  assert.deepEqual(Fake.all[0].files.map((f: any) => f.picked), [true, false, false]);
  const b = await engine.open("2", good); // sans numéro : la plus grosse vidéo
  assert.equal(b.file.name, "e2.mkv"); assert.equal(Fake.all.length, 1);
  assert.deepEqual(Fake.all[0].files.map((f: any) => f.picked), [false, true, false]);
  assert.deepEqual([...engine.busy!], ["Pack"]);
  for (let i = 0; i < 2; i++) await assert.rejects(engine.open("3", { infoHash: "c1".repeat(20) }), /trop longtemps/);
  assert.equal(Fake.all.length, 3); assert.ok(Fake.all.every((x) => x.gone)); // un autre torrent remplace le premier
  const late = engine.open("4", { infoHash: "d1".repeat(20) });
  await engine.stop();
  await assert.rejects(late, /arrêtée/);
  assert.equal(engine.busy!.size, 0);
  await engine.open("1", good); // rouvert : ce qui est déjà vérifié ne l'est pas deux fois
  assert.deepEqual(Fake.all.at(-1).options.bitfield, new Uint8Array([7]));
});

test("épisodes : une bibliothèque introuvable n'efface aucun calendrier", async (t) => {
  const file = path.join(await temp(t), "episodes.json"), all = { a: { ref: "anilist:1", checked: Date.now(), ended: false, eps: [{ s: 1, n: 1, name: "", t: 1 }] } };
  await writeFile(file, JSON.stringify({ told: 5, all }));
  const r = new Releases({ file, items: () => [], ready: () => false, settings: () => ({}) as any, send() {}, notify() {} });
  await r.load(); await r.check();
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { told: 5, all });
});

test("fiches : les secondes d'un audiolivre ne sont pas des pages, une fiche supprimée ne revient pas", async (t) => {
  const dir = await temp(t), lib = new Library(dir);
  await lib.load();
  const book = await lib.create({ kind: "livre", title: "Dune", total: 700 });
  const { files } = await lib.addFiles(book.id, [{ path: "/x/Dune.m4b", label: "Dune" }]);
  const read = await lib.savePosition(book.id, files[0].id, { value: 5234, total: 75600, done: false });
  assert.equal(read.progress, undefined); assert.equal(read.total, 700);
  // la même œuvre, « é » écrit autrement par macOS
  await lib.addFiles(book.id, [{ path: "/x/é.epub".normalize("NFC"), label: "" }]);
  assert.equal((await lib.addFiles(book.id, [{ path: "/x/é.epub".normalize("NFD"), label: "" }])).files.length, 2);
  const late = lib.savePosition(book.id, files[0].id, { value: 6000, total: 75600, done: false }).catch(() => {});
  await lib.remove(book.id); await late; await lib.flush();
  assert.deepEqual((await readdir(path.join(dir, "items"))).filter((n) => n.endsWith(".md")), []);
  const film = await lib.create({ kind: "film", title: "Alien" }), f = (await lib.addFiles(film.id, [{ path: "/x/a.mkv", label: "" }])).files[0].id;
  assert.equal((await lib.setDone(film.id, f, true)).status, "termine");
  const undone = await lib.setDone(film.id, f, false);
  assert.deepEqual([undone.status, undone.finishedAt], ["encours", undefined]);
});

test("noms de fichiers : années, épisodes sans tiret, dossiers sans titre", () => {
  const v = (f: string, series = false) => { const { title, year, season, episode } = parseVideo(f, series); return [title, year, season, episode]; };
  assert.deepEqual(v("/F/WALL-E.2008.MULTi.1080p.mkv"), ["WALL-E", "2008", undefined, undefined]);
  assert.deepEqual(v("/F/Matrix - 1999.mkv"), ["Matrix", "1999", undefined, undefined]);
  assert.deepEqual(v("/F/Blade Runner 2049.mkv"), ["Blade Runner 2049", undefined, undefined, undefined]);
  assert.deepEqual(v("/S/Loki/Saison 1 VF/01.mkv"), ["Loki", undefined, 1, 1]);
  assert.deepEqual(v("/A/One.Piece.1070.VOSTFR.1080p.mkv", true), ["One Piece", undefined, undefined, 1070]);
  assert.deepEqual(v("/A/Mob Psycho 100 05 VOSTFR.mkv", true), ["Mob Psycho 100", undefined, undefined, 5]);
  assert.deepEqual(v("/A/Animes/Films/Evangelion.2.22.You.Can.mkv", true)[3], undefined);
  assert.deepEqual(v("/A/One Piece Film 10 Strong World.mkv", true)[3], undefined);
  assert.deepEqual(v("/A/Space Battleship Yamato 2199.mkv", true)[3], undefined);
  assert.equal(v("/S/Demain nous appartient - Episode 1950.mkv")[3], 1950);
  assert.deepEqual(v("/F/Ocean's 11.mkv"), ["Ocean's 11", undefined, undefined, undefined]);
  assert.equal(titleDir("/L/Dune/CD1/01.mp3"), "Dune"); assert.equal(titleDir("/L/1984/01.mp3"), "1984");
  assert.deepEqual([parseVolume("/M/Naruto/Tome 1/Chapitre 2.cbz").title, parseVolume("/B/Tintin - 03 - Titre.cbz").volume], ["Naruto", 3]);
  assert.equal(readerFor("/M/Chapitre 12.5"), "comic");
  const dune = { id: "dune-2021", kind: "film", title: "Dune", year: "2021", files: [] } as unknown as Item;
  const groups = groupFiles(["/D/Films/Dune (1984).mkv", "/D/Films/Dune (2021).mkv", "/D/Séries/Trailer Park Boys S01E01.mkv", "/D/Films/Dune-trailer.mkv", "/D/Dessins animés/Bambi (1942).mkv"], { path: "/D", kind: "auto" }, [dune]);
  assert.deepEqual(groups.map((g) => [g.kind, g.title, g.year, g.existingId]).sort((a, b) => `${a}` < `${b}` ? -1 : 1), [["film", "Bambi", "1942", undefined], ["film", "Dune", "1984", undefined], ["film", "Dune", "2021", "dune-2021"], ["serie", "Trailer Park Boys", undefined, undefined]]);
});

test("analyse : accents de macOS, dossiers « Anime » imbriqués, films nommés par leur dossier", () => {
  const nfd = "/D/Films/Amélie (2001).mkv".normalize("NFD"), root = { path: "/D", kind: "auto" } as const;
  assert.deepEqual(groupFiles([nfd], root, [{ id: "a", kind: "film", title: "Amélie", files: [{ path: nfd }] } as unknown as Item]), []);
  const kind = (p: string) => groupFiles([p], root, [])[0]?.kind;
  assert.deepEqual(["/D/Films/Anime/Akira (1988).mkv", "/D/Séries/Animes/Naruto/Naruto 001 VF.mkv", "/D/Films animés/Bambi (1942).mkv", "/D/Dessins animés/Tom/Tom S01E01.mkv"].map(kind), ["anime", "anime", "film", "serie"]);
  assert.deepEqual(groupFiles(["/D/Titanic (1997)/01.avi", "/D/Avatar (2009)/01.avi", "/D/21.mkv"], { path: "/D", kind: "film" }, []).map((g) => g.title).sort(), ["21", "Avatar", "Titanic"]);
});

test("catalogues : pas l'épisode voisin, l'année exacte d'abord ; un CSV d'Excel garde ses accents", async () => {
  const r = (title: string, year?: string) => ({ catalog: "x", id: `${title}${year}`, title, year }) as any;
  assert.equal(bestMatch([r("God of War")], "God of War III"), undefined);
  assert.equal(bestMatch([r("Dune: Part Two", "2024")], "Dune: Part")?.year, "2024");
  assert.equal(bestMatch([r("Scream", "2023"), r("Scream", "2022")], "Scream", "2022")?.year, "2022");
  assert.equal(bestMatch([r("Hunter x Hunter (2011)", "2011")], "Hunter x Hunter", "2011")?.year, "2011");
  assert.equal(bestMatch([r("Rocky II", "1979")], "Rocky", "1979"), undefined);
  const { entries } = await readImport("films.csv", Buffer.from("Titre;Année;Réalisateur\nAmélie;2001;Jeunet\n", "latin1"), "film");
  assert.deepEqual([entries[0].title, entries[0].year, entries[0].creator], ["Amélie", "2001", "Jeunet"]);
});

test("sous-titres : ni dessins, ni calques en double", () => {
  const cue = (t: string, s = "00:01.000 --> 00:02.000") => `${s}\n${t}`;
  assert.equal(cleanVtt(["WEBVTT", cue("Bonjour"), cue("Bonjour"), cue("m 0 0 l 1280 0 1280 720 0 720"), cue("m'as-tu vu 2 fois ?"), cue("Bonjour", "00:03.000 --> 00:04.000")].join("\n\n")),
    ["WEBVTT", cue("Bonjour"), cue("m'as-tu vu 2 fois ?"), cue("Bonjour", "00:03.000 --> 00:04.000")].join("\n\n"));
  assert.deepEqual(parseProbe("  Stream #0:1(fr-FR): Audio: aac (LC), 48000 Hz\n  Stream #0:2(eng): Audio: ac3").audio.map((a) => a.lang), ["fr", "eng"]);
});
