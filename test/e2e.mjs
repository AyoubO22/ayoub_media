// Essai de bout en bout dans la vraie app, avec un faux disque et une bibliothèque temporaire.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { makeDisk } from "./fixtures.mjs";
const require = createRequire(import.meta.url);
const { _electron } = require("playwright");

const tmp = await mkdtemp(path.join(os.tmpdir(), "ayoub-e2e-"));
const shots = process.env.SHOTS;
const disk = path.join(tmp, "Disque");
await makeDisk(disk);
await mkdir(path.join(tmp, "data"));
await writeFile(path.join(tmp, "data/settings.json"), JSON.stringify({ libraryDir: path.join(tmp, "biblio"), theme: "dark" }));

const launch = async () => {
  const app = await _electron.launch({ executablePath: process.env.APP_BIN || require("electron"), args: [...(process.env.APP_BIN ? [] : ["."]), ...(process.platform === "linux" ? ["--no-sandbox"] : [])], env: { ...process.env, AYOUB_MEDIA_DATA: path.join(tmp, "data") } });
  app.process().stderr.on("data", (d) => { if (/\[(ffmpeg|lecture|pochette)\]/.test(d)) console.log("  app:", String(d).trim()); });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => { console.log("  erreur page:", e.message); process.exitCode = 1; });
  page.on("console", (m) => { if (m.type() === "error" || process.env.DEBUG) console.log("  console:", m.text()); });
  return { app, page };
};
let { app, page } = await launch();
const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${n}.png`) }); };
const pick = (p) => app.evaluate(({ dialog }, r) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [r] }); }, p);
const nav = (n) => page.locator(".side").getByRole("button", { name: n }).click();
const until = async (what, f, ms = 15_000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } await new Promise((r) => setTimeout(r, 100)); } throw new Error(`${what} : ${JSON.stringify(last)}`); };
const items = () => page.evaluate(() => window.bridge.call("init", []).then((r) => r.ok.items));
const item = async (t) => (await items()).find((i) => i.title === t);
const vid = () => page.evaluate(() => { const v = document.querySelector("video"); return { t: v.currentTime, w: v.videoWidth, paused: v.paused, hidden: v.style.visibility === "hidden", src: v.src, err: v.error?.message, audio: v.webkitAudioDecodedByteCount }; });
// deux moitiés indépendantes, à lancer en parallèle : PART=video et PART=reste
const VIDEO = /^(mp4|mkv|série|anime|musique|audiolivre)/;
const only = process.env.PART;
const step = async (name, f) => { if (only && !name.startsWith("*") && VIDEO.test(name) !== (only === "video")) return; const t = Date.now(); try { await f(); console.log(`ok  ${name} (${Date.now() - t} ms)`); } catch (e) { process.exitCode = 1; console.log(`KO  ${name}\n    ${e.message}`); await shot(`echec-${name.replace(/\W+/g, "-")}`); await page.keyboard.press("Escape").catch(() => {}); await page.locator(".reader .r-top .icon").first().click({ timeout: 1000 }).catch(() => {}); } };
const openSheet = async (kind, title) => { await nav(kind); await page.getByRole("button", { name: "Grille" }).click(); await page.locator(".card", { hasText: title }).click(); };
const closeReader = async () => { await page.mouse.move(300, 300); await page.mouse.move(320, 320); await page.getByRole("button", { name: "Fermer le lecteur" }).click(); await page.locator(".reader").waitFor({ state: "detached" }); };

try {
  await step("* accueil vide", async () => { await page.getByText("Tout ce que tu regardes").waitFor(); await shot("01-vide"); });
  await step("* analyse du disque", async () => {
    await nav("Disques");
    await pick(disk);
    await page.getByRole("button", { name: "Ajouter un disque" }).click();
    await page.getByRole("button", { name: /^Ajouter \d+$/ }).waitFor();
    await shot("02-analyse");
    await page.getByRole("button", { name: /^Ajouter \d+$/ }).click();
    await until("fiches créées", async () => (await items()).length >= 9);
    const got = (await items()).map((i) => `${i.kind}|${i.title}|${i.files.length}`).sort();
    assert.deepEqual(got, ["anime|Hoshi|1", "film|La Traversée|1", "film|Orage Lointain|1", "livre|La Lande & le Vent|1", "livre|Le Phare|2", "manga|Kaze|1", "manga|Sora|2", "musique|Rivage|1", "serie|Nuit Blanche|2"]);
    await until("pochettes tirées des fichiers", async () => (await items()).filter((i) => i.cover).length >= 7, 45_000);
  });
  await step("mp4 lu directement, sous-titre voisin en cp1252", async () => {
    await openSheet("Films", "La Traversée");
    await page.locator(".hero .primary").click();
    await until("lecture", async () => { const v = await vid(); return v.t > 1 && v.w === 640 && v.src.includes("/file/"); });
    await page.getByText("Été à la forêt").waitFor();
    await shot("03-video");
    await page.keyboard.press("ArrowRight");
    await until("saut", async () => (await vid()).t > 10);
    await closeReader();
    const f = (await until("position", async () => { const i = await item("La Traversée"); return i.files[0].position && i; }));
    assert.ok(f.files[0].position.value >= 10 && f.status === "encours");
  });
  await step("mkv HEVC 10 bits + AC3 : langue, sous-titres, saut", async () => {
    await openSheet("Films", "Orage Lointain");
    await page.locator(".hero .primary").click();
    await until("lecture", async () => { const v = await vid(); return v.t > 0.5 && v.w > 0 && v.audio > 0 && v.src.includes("/stream/"); }, 25_000);
    await page.getByRole("button", { name: "Audio" }).click();
    await page.getByRole("button", { name: "Français" }).click();
    await until("piste française", async () => { const v = await vid(); return v.src.includes("audio=1") && v.t > 0.5; });
    // atteindre 40 s, puis vérifier que l'image et le sous-titre tombent au même instant
    await page.getByLabel("Position").fill("40");
    const at = await until("saut à 40 s", async () => { const v = await vid(); const o = Number(new URL(v.src).searchParams.get("t")); return o > 30 && !v.hidden && v.t > 0.5 && o + v.t; });
    const sub = Number((await page.locator(".subs").innerText()).match(/\d+/)[0]);
    assert.ok(Math.abs(sub - at) < 2.5 && at >= 39.5, `sous-titre ${sub}, image ${at}`);
    await shot("04-hevc");
    await closeReader();
  });
  await step("série : reprise, épisode suivant, avancement", async () => {
    await openSheet("Séries", "Nuit Blanche");
    await page.locator(".hero .primary").click();
    await until("lecture en copie", async () => { const v = await vid(); return v.t > 0.5 && v.w > 0 && v.src.includes("copy=1"); });
    // images clés toutes les 5 s : un saut doit quand même tomber juste, sans réencodage
    for (const goal of [14, 9]) {
      const before = (await vid()).src;
      await page.getByLabel("Position").fill(String(goal));
      const at = await until(`saut à ${goal} s`, async () => { const v = await vid(); const o = Number(new URL(v.src).searchParams.get("t")); return v.src !== before && v.t > 0.3 && !v.paused && !v.hidden && o + v.t; });
      assert.equal(await page.evaluate(() => { const v = document.querySelector("video"); return v.muted || v.playbackRate !== 1; }), false);
      assert.ok(at >= goal - 0.3 && at < goal + 2, `demandé ${goal}, obtenu ${at}`);
    }
    await page.getByLabel("Position").fill("28");
    await until("passage à l'épisode 2", async () => /S01E02/.test(await page.locator(".r-top").innerText()), 25_000);
    const i = await until("épisode 1 fini", async () => { const x = await item("Nuit Blanche"); return x.files[0].position?.done && x; });
    assert.deepEqual([i.progress, i.status], [1, "encours"]);
    await until("lecture 2", async () => (await vid()).t > 0.5);
    await closeReader();
  });
  await step("anime h264 10 bits", async () => {
    await openSheet("Anime", "Hoshi");
    await page.locator(".hero .primary").click();
    await until("lecture", async () => { const v = await vid(); return v.t > 0.5 && v.w > 0; }, 20_000);
    await closeReader();
  });
  const snd = () => page.evaluate(() => { const a = document.querySelector("audio"); return a && { t: a.currentTime, paused: a.paused, rate: a.playbackRate }; });
  const row = (label) => page.locator(".files .file", { hasText: label });
  await step("musique en fond pendant qu'on navigue", async () => {
    await openSheet("Musique", "Rivage");
    await page.locator(".hero .primary").click();
    await until("lecture", async () => (await snd())?.t > 0.5);
    await nav("Films");
    const a = (await snd()).t;
    await until("continue", async () => (await snd()).t > a + 0.5);
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
    await until("arrêtée", async () => !(await snd()));
  });
  await step("audiolivre : chapitres, vitesse, minuterie, lecture en parallèle, reprise", async () => {
    await openSheet("Livres", "Le Phare");
    await row("Le Phare (1998)").click();
    await until("lecture", async () => (await snd())?.t > 0.5);
    await page.getByRole("button", { name: /Ouvrir le lecteur/ }).click();
    const p = page.locator(".listen-panel");
    await p.getByRole("button", { name: /La lampe/ }).click();
    await until("chapitre 2", async () => (await snd()).t >= 30 && (await page.locator(".ap-what small").innerText()) === "La lampe");
    await p.getByRole("button", { name: "Avancer de 30 secondes" }).click();
    await until("+30 s", async () => (await snd()).t >= 60);
    await p.getByRole("button", { name: "Chapitre précédent" }).click();
    await until("chapitre précédent", async () => (await snd()).t < 40);
    await p.getByRole("button", { name: "1×" }).click(); await p.getByRole("button", { name: "2×", exact: true }).click();
    await until("vitesse", async () => (await snd()).rate === 2);
    await p.getByRole("button", { name: "Minuterie" }).click(); await p.getByRole("button", { name: "Fin du chapitre" }).click();
    await shot("05-audiolivre");
    await page.getByLabel("Position audio").fill("56");
    await until("arrêt en fin de chapitre", async () => { const s = await snd(); return s.paused && s.t > 58 && s.t < 61; });
    // lire le pdf pendant que l'audio tourne
    await p.getByRole("button", { name: "Reculer de 15 secondes" }).click();
    await page.locator(".ap").getByRole("button", { name: "Lecture", exact: true }).click();
    await page.getByRole("button", { name: "Réduire le lecteur" }).click();
    await row("PDF").click();
    await page.getByText("/ 12").waitFor();
    const a = (await snd()).t;
    await until("les deux ensemble", async () => (await snd()).t > a + 1);
    await shot("05-lire-et-ecouter");
    await page.waitForTimeout(1500);
    await closeReader();
    assert.equal((await snd()).paused, false);
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
    const i = await until("suivi", async () => { const x = await item("Le Phare"); return Object.values(x.listenTime ?? {})[0] > 3 && Object.values(x.readTime ?? {})[0] >= 1 && x; });
    const f = i.files.find((x) => x.path.endsWith(".m4b"));
    assert.ok(f.position.value > 40 && f.position.total === 90 && i.status === "encours", JSON.stringify(f));
    await page.getByRole("heading", { name: "Suivi" }).waitFor();
    await shot("05-suivi");
    await row("Le Phare (1998)").click();
    await until("reprise", async () => (await snd())?.t > f.position.value - 4);
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
  });
  await step("manga cbz de droite à gauche, reprise, tome suivant", async () => {
    await openSheet("Mangas", "Sora");
    await page.locator(".hero .primary").click();
    await until("page 1", async () => page.evaluate(() => document.querySelector(".pages img")?.naturalWidth === 600));
    await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft");
    await page.getByText("3 / 6").waitFor();
    await page.getByLabel("Affichage").selectOption("double");
    await until("deux pages", async () => (await page.locator(".pages img").count()) === 2);
    await shot("06-manga");
    await closeReader();
    await until("position", async () => (await item("Sora")).files[0].position?.value === 2 || (await item("Sora")).files[0].position?.value === 3);
    await page.locator(".hero .primary", { hasText: "Reprendre" }).click();
    await page.getByText("2-3 / 6").waitFor();
    await page.keyboard.press("End"); await page.getByText("6 / 6").waitFor(); await page.keyboard.press("ArrowLeft");
    await page.locator(".r-top", { hasText: "Tome 2" }).waitFor();
    await page.getByLabel("Affichage").selectOption("bande");
    await until("bande", async () => (await page.locator(".pages.bande img").count()) === 6);
    await closeReader();
    assert.equal((await item("Sora")).progress, 1);
  });
  await step("dossier d'images", async () => {
    await openSheet("Mangas", "Kaze");
    await page.locator(".hero .primary").click();
    await page.getByText("1 / 6").waitFor();
    await closeReader();
  });
  await step("pdf : pages, recherche, reprise, pochette", async () => {
    await openSheet("Livres", "Le Phare");
    await row("PDF").click();
    await page.getByText("/ 12").waitFor();
    await page.locator(".textLayer").first().waitFor();
    await page.getByLabel("Chercher dans le livre").fill("Page 7");
    await page.getByLabel("Chercher dans le livre").press("Enter");
    await until("page 7", async () => (await page.locator(".pg input").inputValue()) === "7");
    await shot("07-pdf");
    await closeReader();
    await until("position", async () => (await item("Le Phare")).files.some((f) => f.position?.value === 7));
    await row("PDF").click();
    await until("reprise", async () => (await page.locator(".pg input").inputValue()) === "7");
    await closeReader();
  });
  await step("epub : sans script, tourner, thème, reprise", async () => {
    await openSheet("Livres", "La Lande");
    await page.locator(".hero .primary").click();
    const frame = () => page.frameLocator(".epub-box iframe").first();
    await frame().getByText("Chapitre 1").waitFor();
    assert.equal(await page.evaluate(() => window.PWNED), undefined);
    await page.getByRole("button", { name: "Sommaire" }).click();
    await page.locator(".toc").getByRole("button", { name: "Chapitre 2" }).click();
    await until("pourcentage", async () => parseInt(await page.locator(".pct").innerText()) > 20);
    await page.keyboard.press("ArrowRight");
    await page.getByLabel("Teinte").selectOption("sepia");
    await shot("08-epub");
    await closeReader();
    const i = await until("position", async () => { const x = await item("La Lande & le Vent"); return x.files[0].position?.value > 20 && x; });
    assert.equal(i.creator, "Inès Roy");
    await page.locator(".hero .primary").click();
    await until("reprise", async () => parseInt(await page.locator(".pct").innerText()) > 20);
    await closeReader();
  });
  await step("fiche : note, avis, statut, favori", async () => {
    await openSheet("Films", "La Traversée");
    const s = page.getByRole("slider", { name: "Ma note" });
    const b = await s.boundingBox();
    await s.click({ position: { x: b.width * 0.88, y: b.height / 2 } });
    await page.getByRole("textbox", { name: "Mon avis" }).fill("Superbe, **vraiment**.\n\n- la mer\n- le son <img src=x onerror=window.PWNED=2>");
    await page.getByRole("button", { name: "Lire", exact: true }).click();
    await page.locator(".md strong").waitFor();
    await page.locator(".panel .chips").getByRole("button", { name: "Vu" }).click();
    await page.getByRole("button", { name: "Favori", exact: true }).click();
    await page.getByLabel("Étiquettes").fill("mer, avec Lina");
    await page.getByRole("button", { name: "Fermer la fiche" }).click();
    const i = await until("enregistré", async () => { const x = await item("La Traversée"); return x.tags.length === 2 && x.favorite && x; });
    assert.deepEqual([i.rating, i.status, Boolean(i.finishedAt)], [9, "termine", true]);
    assert.equal(await page.evaluate(() => window.PWNED), undefined);
    const md = await readFile(path.join(tmp, "biblio/items/film", `${i.id}.md`), "utf8");
    assert.match(md, /rating: 9/); assert.match(md, /Superbe, \*\*vraiment\*\*/);
  });
  await step("ajout à la main, puis suppression", async () => {
    await nav("Jeux");
    await page.getByRole("button", { name: "Ajouter un jeu" }).click();
    await page.getByLabel("Titre à chercher").fill("Mon jeu à moi");
    await page.getByRole("button", { name: /Créer/ }).click();
    await page.locator(".panel h1", { hasText: "Mon jeu à moi" }).waitFor();
    await page.locator(".panel-top").getByRole("button", { name: "Plus d'actions" }).click();
    await page.getByRole("button", { name: "Supprimer la fiche" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer la fiche" }).click();
    await until("supprimée", async () => !(await item("Mon jeu à moi")));
  });
  await step("import csv en double sans doublon", async () => {
    await writeFile(path.join(tmp, "l.csv"), "Titre;Type;Note;Statut;Fini le\nCeleste;Jeu;5;fini;12/03/2025\nLa Traversée;Film;1;vu;\nAkira;Manga;4,5;lu;2025-06-01\n");
    await pick(path.join(tmp, "l.csv"));
    await nav("Réglages");
    await shot("09-reglages");
    for (let n = 0; n < 2; n++) { await page.getByRole("button", { name: "Choisir un fichier" }).click(); await until("importé", async () => await item("Akira")); await page.waitForTimeout(500); }
    const all = await items();
    assert.equal(all.length, 11);
    const c = all.find((i) => i.title === "Celeste");
    assert.deepEqual([c.kind, c.rating, c.status, c.finishedAt], ["jeu", 10, "termine", "2025-03-12"]);
    assert.equal(all.find((i) => i.title === "Akira").rating, 9);
    assert.equal(all.find((i) => i.title === "La Traversée").rating, 9);
  });
  await step("vues", async () => {
    await nav("Films"); await page.getByRole("button", { name: "Cover Flow" }).click(); await page.waitForTimeout(900); await shot("10-coverflow");
    await nav("Accueil"); await page.waitForTimeout(300); await shot("11-accueil");
    await nav("Journal"); await shot("12-journal"); await nav("Statistiques"); await shot("13-stats");
    await openSheet("Films", "La Traversée"); await page.waitForTimeout(400); await shot("14-fiche");
    await page.keyboard.press("Escape");
    await page.getByLabel("Rechercher dans ma bibliothèque").fill("lina"); await page.locator(".card", { hasText: "La Traversée" }).waitFor();
    await page.evaluate(() => { document.documentElement.dataset.cfTheme = "light"; }); await nav("Films"); await page.getByRole("button", { name: "Cover Flow" }).click(); await page.waitForTimeout(900); await shot("15-clair");
  });
  await step("disque débranché puis déplacé", async () => {
    await rename(disk, `${disk}2`);
    await openSheet("Films", "Orage Lointain");
    await page.locator(".hero .primary").click();
    await page.locator(".toast.bad").first().waitFor();
    await nav("Disques");
    await page.getByText("Débranché").waitFor();
    await pick(`${disk}2`);
    await page.getByRole("button", { name: "Ce dossier a changé de place" }).click();
    await until("chemins", async () => (await items()).every((i) => i.files.every((f) => f.path.startsWith(`${disk}2/`))));
  });
  await step("redémarrage", async () => {
    const before = await items();
    await app.close();
    ({ app, page } = await launch());
    await page.locator(".side").waitFor();
    const clean = (l) => JSON.parse(JSON.stringify(l.sort((a, b) => a.id.localeCompare(b.id)))); // sans les champs vides
    assert.deepEqual(clean(await items()), clean(before));
    assert.equal((await readdir(path.join(tmp, "biblio/items/film"))).filter((n) => n.endsWith(".tmp")).length, 0);
  });
} finally {
  await app.close().catch(() => {});
  await rm(tmp, { recursive: true, force: true });
}
console.log(process.exitCode ? "\nDes étapes ont échoué." : "\nTout passe.");
