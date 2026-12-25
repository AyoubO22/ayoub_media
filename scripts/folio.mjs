// Prépare Folio (lecteur de livres en 3D) pour l'app. Son code n'est pas dans ce dépôt : voir folio/LISEZMOI.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const REPO = "https://github.com/proclus381/folio", AT = "0225c886afb2362fe3107d01c3c8d606fd5c18b2";
const cache = path.resolve("node_modules/.cache/folio");

async function swap(file, pairs) {
  let s = await readFile(file, "utf8");
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error(`Folio a changé : « ${a.slice(0, 60)} » introuvable dans ${file}`);
    s = s.replace(a, b);
  }
  await writeFile(file, s);
}

export async function prepareFolio(out) {
  const mine = (await readdir("folio")).sort();
  const hash = createHash("sha256").update(AT).update(await readFile("scripts/folio.mjs"));
  for (const f of mine) hash.update(f).update(await readFile(`folio/${f}`));
  const ready = path.join(cache, hash.digest("hex").slice(0, 16));
  if (!(await stat(path.join(ready, "index.html")).catch(() => null))) {
    const git = path.join(cache, "folio.git"), run = (...a) => execFileSync("git", a, { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1e9 });
    await mkdir(git, { recursive: true });
    try { run("-C", git, "cat-file", "-e", `${AT}^{commit}`); }
    catch { run("init", "-q", "--bare", git); run("-C", git, "fetch", "-q", "--depth", "1", REPO, AT); }
    const tmp = `${ready}.tmp`;
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    execFileSync("tar", ["-x", "-C", tmp], { input: run("-C", git, "archive", AT) });
    execFileSync("git", ["apply", "-p1", path.resolve("folio/folio.patch")], { cwd: tmp, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(tmp) }, stdio: "inherit" });
    await mkdir(path.join(tmp, "js/app"), { recursive: true });
    for (const f of mine.filter((f) => f.endsWith(".js"))) await cp(`folio/${f}`, path.join(tmp, "js/app", f));
    await cp("folio/ajouts.css", path.join(tmp, "css/ajouts.css"));
    for (const f of ["sw.js", ".nojekyll", "manifest.webmanifest"]) await rm(path.join(tmp, f), { force: true });
    // les livres restent où ils sont rangés, et seul celui qu'on lit est montré
    await swap(path.join(tmp, "js/store.js"), [
      ["return tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').getAll()));", "return tx(['books'], 'readonly', (t) => reqP(t.objectStore('books').getAll())).then((l) => l.filter((b) => b.ref === globalThis.ayoub.ref));"],
      ["t.objectStore('books').put(book);\n    t.objectStore('files').put({ id: book.id, blob: fileBlob });", "book.ref = globalThis.ayoub.ref;\n    t.objectStore('books').put(book);"],
      ["export function getFile(id) {", "export function getFile(id) {\n  if (globalThis.ayoub) return globalThis.ayoub.file();"],
    ]);
    // l'app refuse les scripts écrits dans la page : la table d'import est remplacée par de vrais chemins
    await swap(path.join(tmp, "index.html"), [
      [`<script type="importmap">{ "imports": { "three": "./vendor/three/three.module.min.js" } }</script>`, `<link rel="stylesheet" href="css/ajouts.css">`],
      [`<link rel="manifest" href="manifest.webmanifest">\n`, ""],
    ]);
    for (const f of await readdir(path.join(tmp, "js"), { recursive: true })) {
      if (!f.endsWith(".js")) continue;
      const p = path.join(tmp, "js", f), s = await readFile(p, "utf8");
      const t = s.replace(/(from\s+|import\()(['"])three\2/g, `$1$2${path.posix.relative(path.posix.dirname(`js/${f}`), "vendor/three/three.module.min.js")}$2`);
      if (t !== s) await writeFile(p, t);
    }
    await rm(ready, { recursive: true, force: true });
    await cp(tmp, ready, { recursive: true });
    await rm(tmp, { recursive: true, force: true });
  }
  await cp(ready, out, { recursive: true });
}
