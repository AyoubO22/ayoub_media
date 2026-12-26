import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Library, arrange } from "../src/main/library.ts";
import { bookProgress } from "../src/shared/kinds.ts";

test("cycle complet d'une fiche", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "am-"));
  t.after(() => rm(dir, { recursive: true }));
  const lib = new Library(dir);
  await lib.load();
  const a = await lib.create({ kind: "serie", title: "Lost : les disparus", total: 2, review: "Avis\n---\navec un trait" });
  const b = await lib.create({ kind: "film", title: "Lost : les disparus" });
  assert.equal(a.id, "lost-les-disparus");
  assert.equal(b.id, "lost-les-disparus-2");
  let it = await lib.addFiles(a.id, [{ path: "/x/2.mkv", label: "2", episode: 2 }, { path: "/x/1.mkv", label: "1", episode: 1 }]);
  assert.deepEqual(it.files.map((f) => f.label), ["1", "2"]);
  it = await lib.savePosition(a.id, it.files[0].id, { value: 10, total: 100 });
  assert.equal(it.status, "encours");
  assert.ok(it.startedAt);
  it = await lib.savePosition(a.id, it.files[0].id, { value: 95, total: 100, done: true });
  it = await lib.savePosition(a.id, it.files[1].id, { value: 95, total: 100, done: true });
  assert.deepEqual([it.status, it.progress], ["termine", 2]);
  // revoir le début d'un épisode fini ne l'efface pas
  it = await lib.savePosition(a.id, it.files[0].id, { value: 3, total: 100 });
  assert.equal(it.files[0].position!.done, true);
  assert.equal(await lib.relocate("/x", "/y"), 2);

  await writeFile(path.join(dir, "items/film/casse.md"), "n'importe quoi");
  await lib.flush();
  const again = new Library(dir);
  await again.load();
  assert.deepEqual(again.get(a.id), lib.get(a.id));
  assert.equal(again.get(a.id).files[0].path, "/y/1.mkv");
  assert.equal(again.broken.length, 1);
  assert.equal(await readFile(path.join(dir, "items/film/casse.md"), "utf8"), "n'importe quoi");
  // créer « casse » ne doit pas écraser le fichier illisible
  assert.equal((await again.create({ kind: "film", title: "Casse" })).id, "casse-2");
  await again.update(b.id, { kind: "anime" });
  assert.ok((await readdir(path.join(dir, "items/anime"))).includes(`${b.id}.md`));
  assert.ok(!(await readdir(path.join(dir, "items/film"))).includes(`${b.id}.md`));
});

test("livre avec ebook et audiolivre", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "am-"));
  t.after(() => rm(dir, { recursive: true }));
  const lib = new Library(dir);
  await lib.load();
  const b = await lib.create({ kind: "livre", title: "Phare" });
  let it = await lib.addFiles(b.id, [{ path: "/x/a.epub", label: "EPUB" }, { path: "/x/1.mp3", label: "1" }, { path: "/x/2.mp3", label: "2" }]);
  const id = (l: string) => it.files.find((f) => f.label === l)!.id;
  it = await lib.savePosition(b.id, id("1"), { value: 60, total: 60, done: true });
  assert.equal(it.status, "encours");
  assert.deepEqual(bookProgress(it), { read: 0, listened: 0.5 });
  it = await lib.savePosition(b.id, id("2"), { value: 60, total: 60, done: true });
  assert.equal(it.status, "termine"); // écouté en entier, même sans ouvrir l'epub
  await lib.addTime(b.id, "readTime", 40.4);
  it = await lib.addTime(b.id, "readTime", 20);
  assert.deepEqual(Object.values(it.readTime!), [60]);
});

test("audiolivre numéroté en fin de nom : l'intro d'abord, puis les chapitres dans l'ordre", () => {
  const names = ["Red_Chapter_10_10", "Red_Chapter_1_1", "Red_Chapter_2_2", "Red_Title_and_Intro_0"], files = (l: string[]) => l.map((n) => ({ path: `/x/${n}.mp3` }));
  assert.deepEqual(arrange([{ path: "/x/a.epub" }, ...files(names)]).map((f) => f.path.slice(3)), ["a.epub", "Red_Title_and_Intro_0.mp3", "Red_Chapter_1_1.mp3", "Red_Chapter_2_2.mp3", "Red_Chapter_10_10.mp3"]);
  // un numéro en tête garde la priorité
  assert.deepEqual(arrange(files(["02 Partie 1", "01 Partie 2"])).map((f) => f.path), ["/x/01 Partie 2.mp3", "/x/02 Partie 1.mp3"]);
});
