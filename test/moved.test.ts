import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Library } from "../src/main/library.ts";
import { findMoved } from "../src/main/moved.ts";

test("fichiers déplacés : retrouvés sans se tromper de série", () => {
  const go = (paths: string[], roots: string[], here: string[]) => Object.fromEntries(findMoved(paths, roots, (p) => roots.includes(p) || here.includes(p)));
  const old = "/Users/a/Desktop/Disque", now = "/Users/a/Disque";
  assert.deepEqual(go([`${old}/Livre/Red/1.mp3`, `${old}/x.mkv`, `${old}/Manga/Real/`, `${old}/perdu.pdf`], [now], [`${now}/Livre/Red/1.mp3`, `${now}/x.mkv`, `${now}/Manga/Real/`]),
    { [`${old}/Livre/Red/1.mp3`]: `${now}/Livre/Red/1.mp3`, [`${old}/x.mkv`]: `${now}/x.mkv`, [`${old}/Manga/Real/`]: `${now}/Manga/Real/` });
  // recopié sur un disque dur d'un autre nom
  assert.deepEqual(go([`${old}/Anime/Hoshi/01.mkv`], ["/Volumes/HDD"], ["/Volumes/HDD/Anime/Hoshi/01.mkv"]), { [`${old}/Anime/Hoshi/01.mkv`]: "/Volumes/HDD/Anime/Hoshi/01.mkv" });
  // même « Saison 1/01.mkv », mais une autre série ; fichier encore là ; disque débranché
  assert.deepEqual(go(["/v/Dark/Saison 1/01.mkv", "/v/01.mkv"], ["/n/Lost"], ["/n/Lost/Saison 1/01.mkv", "/n/Lost/01.mkv"]), {});
  assert.deepEqual(go([`${now}/x.mkv`, "/Volumes/Parti/Disque/Films/x.mkv"], [now], [`${now}/x.mkv`, `${now}/Films/x.mkv`]), {});
});
test("un fichier déjà ajouté à sa nouvelle place rejoint l'ancien, avancement compris", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "am-")); t.after(() => rm(dir, { recursive: true }));
  const lib = new Library(dir); await lib.load();
  const a = await lib.create({ kind: "manga", title: "Vagabond" });
  let it = await lib.addFiles(a.id, [1, 2, 3].map((n) => ({ path: `/old/${n}.cbz`, label: `${n}`, episode: n })));
  const ids = it.files.map((f) => f.id);
  await lib.savePosition(a.id, ids[0], { value: 9, total: 20 });
  it = await lib.addFiles(a.id, [1, 2, 4].map((n) => ({ path: `/new/${n}.cbz`, label: `${n}`, episode: n })));
  await lib.savePosition(a.id, it.files.find((f) => f.path === "/new/2.cbz")!.id, { value: 5, total: 20 });
  assert.equal(await lib.relocate("/old", "/new"), 3);
  it = lib.get(a.id);
  assert.deepEqual(it.files.map((f) => [f.path, f.position?.value]), [["/new/1.cbz", 9], ["/new/2.cbz", 5], ["/new/3.cbz", undefined], ["/new/4.cbz", undefined]]);
  assert.deepEqual(it.files.slice(0, 3).map((f) => f.id), ids);
  assert.equal(await lib.relocate("/old", "/new"), 0);
});
