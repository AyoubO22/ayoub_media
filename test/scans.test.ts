import assert from "node:assert/strict";
import test from "node:test";
import { chaptersOf, matching } from "../src/main/scans.ts";

test("scans : seulement le bon titre, l'exact d'abord", () => {
  const f = (q: string, ...t: string[]) => matching(t.map((title) => ({ title })), q).map((x) => x.title);
  assert.deepEqual(f("Rainbow", "Genius Prismatic Mage", "Rainbow Days", "Rainbow"), ["Rainbow", "Rainbow Days"]);
  assert.deepEqual(f("Frieren: Beyond Journey's End", "Frieren", "One Piece"), ["Frieren"]);
  assert.deepEqual(f("One Piece", "One", "Pi"), []);
});
test("scans : chapitres dans l'ordre, sans doublon d'équipe, hors-série gardés", () => {
  const c = (id: number, chapterNumber: number, sourceOrder: number) => ({ id, name: `Chapitre ${chapterNumber}`, url: `/c?id=${id}`, chapterNumber, sourceOrder });
  const l = chaptersOf([c(4, 2, 4), c(1, 1, 1), c(2, 1, 2), c(3, -1, 3), c(5, -1, 5)]);
  assert.deepEqual(l.map((x) => x.id), ["web~1", "web~3", "web~4", "web~5"]);
  assert.equal(l[0].path, "%2Fc%3Fid%3D1.cbz");
});
