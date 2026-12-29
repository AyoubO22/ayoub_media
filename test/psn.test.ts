import assert from "node:assert/strict";
import { isSealed, Vault } from "../src/main/coffre.ts";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Psn, isStory, mergeGames, minutes, statusOf } from "../src/main/psn.ts";
import { inFrench, tvdbFrench, tvdbSearch } from "../src/main/tvdb.ts";
import { steamIdOf } from "../src/main/importers.ts";
import { setFetch } from "../src/main/http.ts";

test("durées et trophées de fin", () => {
  assert.equal(minutes("PT228H56M33S"), 13736); assert.equal(minutes("P1DT2H"), 1560); assert.equal(minutes("PT45S"), 0); assert.equal(minutes(undefined), 0);
  assert.ok(isStory("The End", "Complete the main story.")); assert.ok(!isStory("Collector", "Find 10 masks"));
});
const set = (id: string, name: string, plat: string, earned: object, total: number, progress = 50) => ({ npCommunicationId: id, trophyTitleName: name, trophyTitlePlatform: plat, earnedTrophies: earned, definedTrophies: { bronze: total }, progress, lastUpdatedDateTime: "2024-05-06T10:00:00Z" });
test("versions PS4 et PS5 réunies, platine, jeux PS3", () => {
  const g = mergeGames([
    { titleId: "a", name: "Marvel’s Spider-Man 2™", category: "ps5_native_game", concept: { id: 9 }, playDuration: "PT10H", lastPlayedDateTime: "2026-12-20T10:00:00Z" },
    { titleId: "b", name: "Marvel's Spider-Man 2", category: "ps4_game", playDuration: "PT2H30M", lastPlayedDateTime: "2023-01-01T10:00:00Z" },
    { titleId: "c", name: "Vieux Jeu", category: "ps4_game", playDuration: "PT1H", lastPlayedDateTime: "2020-01-01T10:00:00Z" },
  ], [set("N1", "Marvel's Spider-Man 2", "PS5", { bronze: 30, platinum: 1 }, 40, 80), set("N2", "Uncharted", "PS3", { bronze: 3 }, 48)], new Set(["N2"]));
  assert.deepEqual(g.map((x) => [x.psnId, x.title, x.minutes, x.platform, x.trophies]), [
    ["concept-9", "Marvel’s Spider-Man 2", 750, "PlayStation 5", { earned: 31, total: 40, platinum: true }],
    ["c", "Vieux Jeu", 60, "PlayStation 4", undefined],
    ["N2", "Uncharted", 0, "PlayStation 3", { earned: 3, total: 48, story: true }],
  ]);
  const now = Date.parse("2026-12-25T00:00:00Z");
  assert.deepEqual(g.map((x) => statusOf(x, now)), ["termine", "pause", "termine"]);
});
test("connexion, jeton renouvelé, session expirée, rien de secret pour l'interface", async (t) => {
  let live = "t1", dead = false, asked = 0;
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url!, "http://x"); let body = "";
    q.on("data", (d) => { body += d; }).on("end", () => {
      const json = (d: unknown, s = 200) => { r.writeHead(s, { "content-type": "application/json" }); r.end(JSON.stringify(d)); };
      if (u.pathname === "/oauth/authorize") { r.writeHead(302, q.headers.cookie === `npsso=${"n".repeat(64)}` ? { location: "com.scee.psxandroid.scecompcall://redirect?code=ok" } : { location: "https://x/?error=login_required" }); return r.end(); }
      if (u.pathname === "/oauth/token") { if (dead) return json({}, 400); live = body.includes("refresh_token=r1") ? "t2" : "t1"; return json({ access_token: live, expires_in: 3600, refresh_token: "r1", refresh_token_expires_in: 9e6 }); }
      if (q.headers.authorization !== `Bearer ${live}`) return json({}, 401);
      if (u.pathname.endsWith("trophySummary")) return json({ accountId: "7", trophyLevel: "312", earnedTrophies: { platinum: 2 } });
      if (u.pathname.endsWith("/profiles")) return json({ onlineId: "essai" });
      if (u.pathname.endsWith("/titles")) return json({ titles: [{ titleId: "a", name: "Un", category: "ps5_native_game", playDuration: "PT1H" }] });
      if (u.pathname.endsWith("/trophyTitles")) return json({ totalItemCount: 1, trophyTitles: [set("N1", "Un", "PS5", { bronze: 3 }, 9)] });
      asked++;
      json({ trophies: [{ trophyId: 1, trophyName: "Fin", trophyDetail: "Finish the game", earned: true }] });
    });
  }).listen(0);
  t.after(() => srv.close());
  await new Promise((r) => srv.once("listening", r));
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "psn-")), "p.json");
  const psn = new Psn(file, () => {}, `http://127.0.0.1:${(srv.address() as any).port}`);
  await assert.rejects(psn.signInNpsso("trop court"), /refuse ce code/);
  await assert.rejects(psn.signInNpsso("x".repeat(64)), /refuse ce code/);
  await psn.signInNpsso(JSON.stringify({ npsso: "n".repeat(64) }));
  const first = await psn.sync(async (g, known) => [g[0].trophies, known.size]);
  assert.deepEqual(first, [{ earned: 3, total: 9, story: true }, 0]);
  assert.equal(asked, 2);
  live = "autre"; // jeton révoqué : renouvelé sans rien demander, et trophées non relus
  assert.equal(await psn.sync(async (_g, known) => known.has("a")), true);
  assert.equal(asked, 2);
  assert.deepEqual([psn.state.name, psn.state.level, psn.state.games], ["essai", 312, 1]);
  assert.ok(!/t1|t2|r1/.test(JSON.stringify(psn.state)));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  // écrite en clair par une ancienne version, puis chiffrée dès la lecture
  assert.match(await readFile(file, "utf8"), /"refresh":/);
  let key: string | null = null;
  const vault = await Vault.open({ read: async () => key, write: async (k) => { key = k; } });
  for (let i = 0; i < 2; i++) { const again = new Psn(file, () => {}, "http://127.0.0.1:1", () => vault); await again.load(); assert.equal(again.state.name, "essai"); assert.ok(isSealed(await readFile(file, "utf8"))); }
  live = "autre"; dead = true;
  await assert.rejects(psn.sync(async () => 0), /expiré/);
  assert.match(psn.state.error!, /expiré/);
  await psn.signOut();
  assert.equal(psn.state.connected, false); assert.deepEqual(Object.keys(JSON.parse(await readFile(file, "utf8"))), ["known", "story"]);
});
test("numéro du compte Steam", () => {
  assert.equal(steamIdOf(`https://millemedia.invalid/steam?openid.claimed_id=${encodeURIComponent("https://steamcommunity.com/openid/id/76561190000000001")}`), "76561190000000001");
  assert.throws(() => steamIdOf("https://millemedia.invalid/steam?openid.mode=cancel"), /pas confirmé/);
});
test("TheTVDB : pages, titres français, numérotation différente", async () => {
  const k = { tvdbKey: "k", tvdbPin: "" }; let sent: any;
  setFetch((async (u: string, i: RequestInit) => {
    if (u.endsWith("/login")) { sent = JSON.parse(String(i.body)); return Response.json({ data: { token: "z" } }); }
    if (u.includes("/search")) return Response.json({ data: [{ tvdb_id: "5", name: "Dark Shores", translations: { fra: "Rivages" }, overviews: { fra: "Résumé" }, year: "2019" }] });
    const page = Number(new URL(u).searchParams.get("page"));
    return Response.json({ data: { episodes: page < 2 ? [{ seasonNumber: 1, number: page + 1, name: `Titre ${page + 1}`, aired: page ? "2001-01-01" : "2020-01-01" }] : [] } });
  }) as typeof fetch);
  assert.equal((await tvdbSearch("dark", k))[0].title, "Rivages");
  assert.deepEqual(sent, { apikey: "k" });
  const t = Date.parse("2020-01-02T02:00:00Z"), eps = [1, 2, 3].map((n) => ({ s: 1, n, name: `Ep ${n}`, t }));
  assert.deepEqual(inFrench(eps, await tvdbFrench("5", k)).map((e) => e.name), ["Titre 1", "Ep 2", "Ep 3"]);
  setFetch(fetch);
});
