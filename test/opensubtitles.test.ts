import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setFetch } from "../src/main/http.ts";
import { choose, findSubtitle, movieHash, relocate, wanted } from "../src/main/opensubtitles.ts";
import type { Item, MediaFile } from "../src/shared/types.ts";

const item = (x: Partial<Item>) => ({ id: "a", kind: "serie", title: "Dark", genres: [], tags: [], files: [], review: "", status: "encours", addedAt: "", updatedAt: "", ...x }) as Item;
const media = (x: Partial<MediaFile> = {}) => ({ id: "f", path: "/x.mkv", label: "", season: 1, episode: 2, ...x }) as MediaFile;
const hit = (file_id: number, d: object, more: object = {}) => ({ attributes: { files: [{ file_id }], download_count: 1, feature_details: { feature_type: "Episode", parent_title: "Dark", season_number: 1, episode_number: 2, ...d }, ...more } });

test("sous-titres : jamais ceux d'une autre œuvre, ni une traduction automatique", () => {
  const w = wanted(item({}), media());
  assert.equal(choose([hit(1, { parent_title: "Dark Matter" }, { download_count: 9999 }), hit(2, { episode_number: 3 }), hit(3, { season_number: 2 }), hit(4, {}, { ai_translated: true }), hit(5, {}, { foreign_parts_only: true }), hit(6, {}), hit(7, {}, { download_count: 50 })], w), 7);
  assert.equal(choose([hit(1, { parent_title: "Dark Matter" })], w), undefined);
  assert.equal(choose([hit(6, {}, { download_count: 500 }), hit(8, { parent_title: "Autre nom" }, { moviehash_match: true })], w), 8);
  const film = wanted(item({ kind: "film", title: "Parasite", year: "2019" }), media({ season: undefined, episode: undefined }));
  const f = (id: number, year: number) => hit(id, { feature_type: "Movie", title: "Parasite", year, parent_title: null, season_number: null, episode_number: null });
  assert.equal(choose([f(1, 1982), f(2, 2019)], film), 2);
});
test("sous-titres : la saison écrite dans le titre d'un anime", () => {
  const w = (title: string, m = media({ season: undefined })) => { const x = wanted(item({ kind: "anime", title, total: 24 }), m); return [x.titles[0], x.season, x.episode]; };
  assert.deepEqual(w("JUJUTSU KAISEN Season 2"), ["JUJUTSU KAISEN", 2, 2]);
  assert.deepEqual(w("Vinland Saga 2nd Season"), ["Vinland Saga", 2, 2]);
  assert.deepEqual(w("Frieren"), ["Frieren", undefined, 2]);
});
test("sous-titres : saison et numéro rangés autrement par OpenSubtitles", () => {
  const w = (title: string, episode: number) => wanted(item({ kind: "anime", title, total: 24 }), media({ season: undefined, episode }));
  const eps = (season_number: number, from: number, n: number) => ({ season_number, episodes: Array.from({ length: n }, (_, k) => ({ episode_number: from + k })) });
  const show = (title: string, ...seasons: object[]) => ({ attributes: { title, seasons } });
  const at = (f: object[], x: ReturnType<typeof w>) => { const r = relocate(f, x); return r && [r.season, r.episode]; };
  const mha = [show("my hero academia", eps(1, 1, 13), eps(8, 1, 11), eps(9, 1, 0)), show("my hero academia: vigilantes", eps(1, 1, 13))];
  assert.deepEqual(at(mha, w("My Hero Academia FINAL SEASON", 10)), [8, 10]);
  assert.equal(at(mha, w("My Hero Academia FINAL SEASON", 12)), undefined);
  assert.deepEqual(at([show("jujutsu kaisen", eps(1, 1, 24), eps(2, 25, 23))], w("JUJUTSU KAISEN Season 2", 2)), [2, 26]);
  assert.equal(at([mha[0], mha[0]], w("My Hero Academia FINAL SEASON", 10)), undefined);
  assert.equal(w("Attack on Titan Season 3 Part 2", 1).part, true);
  assert.equal(w("Attack on Titan Final Season", 1).part, false);
});
test("sous-titres : empreinte, clé jamais envoyée ailleurs, réutilisés ensuite, échec retenu", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "os-")), file = path.join(dir, "Dark.S01E02.mkv");
  const data = Buffer.alloc(200_000); data.writeBigUInt64LE(5n, 0); data.writeBigUInt64LE(7n, 200_000 - 8);
  await writeFile(file, data);
  assert.equal(await movieHash(file), (200_012).toString(16).padStart(16, "0"));
  let calls: { url: string; key: unknown }[] = [], found = [hit(6, {})], srt = "1\n00:00:01,000 --> 00:00:02,000\nBonjour\n";
  setFetch((async (u: string, i: RequestInit) => {
    calls.push({ url: String(u), key: (i.headers as Record<string, string>)["Api-Key"] });
    if (u.includes("/subtitles?")) return new Response(JSON.stringify({ data: u.includes("moviehash") ? [] : found }));
    if (u.endsWith("/download")) return new Response(JSON.stringify({ link: "https://ailleurs.example/s.srt", remaining: 4 }));
    return new Response(srt);
  }) as unknown as typeof fetch);
  const go = (again = false, m = media({ path: file })) => findSubtitle(file, item({}), m, "fr", "cle", dir, again);
  srt = "<html>erreur</html>"; await assert.rejects(go(), /illisible/);
  srt = "1\n00:00:01,000 --> 00:00:02,000\nBonjour\n"; calls = [];
  const p = await go(); assert.match(await readFile(p!, "utf8"), /Bonjour/);
  assert.match(calls[1].url, /subtitles\?episode_number=2&languages=fr&query=dark&season_number=1$/);
  assert.deepEqual(calls.map((c) => c.key), ["cle", "cle", "cle", undefined]);
  calls = []; assert.equal(await go(), p); assert.equal(calls.length, 0);
  // rien trouvé : pas redemandé le même jour, sauf à la main
  await writeFile(file, Buffer.alloc(210_000)); found = [];
  assert.equal(await go(), null); calls = []; assert.equal(await go(), null); assert.equal(calls.length, 0);
  assert.equal(await go(true), null); assert.ok(calls.length > 0);
  setFetch((async () => new Response("{}", { status: 406 })) as unknown as typeof fetch);
  await assert.rejects(go(true), /limite/);
});
