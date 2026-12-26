import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { alignBook, heardWords } from "../src/main/align.ts";
import { clock, epubOverlay } from "../src/main/archive.ts";
import { chunkName, langOf, stranger, type BookText } from "../src/shared/sync.ts";
// @ts-ignore fixture en JavaScript
import { makeOverlay } from "./audiobook.mjs";

// hasard reproductible
const rng = (a: number) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Un livre de `n` phrases au vocabulaire courant (peu de mots, donc beaucoup de répétitions), et sa lecture imparfaite. */
function novel(n: number, wrong: number) {
  const r = rng(7);
  const vocab = Array.from({ length: 4000 }, (_, i) => `mot${i.toString(36)}`);
  const word = () => vocab[Math.floor(4000 * r() ** 3)]; // les mots fréquents dominent, comme dans une vraie langue
  const sentences = Array.from({ length: n }, () => `${Array.from({ length: 4 + Math.floor(r() * 18) }, word).join(" ")}.`);
  const truth: number[] = [];
  const tokens: [string, number][] = [];
  let t = 12;
  for (const s of sentences) {
    truth.push(t);
    for (const w of s.slice(0, -1).split(" ")) {
      const x = r();
      if (x > wrong) tokens.push([` ${w}`, t * 1000]); else if (x > wrong / 2) tokens.push([` ${word()}`, t * 1000]);
      t += 0.35;
    }
    t += 0.4;
  }
  return { sentences, truth, tokens, duration: t + 5 };
}

test("aligne un roman entier malgré 25 % d'erreurs de reconnaissance", () => {
  const { sentences, truth, tokens, duration } = novel(9000, 0.25); // environ 110 000 mots
  const book: BookText = { lang: "fr", sections: Array.from({ length: 30 }, (_, k) => ({ index: k + 2, sentences: sentences.slice(k * 300, (k + 1) * 300) })) };
  const half = duration / 2;
  const began = Date.now();
  const d = alignBook(book, [{ id: "a", duration: half }, { id: "b", duration: half }], heardWords(tokens, 0), true);
  assert.ok(Date.now() - began < 15_000, `${Date.now() - began} ms`);
  let ok = 0, seen = 0;
  for (const [k, l] of Object.entries(d.sections)) for (const s of l) { seen++; if (Math.abs(s.s + (s.a === "b" ? half : 0) - truth[(+k - 2) * 300 + s.i!]) < 1) ok++; }
  assert.ok(seen > 8900 && ok / seen > 0.98, `${ok} justes sur ${seen}`);
});

test("un début d'analyse ne cale rien sur la suite du livre", () => {
  const { sentences, tokens } = novel(3000, 0.25);
  const heard = heardWords(tokens.filter(([, ms]) => ms < 300_000), 0);
  const d = alignBook({ lang: "fr", sections: [{ index: 0, sentences: ["Mentions légales.", "Dépôt légal en mars."] }, { index: 1, sentences }] }, [{ id: "a", duration: 20_000 }], heard, false);
  assert.equal(d.sections[0], undefined);
  const last = Math.max(...d.sections[1].map((s) => s.i!));
  assert.ok(last > 45 && last < 75, String(last));
  assert.equal(d.complete, false);
});

test("mots coupés, apostrophes et japonais", () => {
  assert.deepEqual(heardWords([[" L", 0], ["'", 100], ["o", 200], ["céan", 300], [" œu", 400], ["vre", 500], [".", 600]], 10).map((h) => [h.w, h.t]), [["l", 10], ["ocean", 10.2], ["oeuvre", 10.4]]);
  assert.deepEqual(heardWords([["海の", 0]], 0).map((h) => h.w), ["海", "の"]);
});

test("synchronisation fournie par l'EPUB", async (t) => {
  assert.deepEqual(["1:02:03.5", "12.5s", "500ms", "2min", "0:07"].map(clock), [3723.5, 12.5, 0.5, 120, 7]);
  const dir = await mkdtemp(path.join(os.tmpdir(), "am-"));
  t.after(() => rm(dir, { recursive: true }));
  await makeOverlay(path.join(dir, "q.epub"));
  const o = (await epubOverlay(path.join(dir, "q.epub")))!;
  assert.deepEqual(o.audio, ["OEBPS/audio/quai.mp3"]);
  assert.deepEqual(o.sections[1][2], { id: "f3", n: 0, s: 18, e: 21 });
});

test("la langue vient du texte, pas de l'étiquette de l'EPUB", () => {
  const en = "I would have lived in peace but my enemies brought me war and the men of the city have not seen it", fr = "Je suis dans la maison avec les enfants et elle ne vient pas pour nous mais il est sur le toit";
  const book = (lang: string, s: string): BookText => ({ lang, sections: [{ index: 0, sentences: Array(60).fill(s) }] });
  assert.deepEqual([langOf(book("fr", en)), langOf(book("en-US", fr)), langOf(book("und", en)), langOf(book("", "Bonjour")), langOf({ lang: "und", sections: [] })], ["en", "fr", "en", "auto", "auto"]);
  assert.deepEqual([chunkName(3, "en", "en-US"), chunkName(3, "en", "fr"), chunkName(3, "auto", "")], ["3.json", "3-en.json", "3.json"]);
});
test("un audio qui ne dit pas ce livre est signalé, un livre juste ne l'est pas", () => {
  const a = novel(1500, 0.25), other = a.sentences.map((s) => s.replace(/mot/g, "word"));
  const go = (sentences: string[]) => alignBook({ lang: "fr", sections: [{ index: 0, sentences }] }, [{ id: "a", duration: a.duration }], heardWords(a.tokens, 0), true);
  assert.equal(stranger(go(a.sentences), a.duration), false);
  assert.equal(stranger(go(other), a.duration), true);
  assert.equal(stranger(go(other), 170), false); // trop court pour juger
});
