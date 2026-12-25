import test from "node:test";
import assert from "node:assert/strict";
import { parseTitle, parseVideo, parseVolume } from "../src/main/names.ts";
import { groupFiles } from "../src/main/scan.ts";
import type { Item } from "../src/shared/types.ts";

test("titres de films", () => {
  const t = (s: string) => { const r = parseTitle(s); return [r.title, r.year]; };
  assert.deepEqual(t("Dune.Part.Two.2024.MULTi.1080p.BluRay.x265-GRP"), ["Dune Part Two", "2024"]);
  assert.deepEqual(t("Le Voyage de Chihiro (2001)"), ["Le Voyage de Chihiro", "2001"]);
  assert.deepEqual(t("1917.2019.1080p"), ["1917", "2019"]);
  assert.deepEqual(t("Blade Runner 2049 (2017) [1080p]"), ["Blade Runner 2049", "2017"]);
  assert.deepEqual(t("2012"), ["2012", undefined]);
  assert.deepEqual(t("Charlotte's Web"), ["Charlotte's Web", undefined]);
  assert.deepEqual(t("The.French.Dispatch.2021.FRENCH.1080p"), ["The French Dispatch", "2021"]);
  assert.deepEqual(t("Amelie.FRENCH.DVDRip"), ["Amelie", undefined]);
});

test("épisodes", () => {
  const v = (s: string) => { const r = parseVideo(s); return [r.title, r.season, r.episode]; };
  assert.deepEqual(v("/d/Breaking.Bad.S02E05.720p.mkv"), ["Breaking Bad", 2, 5]);
  assert.deepEqual(v("/d/Lost/Saison 3/Lost 3x07 titre.avi"), ["Lost", 3, 7]);
  assert.deepEqual(v("/d/Kaamelott/Saison 1/04.mkv"), ["Kaamelott", 1, 4]);
  assert.deepEqual(v("/d/Kaamelott/Saison 1/04 - Le chevalier.mkv"), ["Kaamelott", 1, 4]);
  assert.deepEqual(v("/d/[SubsPlease] Frieren - 12 (1080p) [ABCD].mkv"), ["Frieren", undefined, 12]);
  assert.deepEqual(v("/d/One Piece/Episode 1071.mp4"), ["One Piece", undefined, 1071]);
  assert.deepEqual(v("/films/12 hommes en colère (1957).mkv"), ["12 hommes en colère", undefined, undefined]);
  assert.deepEqual(v("/films/Mission - Impossible (1996).mkv")[2], undefined);
});

test("tomes", () => {
  const v = (s: string, d = false) => { const r = parseVolume(s, d); return [r.title, r.volume, r.chapter]; };
  assert.deepEqual(v("/m/One Piece T05.cbz"), ["One Piece", 5, false]);
  assert.deepEqual(v("/m/Berserk - Tome 12 (2004).cbr"), ["Berserk", 12, false]);
  assert.deepEqual(v("/m/Naruto v03.cbz"), ["Naruto", 3, false]);
  assert.deepEqual(v("/m/Vinland Saga/Chapitre 12", true), ["Vinland Saga", 12, true]);
  assert.deepEqual(v("/m/Monster 07.cbz"), ["Monster", 7, false]);
  assert.deepEqual(v("/m/Akira.cbz"), ["Akira", undefined, false]);
});

test("regroupement d'un disque", () => {
  const root = { path: "/Volumes/D", kind: "auto" as const };
  const g = groupFiles([
    "/Volumes/D/Films/Dune (1984).mkv", "/Volumes/D/Films/Dune (2021).mkv", "/Volumes/D/Films/Dune-sample.mkv",
    "/Volumes/D/Séries/Lost/Saison 1/01.mkv", "/Volumes/D/Séries/Lost/Saison 1/02.mkv",
    "/Volumes/D/Anime/Monster/Monster 01x01.mkv", "/Volumes/D/Mangas/Akira T01.pdf", "/Volumes/D/Livres/Dune.epub",
    "/Volumes/D/Mangas/Akira/Chapitre 3/", "/Volumes/D/Musique/Discovery/01 One More Time.mp3", "/Volumes/D/Livres audio/Germinal/01.mp3",
  ], root, [{ id: "lost", kind: "serie", title: "LOST", files: [{ path: "/Volumes/D/Séries/Lost/Saison 1/01.mkv" }] } as unknown as Item]);
  assert.deepEqual(g.map((x) => [x.kind, x.title, x.year, x.files.length, x.existingId]), [
    ["anime", "Monster", undefined, 1, undefined], ["film", "Dune", "1984", 1, undefined], ["film", "Dune", "2021", 1, undefined],
    ["livre", "Dune", undefined, 1, undefined], ["livre", "Germinal", undefined, 1, undefined], ["manga", "Akira", undefined, 2, undefined],
    ["serie", "Lost", undefined, 1, "lost"],
  ]);
});
