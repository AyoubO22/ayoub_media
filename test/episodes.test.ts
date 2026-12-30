import assert from "node:assert/strict";
import { test } from "node:test";
import { follow, justOut, rankOf, upNext } from "../src/shared/episodes.ts";
import { fromAnilist, fromTvmaze } from "../src/main/releases.ts";

const day = 86_400_000;
test("série TVmaze : rang, retard, épisode à venir, épisodes spéciaux ignorés", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const s = { ref: "x", checked: now, ...fromTvmaze({ status: "Running", _embedded: { episodes: [
    { season: 1, number: 1, name: "A", airstamp: "2025-01-01T20:00:00Z" }, { season: 1, number: null, name: "Spécial", airstamp: "2025-02-01T20:00:00Z" },
    { season: 2, number: 1, name: "B", airstamp: "2026-12-20T20:00:00Z" }, { season: 2, number: 2, name: "C", airstamp: "", airdate: "2026-12-27" }, { season: 2, number: 3, name: "", airstamp: null, airdate: "" }] } }) };
  assert.equal(s.eps.length, 4);
  assert.equal(rankOf(s, 2, 1), 2);
  assert.equal(rankOf(s, undefined, 9), 0);
  const item = { status: "encours" as const, progress: 1, addedAt: "2025-01-01" };
  const f = follow(item, s, now);
  assert.deepEqual([f.behind, f.next?.name, f.coming?.name, s.eps[3].t], [1, "B", "C", null]);
  // marquée « vue » en 2025 : la saison 2 est nouvelle
  assert.equal(follow({ status: "termine", finishedAt: "2025-03-01", addedAt: "2025-01-01" }, s, now).behind, 1);
});

test("anime AniList : en cours, fini, suite", () => {
  const at = 1_800_000_000;
  const live = fromAnilist({ status: "RELEASING", episodes: 12, nextAiringEpisode: { episode: 5, airingAt: at }, relations: { edges: [
    { relationType: "PREQUEL", node: { id: 1, format: "TV", status: "FINISHED", title: { romaji: "Avant" } } },
    { relationType: "SEQUEL", node: { id: 3, format: "MOVIE", status: "NOT_YET_RELEASED", title: { romaji: "Film" } } },
    { relationType: "SEQUEL", node: { id: 2, format: "TV", status: "NOT_YET_RELEASED", title: { romaji: "Après" }, startDate: { year: 2027 } } }] } });
  assert.equal(live.eps.length, 12);
  assert.equal(live.eps[3].t, at * 1000 - 7 * day);
  assert.equal(live.eps[5].t, null);
  assert.deepEqual(live.sequel, { id: "2", title: "Après", status: "annonce", year: 2027 });
  const s = { ref: "x", checked: 0, ...fromAnilist({ status: "FINISHED", episodes: 26, endDate: { year: 1999, month: 4, day: 24 } }) };
  assert.equal(follow({ status: "termine", finishedAt: "2020-01-01", addedAt: "2020-01-01" }, s, Date.now()).behind, 0);
  assert.equal(follow({ status: "encours", progress: 10, addedAt: "2020-01-01" }, s, Date.now()).next?.n, 11);
});

test("pastille du Dock : une longue série en retard ne compte pas, un nouvel épisode attendu si", () => {
  const now = Date.parse("2026-12-25T12:00:00Z"), week = 7 * 86_400_000;
  const sch = { ref: "", checked: 0, ended: false, eps: Array.from({ length: 1181 }, (_, i) => ({ s: 1, n: i + 1, name: "", t: now - 3_600_000 - (1179 - i) * week })) };
  const at = (progress: number) => justOut({ status: "encours", progress, addedAt: "2026-01-01" }, sch, now);
  assert.equal(at(0), false); assert.equal(at(900), false);
  assert.equal(at(1179), true); assert.equal(at(1180), false);
});

test("streaming : le prochain épisode sorti", () => {
  const item = (x: object) => ({ kind: "anime", status: "encours", addedAt: "2026-01-01", files: [], ...x }) as never;
  const eps = [1, 2, 3].map((n) => ({ s: 1, n, name: "", t: n < 3 ? 1000 : 9000 })), sch = { ref: "", checked: 0, ended: false, eps };
  assert.equal(upNext(item({ progress: 1 }), sch, 5000)?.rank, 2);
  assert.equal(upNext(item({ progress: 2 }), sch, 5000), null);
  assert.deepEqual(upNext(item({ progress: 4, total: 5 }), undefined, 0), { label: "Épisode 5", rank: 5, n: 5 });
  assert.equal(upNext(item({ progress: 5, total: 5 }), undefined, 0), null);
});
