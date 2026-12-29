// Mise à jour réelle sur Mac : l'app fabriquée en trouve une plus récente, la télécharge et se remplace. APP_BIN = l'app à essayer.
import assert from "node:assert/strict";
import { execFileSync as x } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
const { _electron } = createRequire(import.meta.url)("playwright");
const src = path.resolve(process.env.APP_BIN, "../../..");
const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "maj-")));
const app = path.join(tmp, "Applications/Millemedia.app"), bin = path.join(app, "Contents/MacOS/Millemedia"), data = path.join(tmp, "data");
await mkdir(path.dirname(app)); await mkdir(data);
x("ditto", [src, app]);
await writeFile(path.join(data, "settings.json"), JSON.stringify({ libraryDir: path.join(tmp, "biblio"), theme: "dark", updateKey: "essai" }));
const version = () => x("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(app, "Contents/Info.plist")]).toString().trim();
const until = async (what, f, ms = 60_000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } await new Promise((r) => setTimeout(r, 200)); } throw new Error(`${what} : ${JSON.stringify(last)}`); };

async function build(n, serie = 1) {
  const d = path.join(tmp, `v${n}`), a = path.join(d, "Millemedia.app");
  await mkdir(d);
  x("ditto", [src, a]);
  for (const k of ["CFBundleShortVersionString", "CFBundleVersion"]) x("plutil", ["-replace", k, "-string", `${serie}.0.${n}`, path.join(a, "Contents/Info.plist")]);
  x("codesign", ["--force", "--sign", "-", a], { stdio: "ignore" });
  // hdiutil échoue parfois sur une machine chargée (« Resource busy ») : trois essais avant d'abandonner
  for (let k = 1; ; k++) {
    try { x("hdiutil", ["create", "-ov", "-srcfolder", d, "-volname", "Millemedia", "-format", "UDRO", path.join(tmp, `${n}.dmg`)], { stdio: ["ignore", "ignore", "inherit"] }); break; }
    catch (e) { if (k === 3) throw e; await new Promise((r) => setTimeout(r, 3000)); }
  }
  x("ditto", ["-c", "-k", path.join(tmp, `${n}.dmg`), path.join(tmp, `${n}.zip`)]);
  const zip = await readFile(path.join(tmp, `${n}.zip`));
  const dmg = await readFile(path.join(tmp, `${n}.dmg`));
  return { n, tag: `v${serie}.0.${n}`, dmg, dmgDigest: `sha256:${createHash("sha256").update(dmg).digest("hex")}`, zip, digest: `sha256:${createHash("sha256").update(zip).digest("hex")}` };
}
let offer = await build(90001);
const srv = createServer((q, r) => {
  // la première version vient d'une fabrication (clé sans accès aux releases), la seconde d'une release
  if (/\/releases\?/.test(q.url)) return offer.n === 90001 ? r.writeHead(403).end("{}") : r.end(JSON.stringify([{ tag_name: offer.tag, assets: ["Millemedia-puce-Apple.dmg", "Millemedia-Intel.dmg"].map((name) => ({ id: 1, name, state: "uploaded", digest: offer.dmgDigest, size: offer.dmg.length })) }]));
  if (/\/releases\/assets/.test(q.url)) return q.headers.accept === "application/octet-stream" ? r.writeHead(302, { location: "/d" }).end() : r.end("{}");
  if (q.url === "/d") return r.end(offer.dmg);
  if (q.url.startsWith("/f")) return r.end(offer.zip);
  if (q.url.endsWith("/zip")) return r.writeHead(302, { location: "/f" }).end();
  r.end(JSON.stringify(/artifacts/.test(q.url) ? { artifacts: ["Millemedia-puce-Apple", "Millemedia-Intel"].map((name) => ({ id: 1, name, expired: false, digest: offer.digest, size_in_bytes: offer.zip.length })) }
    : { workflow_runs: [{ id: 1, run_number: offer.n, conclusion: "success", repository: { id: 1 }, head_repository: { id: 1 } }] }));
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const launch = async (from = bin) => {
  const e = await _electron.launch({ executablePath: from, env: { ...process.env, MILLEMEDIA_APPS: path.dirname(app), MILLEMEDIA_DATA: data, MILLEMEDIA_MAJ: `http://127.0.0.1:${srv.address().port}` } });
  e.process().stderr.on("data", (d) => { if (/\[maj\]/.test(d)) console.log("  app:", String(d).trim()); });
  const page = await e.firstWindow();
  await page.locator(".side").waitFor();
  return { e, page, state: () => page.evaluate(() => window.bridge.call("updateState", []).then((r) => r.ok)) };
};
try {
  console.log("version de départ", version());
  // lancée depuis ailleurs, comme quand macOS isole une app téléchargée : elle se débloque et se rouvre depuis Applications
  const mark = () => { try { return x("xattr", ["-p", "com.apple.quarantine", app], { stdio: ["ignore", "pipe", "ignore"] }).toString(); } catch { return ""; } };
  x("xattr", ["-w", "com.apple.quarantine", "0081;00000000;Safari;", app]); assert.ok(mark());
  const far = path.join(tmp, "ailleurs/Millemedia.app"); await mkdir(path.dirname(far)); x("ditto", ["--noqtn", src, far]);
  const b = await launch(path.join(far, "Contents/MacOS/Millemedia"));
  await until("mal placée", async () => (await b.state()).misplaced);
  await b.page.locator(".side").getByRole("button", { name: "Réglages" }).click(); await b.page.locator(".volets").getByRole("button", { name: "Fichiers" }).click();
  const left = new Promise((r) => b.e.process().once("exit", r));
  await b.page.getByRole("button", { name: "Réparer et rouvrir" }).click(); await left;
  const back = await until("rouverte depuis Applications", () => x("pgrep", ["-f", bin]).toString().trim().split("\n")[0]);
  assert.equal(mark(), ""); process.kill(Number(back)); await new Promise((r) => setTimeout(r, 1500));
  console.log("ok  débloquée et rouverte depuis Applications");

  let a = await launch();
  await until("téléchargée", async () => (await a.state()).step === "prete" || ((await a.state()).step === "erreur" && Promise.reject(new Error((await a.state()).message))));
  await a.page.locator(".maj").waitFor();
  if (process.env.SHOTS) { await a.page.locator(".side").getByRole("button", { name: "Réglages" }).click(); await a.page.locator(".volets").getByRole("button", { name: "Fichiers" }).click(); await a.page.getByText("Mises à jour", { exact: true }).scrollIntoViewIfNeeded(); await a.page.waitForTimeout(700); await a.page.screenshot({ path: path.join(process.env.SHOTS, "17-maj.png") }); }
  await a.e.close();
  await until("remplacée en quittant", () => version() === "1.0.90001");
  x("codesign", ["--verify", "--deep", "--strict", app]);
  console.log("ok  installée en quittant l'app");

  // le passage de la 1.0 à la 2.0
  offer = await build(90002, 2);
  a = await launch();
  // la nouvelle version, signée autrement, relit les clés sans que macOS demande un mot de passe
  assert.equal(await a.page.evaluate(() => window.bridge.call("init", []).then((r) => r.ok.settings.updateKey)), "essai");
  assert.ok(!(await readFile(path.join(data, "settings.json"), "utf8")).includes('"essai"'));
  console.log("ok  clés chiffrées, relues après la mise à jour");
  // la version 1.0.90001 lit son numéro dans le paquet interne, inchangé ici : c'est le fichier Info.plist qui fait foi
  await until("deuxième version", async () => { const s = await a.state(); return s.step === "prete" && s.version === "2.0.90002"; });
  const gone = new Promise((r) => a.e.process().once("exit", r));
  await a.page.locator(".maj").click();
  await gone;
  await until("remplacée par le bouton", () => version() === "2.0.90002");
  const pid = await until("rouverte", () => x("pgrep", ["-f", bin]).toString().trim().split("\n")[0]);
  process.kill(Number(pid));
  assert.ok(!existsSync(path.join(data, "maj/echec.txt")));
  console.log("ok  installée et rouverte avec le bouton\n\nTout passe.");
} catch (e) { process.exitCode = 1; console.log(`KO  mise à jour\n    ${e.message}`); } finally { srv.close(); }
process.exit();
