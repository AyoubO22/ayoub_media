import assert from "node:assert/strict";
import { test } from "node:test";
import { curl, nameOf, pagesOf, spreadsOf } from "../src/shared/spreads.ts";
const o = (more = {}) => ({ double: true, rtl: true, cover: true, wide: () => false, ...more });
test("double page : couverture seule, puis par deux", () => {
  assert.deepEqual(spreadsOf(6, o()).map(nameOf), ["1", "2-3", "4-5", "6"]);
  assert.deepEqual(spreadsOf(4, o({ cover: false })).map(nameOf), ["1-2", "3-4"]);
  assert.deepEqual(spreadsOf(3, o({ double: false })).map(nameOf), ["1", "2", "3"]);
  assert.deepEqual(spreadsOf(0, o()), []);
});
test("une planche double occupe les deux côtés, coupée dans le bon sens", () => {
  const wide = (i: number) => i === 2;
  assert.deepEqual(spreadsOf(5, o({ wide })).map(nameOf), ["1", "2", "3", "4-5"]);
  assert.deepEqual(spreadsOf(5, o({ wide }))[2], { first: { i: 2, half: 1 }, second: { i: 2, half: 0 } });
  assert.deepEqual(spreadsOf(5, o({ wide, rtl: false }))[2], { first: { i: 2, half: 0 }, second: { i: 2, half: 1 } });
});
test("chaque page apparaît une fois et une seule", () => {
  for (let n = 1; n < 40; n++) for (const cover of [true, false]) assert.deepEqual(spreadsOf(n, o({ cover, wide: (i: number) => i % 7 === 3 })).flatMap(pagesOf), Array.from({ length: n }, (_, i) => i));
});
test("feuille : à plat au début et à la fin, le bord part devant", () => {
  assert.ok(curl(0, 14).every((a) => a === 0) && curl(1, 14).every((a) => a === 180));
  const mid = curl(0.4, 14);
  assert.ok(mid.every((a, k) => !k || a >= mid[k - 1]) && mid[13] > mid[0]);
});
