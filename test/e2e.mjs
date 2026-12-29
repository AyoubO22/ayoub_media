// Essai de bout en bout dans la vraie app, avec un faux disque et une bibliothèque temporaire.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { makeDisk, makeLongBook } from "./fixtures.mjs";
import { fakeHearing, makeAudiobook, makeOverlay } from "./audiobook.mjs";
const require = createRequire(import.meta.url);
const { _electron } = require("playwright");

const tmp = await mkdtemp(path.join(os.tmpdir(), "millemedia-e2e-"));
const shots = process.env.SHOTS;
const disk = path.join(tmp, "Disque");
if (process.env.PART !== "voix") await makeDisk(disk);
await mkdir(path.join(tmp, "data"));

// un faux Sony : page de connexion, jetons, jeux et trophées
const sonyServer = http.createServer((q, r) => {
  const u = new URL(q.url, "http://x"), json = (d) => { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify(d)); };
  const played = (titleId, name, playDuration, lastPlayedDateTime) => ({ titleId, name, playDuration, lastPlayedDateTime, category: "ps5_native_game" });
  if (u.pathname === "/stream/movie/tt0000001.json") return void readFile(path.join(tmp, "torrentio.json"), "utf8").then((d) => json(JSON.parse(d)));
  // un faux Suwayomi : une source qui a le manga, une autre en panne
  if (u.pathname === "/api/v1/settings/about") return json({ name: "Suwayomi-Server" });
  if (u.pathname === "/api/graphql") { let b = ""; q.on("data", (d) => { b += d; }); return void q.on("end", () => {
    const { query, variables: v } = JSON.parse(b);
    if (query.includes("fetchChapterPages")) return json({ data: { fetchChapterPages: { pages: [0, 1, 2].map((i) => `/scan/${v.c}/${i}`) } } });
    if (query.includes("fetchMangaAndChapters")) return json({ data: { fetchMangaAndChapters: { chapters: [3, 2, 1].map((n) => ({ id: 70 + n, name: `Chapitre ${n}`, url: `/essai/${n}`, chapterNumber: n, sourceOrder: n })) } } });
    if (query.includes("fetchSourceManga")) return json(v.s === "2" ? { errors: [{ message: "Cloudflare" }] } : { data: { fetchSourceManga: { mangas: [{ id: 5, title: "Autre chose" }, { id: 7, title: "Essai Scan" }] } } });
    json({ data: { sources: { nodes: [{ id: "1", name: "Source A", lang: "fr" }, { id: "2", name: "Source B", lang: "fr" }, { id: "3", name: "Anglaise", lang: "en" }] } } });
  }); }
  if (u.pathname.startsWith("/scan/")) { r.writeHead(200, { "content-type": "image/jpeg" }); return void readFile(path.join(disk, "Mangas/Kaze/Chapitre 1/1.jpg")).then((d) => r.end(d)); }
  if (u.pathname === "/flux.mp4") return void readFile(path.join(disk, "Films/La Traversée (2019).mp4")).then((d) => { r.writeHead(200, { "content-type": "video/mp4", "content-length": d.length }); r.end(d); });
  if (u.pathname === "/en.vtt") { r.writeHead(200, { "content-type": "text/vtt" }); return r.end("WEBVTT\n\n00:00:00.000 --> 00:09:00.000\nEnglish line\n"); }
  if (u.pathname === "/oauth/authorize") { r.writeHead(200, { "content-type": "text/html" }); return r.end('<h1>Faux Sony</h1><a href="/ok">Continuer</a>'); }
  if (u.pathname === "/ok") { r.writeHead(302, { location: "com.scee.psxandroid.scecompcall://redirect?code=abc" }); return r.end(); }
  if (u.pathname === "/oauth/token") return json({ access_token: "a", expires_in: 3600, refresh_token: "b", refresh_token_expires_in: 5e6 });
  if (u.pathname.endsWith("trophySummary")) return json({ accountId: "1", trophyLevel: 120, earnedTrophies: { bronze: 30, silver: 5, gold: 2, platinum: 1 } });
  if (u.pathname.endsWith("/profiles")) return json({ onlineId: "joueur-essai" });
  if (u.pathname.endsWith("/titles")) return json({ titles: [played("P1", "Lune Noire™", "PT42H30M", "2026-03-01T10:00:00Z"), played("P2", "Petit Navire", "PT1H", "2021-03-01T10:00:00Z")] });
  if (u.pathname.endsWith("/trophyTitles")) return json({ totalItemCount: 1, trophyTitles: [{ npCommunicationId: "N1", trophyTitleName: "Lune Noire", trophyTitlePlatform: "PS5", progress: 80, lastUpdatedDateTime: "2026-02-03T10:00:00Z", earnedTrophies: { bronze: 30, platinum: 1 }, definedTrophies: { bronze: 39, platinum: 1 } }] });
  json({});
});
await new Promise((ok) => sonyServer.listen(0, "127.0.0.1", ok));
sonyServer.unref();
await writeFile(path.join(tmp, "data/settings.json"), JSON.stringify({ libraryDir: path.join(tmp, "biblio"), theme: "dark", torrentioManifestUrl: `http://127.0.0.1:${sonyServer.address().port}/manifest.json` }));
// un faux ani-cli, trouvé avant le vrai
const bin = path.join(tmp, "bin"), flux = `http://127.0.0.1:${sonyServer.address().port}`;
await mkdir(bin);
await writeFile(path.join(bin, "ani-cli"), `#!/bin/sh\nprintf 'All links:\\n1080 >${flux}/flux.mp4\\nSelected link:\\n${flux}/flux.mp4\\nAudio:\\n\\nSubtitles:\\n${flux}/en.vtt\\n'\n`, { mode: 0o755 });

const launch = async () => {
  const app = await _electron.launch({ executablePath: process.env.APP_BIN || require("electron"), args: [...(process.env.APP_BIN ? [] : ["."]), ...(process.platform === "linux" ? ["--no-sandbox", ] : [])], env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, MILLEMEDIA_DATA: path.join(tmp, "data"), MILLEMEDIA_SCANS: flux, MILLEMEDIA_PSN: `http://127.0.0.1:${sonyServer.address().port}` } });
  app.process().stderr.on("data", (d) => { if (/\[(ffmpeg|lecture|pochette|voix|torrent)\]/.test(d)) console.log("  app:", String(d).trim()); });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => { console.log("  erreur page:", (e.stack ?? e.message).split("\n").slice(0, 9).join("\n")); process.exitCode = 1; });
  page.on("console", (m) => { if (m.type() === "error" || process.env.DEBUG) console.log("  console:", m.text()); });
  return { app, page };
};
let { app, page } = await launch();
const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${n}.png`) }).catch((e) => console.log("  capture manquée :", n, e.message.split("\n")[0])); };
const pick = (p) => app.evaluate(({ dialog }, r) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [r].flat() }); }, p);
const nav = (n) => page.locator(".side").getByRole("button", { name: n }).click();
const until = async (what, f, ms = 15_000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } await new Promise((r) => setTimeout(r, 100)); } throw new Error(`${what} : ${JSON.stringify(last)}`); };
const items = () => page.evaluate(() => window.bridge.call("init", []).then((r) => r.ok.items));
const item = async (t) => (await items()).find((i) => i.title === t);
const vid = () => page.evaluate(() => { const v = document.querySelector("video"); return { t: v.currentTime, w: v.videoWidth, paused: v.paused, hidden: v.style.visibility === "hidden", src: v.src, err: v.error?.message, audio: v.webkitAudioDecodedByteCount }; });
// quatre parts indépendantes, à lancer en parallèle : PART=video, PART=voix, PART=lecteurs et PART=reste
const VIDEO = /^(mp4|mkv|série|anime|audiolivre)/;
const only = process.env.PART;
const volet = async (n) => { await nav("Réglages"); await page.locator(".volets").getByRole("button", { name: n, exact: true }).click(); };
const step = async (name, f) => { const part = name.startsWith("*") ? "*" : VIDEO.test(name) ? "video" : /^(lire en écoutant|epub long)/.test(name) ? "voix" : /^(manga|dossier|pdf|epub)/.test(name) ? "lecteurs" : "reste"; if (only && part !== only && (part !== "*" || only === "voix")) return; const t = Date.now(); try { await f(); console.log(`ok  ${name} (${Date.now() - t} ms)`); } catch (e) { process.exitCode = 1; console.log(`KO  ${name}\n    ${e.message}`); await shot(`echec-${name.replace(/\W+/g, "-")}`); await page.keyboard.press("Escape").catch(() => {}); await page.locator(".reader .r-top .icon").first().click({ timeout: 1000 }).catch(() => {}); } };
const openSheet = async (kind, title) => { await nav(kind); await page.getByRole("button", { name: "Grille" }).click(); await page.locator(".card").filter({ has: page.locator("b", { hasText: title }) }).click(); };
const place = (re, timeout = 15_000) => page.locator(".rb-pct", { hasText: re }).waitFor({ timeout });
/** Le livre est posé (ou rentré) : plus de pochette en vol, aucune restée cachée. */
const landed = () => until("livre posé", () => page.evaluate(() => !document.querySelector(".book-fly, .reader:is(.arriving, .opening, .leaving)") && [...document.querySelectorAll(".cover")].every((n) => n.style.visibility !== "hidden")));
const closeReader = async () => { await page.mouse.move(300, 300); await page.mouse.move(320, 320); await page.getByRole("button", { name: "Fermer le lecteur" }).click(); await page.locator(".reader").waitFor({ state: "detached" }); await landed(); };
const openLocalVideo = () => page.locator(".hero .primary:not(.streaming-start)");

try {
  await step("* accueil vide", async () => { await page.getByText("Commence ta bibliothèque").waitFor(); await shot("01-vide"); });
  await step("* analyse du disque", async () => {
    await nav("Disques");
    await pick(disk);
    await page.getByRole("button", { name: "Ajouter un disque" }).click();
    await page.getByRole("button", { name: /^Ajouter \d+$/ }).waitFor();
    await shot("02-analyse");
    await page.getByRole("button", { name: /^Ajouter \d+$/ }).click();
    await until("fiches créées", async () => (await items()).length >= 9);
    const got = (await items()).map((i) => `${i.kind}|${i.title}|${i.files.length}`).sort();
    assert.deepEqual(got, ["anime|Hoshi|1", "film|La Traversée|1", "film|Orage Lointain|1", "livre|La Lande & le Vent|1", "livre|Le Phare|2", "manga|Kaze|1", "manga|Mizu|1", "manga|Sora|2", "serie|Nuit Blanche|2"]);
    await until("pochettes tirées des fichiers", async () => (await items()).filter((i) => i.cover).length >= 7, 45_000);
  });
  await step("mp4 lu directement, sous-titre voisin en cp1252", async () => {
    await openSheet("Films", "La Traversée");
    await openLocalVideo().click();
    await until("lecture", async () => { const v = await vid(); return v.t > 1 && v.w === 640 && v.src.includes("/file/"); });
    await page.getByText("Été à la forêt").waitFor();
    await shot("03-video");
    // ouvrir un menu ne déplace pas la barre
    const bar = () => page.locator(".r-bot .seek").evaluate((e) => Math.round(e.getBoundingClientRect().top)), rest = await bar();
    await page.keyboard.press("k");
    for (const n of ["Vitesse", "Sous-titres"]) { await page.getByRole("button", { name: n, exact: true }).click(); await page.locator(".menu-list").waitFor(); assert.equal(await bar(), rest, n); }
    await page.getByRole("button", { name: /Taille, couleur/ }).click(); assert.equal(await bar(), rest);
    await page.getByLabel("Taille", { exact: true }).fill("1.6"); await page.getByLabel("Hauteur").fill("60"); await page.getByRole("button", { name: "Jaune" }).click();
    await page.getByRole("button", { name: "Léger" }).click(); await page.getByRole("button", { name: "Contour" }).click(); await page.waitForTimeout(300); await shot("03-sous-titres");
    const st = await page.locator(".subs").evaluate((e) => { const p = getComputedStyle(e.querySelector("p")), r = e.getBoundingClientRect(); return [p.color, p.backgroundColor, r.bottom / innerHeight]; });
    assert.deepEqual(st.slice(0, 2), ["rgb(255, 228, 92)", "rgba(0, 0, 0, 0.55)"]); assert.ok(Math.abs(st[2] - 0.4) < 0.02, String(st[2]));
    const box = await page.locator(".menu-list").boundingBox(); assert.ok(box.y >= 0 && box.x >= 0 && box.x + box.width <= await page.evaluate(() => innerWidth));
    await page.getByRole("button", { name: "Remettre par défaut" }).click();
    await page.keyboard.press("Escape"); await page.keyboard.press("k");
    await page.keyboard.press("ArrowRight");
    await until("saut", async () => (await vid()).t > 10);
    await closeReader();
    const f = (await until("position", async () => { const i = await item("La Traversée"); return i.files[0].position && i; }));
    assert.ok(f.files[0].position.value >= 10 && f.status === "encours");
  });
  await step("mp4 par torrent, proposé par Torrentio", async () => {
    const { default: WebTorrent } = await import("webtorrent"), { Server } = await import("bittorrent-tracker");
    const tracker = new Server({ udp: false, ws: false, stats: false });
    await new Promise((ok) => tracker.listen(0, "127.0.0.1", ok));
    const announce = `http://127.0.0.1:${tracker.http.address().port}/announce`;
    const seeder = new WebTorrent({ dht: false, lsd: false, natUpnp: false, natPmp: false });
    const torrent = await new Promise((ok, ko) => { seeder.on("error", ko); seeder.seed(path.join(disk, "Films/La Traversée (2019).mp4"), { announce: [announce] }, ok); });
    try {
      await writeFile(path.join(tmp, "torrentio.json"), JSON.stringify({ streams: [{ title: "Essai", infoHash: torrent.infoHash, fileIdx: 0, sources: [`tracker:${announce}`] }] }));
      const made = await page.evaluate(() => window.bridge.call("create", [{ kind: "film", title: "Essai Torrent", source: { catalog: "imdb", id: "tt0000001" } }]).then((r) => r.ok));
      const found = await page.evaluate((id) => window.bridge.call("torrentioStreams", [id]).then((r) => r.ok ?? r), made.id);
      assert.equal(found.length, 1, JSON.stringify(found));
      const got = await page.evaluate((src) => new Promise((ok) => {
        const v = document.createElement("video");
        v.onloadeddata = () => ok({ largeur: v.videoWidth }); v.onerror = async () => ok({ erreur: (await window.bridge.call("torrentPlaybackError", [src])).ok ?? v.error?.message });
        v.muted = true; v.src = src;
      }), found[0].url);
      assert.deepEqual(got, { largeur: 640 });
      await page.evaluate((id) => window.bridge.call("remove", [id]), made.id);
    } finally { await new Promise((ok) => seeder.destroy(ok)); await new Promise((ok) => tracker.close(ok)); }
  });
  await step("mkv HEVC 10 bits + AC3 : langue, sous-titres, saut", async () => {
    await openSheet("Films", "Orage Lointain");
    await openLocalVideo().click();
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
    await openLocalVideo().click();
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
    await page.getByRole("button", { name: /^Ouvrir/ }).click();
    await until("lecture", async () => { const v = await vid(); return v.t > 0.5 && v.w > 0; }, 20_000);
    await closeReader();
  });
  await step("anime : sous-titres trouvés en ligne, gardés, et cherchés à la main", async () => {
    await app.evaluate(({ net }) => {
      globalThis.os = []; globalThis.vraiFetch = net.fetch; const vrai = net.fetch.bind(net);
      net.fetch = async (u, i) => {
        u = String(u); if (!/opensubtitles|sous-titres\.example/.test(u)) return vrai(u, i);
        globalThis.os.push(u); const q = new URL(u).searchParams;
        if (u.includes("/subtitles?")) return new Response(JSON.stringify({ data: q.get("moviehash") ? [{ attributes: { moviehash_match: true, files: [{ file_id: 9 }], feature_details: {} } }] : [] }));
        if (u.endsWith("/download")) return new Response(JSON.stringify({ link: "https://sous-titres.example/9" }));
        return new Response("1\n00:00:00,000 --> 00:09:00,000\nTrouvé en ligne\n");
      };
    });
    await volet("En ligne"); await page.getByLabel("Clé API OpenSubtitles", { exact: true }).fill("cle"); await page.getByLabel("Clé API OpenSubtitles", { exact: true }).blur();
    const asked = () => app.evaluate(() => globalThis.os.length);
    await openSheet("Anime", "Hoshi"); await page.getByRole("button", { name: /^(Ouvrir|Reprendre|Lire|Revoir)/ }).first().click();
    await page.getByText("Trouvé en ligne").waitFor(); const n = await asked(); assert.equal(n, 3);
    await page.getByRole("button", { name: "Sous-titres", exact: true }).click(); await page.getByRole("button", { name: "Français, OpenSubtitles" }).waitFor(); await page.getByRole("button", { name: "Chercher sur OpenSubtitles" }).waitFor(); await shot("03-opensubtitles");
    await page.keyboard.press("Escape"); await closeReader();
    await page.getByRole("button", { name: /^(Ouvrir|Reprendre|Lire|Revoir)/ }).first().click(); await page.getByText("Trouvé en ligne").waitFor(); assert.equal(await asked(), n); await closeReader();
    await app.evaluate(({ net }) => { net.fetch = globalThis.vraiFetch; });
  });
  await step("anime en streaming : français d'OpenSubtitles, anglais d'ani-cli toujours là", async () => {
    await app.evaluate(({ net }) => {
      globalThis.vraiFetch = net.fetch; const vrai = net.fetch.bind(net);
      net.fetch = async (u, i) => {
        u = String(u); if (!/opensubtitles|sous-titres\.example/.test(u)) return vrai(u, i);
        const q = new URL(u).searchParams;
        if (u.includes("/features?")) return new Response(JSON.stringify({ data: [{ attributes: { title: "essai flux", seasons: [{ season_number: 2, episodes: [{ episode_number: 13 }, { episode_number: 14 }] }] } }] }));
        if (u.includes("/subtitles?")) return new Response(JSON.stringify({ data: q.get("episode_number") === "13" && q.get("season_number") === "2" ? [{ attributes: { files: [{ file_id: 9 }], feature_details: { feature_type: "Episode", parent_title: "Essai Flux", season_number: 2, episode_number: 13 } } }] : [] }));
        if (u.endsWith("/download")) return new Response(JSON.stringify({ link: "https://sous-titres.example/9" }));
        return new Response("1\n00:00:00,000 --> 00:09:00,000\nLigne française\n");
      };
    });
    const made = await page.evaluate(() => window.bridge.call("create", [{ kind: "anime", title: "Essai Flux Final Season", total: 12 }]).then((r) => r.ok));
    try {
      await openSheet("Anime", "Essai Flux"); await page.getByRole("button", { name: "Regarder en streaming" }).click();
      await page.getByText("Ligne française").waitFor(); assert.equal(await page.getByText("English line").count(), 0);
      const pick = async (n) => { await page.mouse.move(300, 300); await page.mouse.move(320, 320); await page.getByRole("button", { name: "Sous-titres", exact: true }).click(); await page.getByRole("button", { name: n }).click(); await page.getByRole("button", { name: "Sous-titres", exact: true }).click(); };
      await pick("Anglais, ani-cli"); await page.getByText("English line").waitFor(); assert.equal(await page.getByText("Ligne française").count(), 0);
      await pick("Français, OpenSubtitles"); await page.getByText("Ligne française").waitFor(); await shot("03-streaming-francais");
      await closeReader();
    } finally { await page.evaluate((id) => window.bridge.call("remove", [id]), made.id); await app.evaluate(({ net }) => { net.fetch = globalThis.vraiFetch; }); }
  });
  const snd = () => page.evaluate(() => { const a = document.querySelector("audio"); return a && { t: a.currentTime, paused: a.paused, rate: a.playbackRate }; });
  const row = (label) => page.locator(".files .file", { hasText: label });
  await step("audiolivre en fond pendant qu'on navigue", async () => {
    await openSheet("Livres", "Le Phare");
    await row("Le Phare (1998)").click();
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
    await place(/\/ 12$/);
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
  const pill = (t, timeout) => place(new RegExp(`^${t}$`), timeout);
  const tune = async (...names) => { await page.mouse.move(400, 300); await page.mouse.move(420, 320); await page.getByRole("button", { name: "Réglages de lecture" }).click(); for (const n of names) await page.locator(".pop-card").getByRole("button", { name: n, exact: true }).click(); await page.getByRole("button", { name: "Réglages de lecture" }).click(); };
  const scrubTo = async (name, from, to, during) => { const s = await page.getByRole("slider", { name }).boundingBox(), x = s.x + s.width / 2; await page.mouse.move(x, s.y + s.height * from); await page.mouse.down(); await page.mouse.move(x, s.y + s.height * to, { steps: 6 }); await during?.(); await page.mouse.up(); };
  await step("manga cbz : défilement, page par page de droite à gauche, reprise, tome suivant", async () => {
    await openSheet("Mangas", "Sora");
    await openLocalVideo().click();
    // par défaut, un livre ouvert : la couverture se rabat, puis il ne reste que les pages
    await until("couverture rabattue", () => page.evaluate(() => !!document.querySelector(".book-fly.livre")), 5000);
    await landed(); await pill("1 / 6");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".mg-side")].map((n) => n.className)), ["mg-side r garde", "mg-side l"]);
    await page.waitForTimeout(400); await shot("06-manga-ouvert");
    // fermer pendant l'ouverture : la pochette revient, rien ne reste caché
    await closeReader();
    await openLocalVideo().click(); await page.waitForTimeout(250); await page.keyboard.press("Escape");
    await until("ouverture annulée", async () => !(await page.locator(".reader").count())); await landed();
    await openLocalVideo().click(); await landed();
    await tune("Défilement");
    await until("bande", async () => (await page.locator(".pages.bande [data-p]").count()) === 6 && (await page.locator(".pages.bande img").count()) >= 2);
    await pill("1 / 6"); await page.waitForTimeout(900); await shot("06-manga");
    await page.mouse.move(500, 400); await page.mouse.wheel(0, 1500);
    await until("page suivante", async () => !/^1 /.test(await page.locator(".rb-pct").innerText()));
    await tune("Une page"); await page.keyboard.press("Home"); await pill("1 / 6");
    await until("page seule", () => page.evaluate(() => document.querySelector(".mg-side img")?.naturalWidth === 600));
    await tune("Double"); await page.keyboard.press("ArrowLeft"); await pill("2-3 / 6");
    // la page lue en premier est à droite
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".mg-side")].map((n) => n.className.split(" ")[1])), ["r", "l"]);
    await page.waitForTimeout(300); await shot("06-manga-double");
    await closeReader();
    await until("position", async () => (await item("Sora")).files[0].position?.value === 2);
    await openLocalVideo().filter({ hasText: "Reprendre" }).click();
    await pill("2-3 / 6");
    await page.keyboard.press("End"); await pill("6 / 6"); await page.keyboard.press("ArrowLeft");
    await page.locator(".rb-title", { hasText: "Tome 2" }).waitFor(); await pill("1 / 6");
    await tune("Défilement");
    await until("bande", async () => (await page.locator(".pages.bande [data-p]").count()) === 6);
    await page.waitForTimeout(600);
    await page.evaluate(() => { document.querySelector('[data-p="3"]').scrollIntoView({ block: "center" }); });
    await pill("4 / 6");
    // les tomes de la série sont au bord gauche
    await page.mouse.move(500, 400); await page.getByRole("button", { name: "Sommaire" }).click();
    await page.locator(".toc").getByRole("button", { name: "Tome 1" }).click(); await page.locator(".rb-title", { hasText: "Tome 1" }).waitFor();
    await closeReader();
    assert.equal((await item("Sora")).progress, 1);
  });
  await step("manga en ligne : source, lecture, chapitre suivant, reprise", async () => {
    const made = await page.evaluate(() => window.bridge.call("create", [{ kind: "manga", title: "Essai Scan : suite" }]).then((r) => r.ok));
    try {
      const mine = async () => (await item("Essai Scan : suite"));
      await openSheet("Mangas", "Essai Scan"); await page.getByRole("button", { name: "Lire en ligne" }).click();
      await page.getByText("Source A, 3 chapitres ou tomes").waitFor(); assert.equal(await page.locator("dialog .places li").count(), 1); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("dialog")).borderRadius), "22px"); await shot("06-scans-sources");
      await page.getByText("Source A, 3 chapitres ou tomes").click();
      await page.locator(".rb-title", { hasText: "Chapitre 1" }).waitFor(); await pill("1 / 3");
      await until("image", () => page.evaluate(() => document.querySelector(".manga img")?.naturalWidth > 100));
      await tune("Une page"); await page.keyboard.press("End"); await pill("3 / 3"); await page.keyboard.press("ArrowLeft");
      await page.locator(".rb-title", { hasText: "Chapitre 2" }).waitFor(); await pill("1 / 3"); await page.keyboard.press("ArrowLeft"); await pill("2 / 3"); await shot("06-scans-lecture");
      await closeReader();
      await until("place", async () => { const s = (await mine()).scan; return s.label === "Chapitre 2" && s.position?.value === 2; });
      assert.equal((await mine()).status, "encours"); assert.equal((await mine()).files.length, 0);
      await page.getByRole("button", { name: "Reprendre en ligne, Chapitre 2" }).click();
      await page.locator(".rb-title", { hasText: "Chapitre 2" }).waitFor(); await pill("2 / 3");
      await page.keyboard.press("End"); await pill("3 / 3"); await closeReader();
      // chapitre fini : on reprend au suivant
      await until("fini", async () => (await mine()).scan.position?.done);
      await page.getByRole("button", { name: /^Reprendre en ligne/ }).click(); await page.locator(".rb-title", { hasText: "Chapitre 3" }).waitFor(); await pill("1 / 3");
      await tune("Défilement"); await closeReader();
    } finally { await page.evaluate((id) => window.bridge.call("remove", [id]), made.id); }
  });
  await step("manga en pdf : défilement, aperçu, vignettes, planche double, trackpad, zoom, pochette", async () => {
    await openSheet("Mangas", "Mizu");
    await openLocalVideo().click();
    await until("page dessinée", async () => page.evaluate(() => document.querySelector(".mg-band img")?.naturalHeight > 800));
    await pill("1 / 18"); await page.waitForTimeout(800);
    await page.mouse.move(500, 400);
    await scrubTo("Page", 0.05, 0.6, async () => { await page.locator(".scrub-card img").waitFor(); await page.waitForTimeout(300); await shot("06-manga-apercu"); });
    await until("arrivée", async () => /^1[0-2] /.test(await page.locator(".rb-pct").innerText()));
    await page.getByRole("button", { name: "Toutes les pages" }).click(); await until("vignettes", async () => (await page.locator(".mg-grid img").count()) >= 12); await page.waitForTimeout(400); await shot("06-manga-pages");
    await page.getByRole("button", { name: "Page 17", exact: true }).click(); await pill("17 / 18");
    await tune("Double"); await page.keyboard.press("Home"); await pill("1 / 18");
    const box = await page.locator(".mg-stage").boundingBox(), y = box.height / 2;
    await page.mouse.move(box.width / 2, y);
    // un geste horizontal de trackpad : une page, même si le runner est ralenti
    await page.mouse.wheel(-120, 0);
    await pill("2-3 / 18", 30_000); await page.waitForTimeout(500); await pill("2-3 / 18", 30_000);
    await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft"); await pill("6 / 18");
    // la page 6 est une planche double : elle prend les deux côtés
    await until("planche", async () => (await page.locator(".mg-side img").count()) === 2);
    await page.mouse.click(box.width * 0.9, y); await pill("4-5 / 18");
    await page.mouse.dblclick(box.width / 2, y); await until("zoom", async () => page.locator(".mg-lens.zoomed").count()); await page.keyboard.press("Escape"); await until("dézoom", async () => !(await page.locator(".mg-lens.zoomed").count()));
    await tune("Défilement"); await page.keyboard.press("End"); await pill("18 / 18"); await page.getByRole("button", { name: "Terminer" }).click();
    await page.getByRole("heading", { name: "Tu as fini" }).waitFor(); await shot("06-manga-fin");
    await page.locator(".mg-end").getByRole("button", { name: "Fermer" }).click();
    const i = await until("terminé", async () => { const x = await item("Mizu"); return x.files[0].position?.done && x.cover && x; });
    assert.equal(i.files[0].position.total, 18);
  });
  await step("dossier d'images", async () => {
    await openSheet("Mangas", "Kaze");
    await openLocalVideo().click();
    await pill("1 / 6");
    await closeReader();
  });
  await step("pdf : pages, recherche, aperçu, teinte, reprise, pochette", async () => {
    await openSheet("Livres", "Le Phare");
    await row("PDF").click();
    await place(/\/ 12$/);
    await page.locator(".textLayer").first().waitFor();
    await scrubTo("Position dans le livre", 0.05, 0.4, async () => { await page.locator(".scrub-card img").waitFor(); await shot("07-pdf-apercu"); });
    await until("page 5 ou 6", async () => /^[56] /.test(await page.locator(".rb-pct").innerText()));
    await page.getByRole("button", { name: "Chercher", exact: true }).click();
    await page.getByLabel("Chercher dans le livre").fill("Page 9");
    await page.getByLabel("Chercher dans le livre").press("Enter");
    await place(/^9 /);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Apparence du texte" }).click(); for (const n of ["Sombre", "Sépia"]) { // la page se détache toujours du fond
      await page.getByRole("button", { name: n }).click(); await page.waitForTimeout(300);
      assert.notEqual(...await page.evaluate(() => [".pdfViewer .page", ".rd"].map((q) => { const c = document.createElement("canvas").getContext("2d"); c.fillStyle = getComputedStyle(document.querySelector(q)).backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data.join(); })), n);
      await shot(n === "Sombre" ? "07-pdf-sombre" : "07-pdf");
    }
    await page.keyboard.press("Escape");
    await closeReader();
    await until("position", async () => (await item("Le Phare")).files.some((f) => f.position?.value === 9));
    await row("PDF").click();
    await place(/^9 /);
    await closeReader();
  });
  /** Attend que la page ne bouge plus : une machine chargée met plus longtemps à finir un défilement. */
  const settle = async () => { let was = "", n = 0; await until("page posée", async () => { const now = await page.evaluate(() => { const b = document.querySelector(".book-scroll"); return `${b.scrollTop} ${b.scrollHeight} ${document.querySelector(".rb-pct").innerText}`; }); n = now === was ? n + 1 : 0; was = now; await page.waitForTimeout(80); return n >= 4; }); };
  await step("epub : sans script, défilement, sommaire, aperçu, recherche, apparence, reprise", async () => {
    await openSheet("Livres", "La Lande");
    await openLocalVideo().click();
    const frame = () => page.frameLocator(".epub-box iframe").first();
    const pct = async () => parseInt(await page.locator(".rb-pct").innerText());
    await frame().getByText("Chapitre 1").waitFor();
    assert.equal(await page.evaluate(() => window.PWNED), undefined);
    // la pochette s'est posée sur la page puis a disparu, sans rien laisser de caché
    await landed();
    await page.waitForTimeout(900); await shot("08-epub");
    // tout le livre défile d'un seul tenant, chapitre après chapitre
    await page.mouse.move(600, 400);
    await until("défilement jusqu'au chapitre 2", async () => { await page.mouse.wheel(0, 500); await page.waitForTimeout(60); return /Chapitre 2/.test(await page.locator(".rb-title").innerText()); });
    await settle(); const before = await pct(); assert.ok(before > 15, `${before} %`);
    // plus grand : la ligne lue reste là
    await page.getByRole("button", { name: "Apparence du texte" }).click();
    await page.getByLabel("Taille", { exact: true }).fill("26"); await page.getByRole("button", { name: "Large", exact: true }).click(); await page.getByRole("button", { name: "Sépia" }).click();
    await page.waitForTimeout(1500); await settle(); await shot("08-epub-apparence");
    assert.equal(await page.evaluate(() => { const d = document.querySelector(".epub-box iframe").contentDocument; return getComputedStyle(d.body).fontSize + getComputedStyle(document.querySelector(".book-sheet")).backgroundColor; }), "26pxrgb(246, 236, 212)");
    assert.ok(Math.abs((await pct()) - before) <= 6, `${before} % puis ${await pct()} %`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Sommaire" }).click(); await page.waitForTimeout(300); await shot("08-epub-sommaire");
    await page.locator(".toc").getByRole("button", { name: "Chapitre 3" }).click();
    await until("chapitre 3", async () => /Chapitre 3/.test(await page.locator(".rb-title").innerText()) && (await pct()) > 50);
    await scrubTo("Position dans le livre", 0.7, 0.1, async () => { await until("aperçu", async () => /Chapitre 1[\s\S]*10 %/.test(await page.locator(".scrub-card").innerText())); await shot("08-epub-apercu"); });
    await until("retour au début", async () => (await pct()) < 25);
    await page.getByRole("button", { name: "Chercher", exact: true }).click();
    await page.getByLabel("Chercher dans le livre").fill("chapitre 3"); await page.getByLabel("Chercher dans le livre").press("Enter");
    await page.locator(".hits button").first().waitFor(); await shot("08-epub-recherche"); await page.locator(".hits button").last().click();
    await until("résultat", async () => (await pct()) > 50);
    await closeReader();
    const i = await until("position", async () => { const x = await item("La Lande & le Vent"); return x.files[0].position?.value > 50 && x; });
    assert.ok(!i.files[0].position.done && i.files[0].position.value < 100, `fini trop tôt : ${JSON.stringify(i.files[0].position)}`);
    assert.equal(i.creator, "Inès Roy");
    await openLocalVideo().click();
    await until("reprise", async () => (await pct()) > 50);
    await closeReader();
  });
  const lit = () => page.evaluate(() => {
    const f = [...document.querySelectorAll(".epub-box iframe")].find((x) => x.contentWindow.CSS.highlights.has("voix"));
    if (!f) return null;
    const r = [...f.contentWindow.CSS.highlights.get("voix")][0], q = r.getClientRects()[0], a = f.getBoundingClientRect(), b = document.querySelector(".epub-box").getBoundingClientRect(), x = a.left + q.left + 2;
    return { text: r.toString().replace(/\s+/g, " "), seen: x >= b.left && x <= b.right && a.top + q.top >= b.top - 2 && a.top + q.top < b.bottom, x, y: a.top + q.top + q.height / 2 };
  });
  const attach = async (title, files) => {
    await page.evaluate((t) => window.bridge.call("create", [{ kind: "livre", title: t }]), title);
    await pick(files);
    await openSheet("Livres", title);
    await page.getByRole("button", { name: "Ajouter un fichier" }).click();
    return until("fichiers", async () => { const i = await item(title); return i.files.length === [files].flat().length && i; });
  };
  await step("epub long : tout défile sans trou ni blocage, dans les deux sens, sauts et liens", async () => {
    const f = path.join(tmp, "Le Long Cours.epub"); await makeLongBook(f);
    await attach("Le Long Cours", f);
    await openLocalVideo().click();
    const title = () => page.locator(".rb-title > span:last-child").innerText();
    /** Ce qu'on voit : les lignes à l'écran, et la place du premier passage. */
    const view = () => page.evaluate(() => {
      const b = document.querySelector(".book-scroll"), q = b.getBoundingClientRect(), out = [];
      for (const f of b.querySelectorAll("iframe")) { const r = f.getBoundingClientRect(); if (r.bottom < q.top || r.top > q.bottom) continue; for (const n of f.contentDocument.querySelectorAll("h1, p, img, div")) { const m = n.getBoundingClientRect(); if (r.top + m.bottom > q.top && r.top + m.top < q.bottom) out.push({ t: n.textContent.slice(0, 24), y: r.top + m.top }); } }
      const s = document.elementsFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      return { out, blank: !out.length || !s.some((x) => x.tagName === "IFRAME"), top: b.scrollTop, end: b.scrollTop + b.clientHeight >= b.scrollHeight - 2 };
    });
    await page.frameLocator(".epub-box iframe").first().getByText("Étape 1, passage 1.").waitFor();
    await page.waitForTimeout(900); await page.mouse.move(700, 450);
    // de vraies feuilles : aucune ligne dans l'espace entre deux pages, et les flèches vont de page en page
    const stray = () => page.evaluate(() => {
      const b = document.querySelector(".book-scroll"), top = b.getBoundingClientRect().top, bad = [];
      for (const p of b.querySelectorAll(".book-part")) {
        const f = p.querySelector("iframe"), sheets = [...p.querySelectorAll(".book-sheet")].map((x) => x.getBoundingClientRect()); if (!f) continue;
        const o = f.getBoundingClientRect();
        for (const e of f.contentDocument.querySelectorAll("h1, p, img")) for (const r of e.getClientRects()) if (r.height > 1 && !sheets.some((q) => o.top + r.top >= q.top && o.top + r.bottom <= q.bottom && o.left + r.left >= q.left && o.left + r.right <= q.right)) bad.push([e.textContent.slice(0, 20) || e.tagName, Math.round(r.top), Math.round(r.height)]);
      }
      return { bad: bad.slice(0, 5), sheets: b.querySelectorAll(".book-sheet").length, off: [...b.querySelectorAll(".book-sheet")].map((x) => Math.round(x.getBoundingClientRect().top - top)).find((y) => y > -20) };
    });
    let w0 = await stray(); assert.deepEqual(w0.bad, []); assert.ok(w0.sheets > 5);
    for (let n = 1; n <= 3; n++) { const y = (await view()).top; await page.keyboard.press("ArrowRight"); await until("page suivante", async () => (await view()).top > y + 300); await settle(); w0 = await stray(); assert.deepEqual([w0.bad, Math.abs(w0.off - 13) <= 2], [[], true], JSON.stringify(w0)); }
    await shot("08-epub-feuilles");
    await page.keyboard.press("Home"); await page.evaluate(() => { document.querySelector(".book-scroll").scrollTop = 0; }); await page.waitForTimeout(300);
    const seen = new Set(); let empty = 0, jumps = 0, v = await view();
    const walk = async (d, max) => {
      for (let n = 0; n < max; n++) {
        await page.mouse.wheel(0, d); await page.waitForTimeout(20);
        const w = await view(); if (w.blank) empty++;
        for (const x of w.out) { const m = /^Étape (\d+)/.exec(x.t); if (m) seen.add(Number(m[1])); }
        // un même passage ne doit jamais bouger d'un coup, plus que ce qu'on a fait défiler
        const same = v.out.find((x) => w.out.some((z) => z.t === x.t)); if (same) { const y = w.out.find((z) => z.t === same.t).y - same.y; if (Math.abs(y + d) > Math.abs(d) + 40) jumps++; }
        v = w; if (d > 0 && w.end) return true;
      }
      return false;
    };
    assert.ok(await walk(420, 420), "la fin n'est jamais arrivée");
    console.log(`    descente : ${seen.size} chapitres vus, ${empty} écrans vides, ${jumps} sauts`);
    assert.equal(seen.size, 60); assert.ok(empty <= 2 && jumps === 0);
    empty = jumps = 0; await walk(-420, 80); console.log(`    remontée : ${empty} écrans vides, ${jumps} sauts`); assert.ok(empty <= 2 && jumps <= 1);
    const first = async (re) => until(String(re), async () => { const w = await view(); return re.test(w.out.find((x) => x.y > 40)?.t ?? "") && w; });
    for (const n of [48, 7, 60, 21, 2]) { await page.getByRole("button", { name: "Sommaire" }).click(); await page.locator(".toc").getByRole("button", { name: `Étape ${n}`, exact: true }).click(); await until(`étape ${n}`, async () => (await title()) === `Étape ${n}`); if (n !== 60) await first(new RegExp(`^Étape ${n}$`)); }
    await page.getByRole("button", { name: "Sommaire" }).click(); await page.locator(".toc").getByRole("button", { name: "Étape 3", exact: true }).click(); await first(/^Étape 3$/);
    await page.locator(".epub-box iframe").nth(await page.evaluate(() => [...document.querySelectorAll(".epub-box iframe")].findIndex((f) => f.contentDocument.querySelector("a")))).contentFrame().getByText("Voir la note").click();
    await first(/^La note du chapitre/);
    await until("place connue", async () => parseInt(await page.locator(".rb-pct").innerText()) > 50); await page.waitForTimeout(400);
    const kept = (await view()).out.find((x) => x.y > 50).t;
    await closeReader(); await openLocalVideo().click();
    await until("reprise", async () => (await view()).out.some((x) => x.t === kept));
    await settle(); // les chapitres voisins se posent encore : on juge la place finale, pas une image en route
    const back = await view();
    const rank = back.out.findIndex((x) => x.t === kept);
    assert.ok(rank >= 0 && rank <= 2, `${kept} : rang ${rank}`);
    await closeReader();
  });
  await step("lire en écoutant : analyse, surlignage, page qui suit, clic sur une phrase", async () => {
    const dir = path.join(tmp, "Audio");
    const truth = await makeAudiobook(dir);
    // la vraie reconnaissance vocale tourne sur Mac ; ailleurs, on part de ce qu'elle aurait entendu
    if (process.platform !== "darwin") await fakeHearing(dir, path.join(tmp, "data"), truth);
    const i = await attach("Le Carnet", ["Le Carnet.epub", "Le Carnet 1.mp3", "Le Carnet 2.m4b"].map((n) => path.join(dir, n)));
    const id = (ext) => i.files.find((f) => f.path.endsWith(ext)).id;
    await page.locator(".files .file", { hasText: /epub/i }).first().click();
    await page.frameLocator(".epub-box iframe").first().getByText("Tous droits réservés").waitFor();
    // écouter le livre, texte ouvert : l'app propose d'elle-même de préparer le surlignage
    assert.equal(await page.locator(".ra-pop").count(), 0);
    await closeReader(); await page.locator(".files .file", { hasText: /Le Carnet 1/ }).click();
    await until("écoute", async () => (await snd())?.t > 0.3);
    await openSheet("Livres", "Le Carnet"); await page.locator(".files .file", { hasText: /epub/i }).first().click();
    await page.locator(".ra-pop").waitFor(); await page.getByRole("button", { name: process.platform === "darwin" ? "Préparer le surlignage" : "Reprendre l'analyse" }).waitFor();
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
    await shot("14-voix-avant");
    const began = Date.now();
    await page.getByRole("button", { name: /Analyser l'audiolivre|^Reprendre$/ }).click();
    if (process.platform === "darwin") { await page.locator(".ra > button", { hasText: /Analyse [1-9]/ }).waitFor({ timeout: 120_000 }); await shot("14-voix-pendant"); }
    await until("analyse finie", async () => { const s = await page.evaluate((a) => window.bridge.call("syncState", a).then((r) => r.ok), [i.id, id(".epub")]); if (s.error) { console.log("    erreur :", s.error); throw new Error(s.error); } return s.state === "pret" && s; }, 300_000);
    const total = truth.at(-1).end + truth.filter((x) => x.part === 1).at(-1).end;
    console.log(`    ${Math.round(total)} s d'audio analysées en ${((Date.now() - began) / 1000).toFixed(1)} s, téléchargement compris`);
    const data = await page.evaluate((a) => window.bridge.call("syncData", a).then((r) => r.ok), [i.id, id(".epub")]);
    const got = Object.entries(data.sections).flatMap(([k, l]) => l.map((s) => ({ ...s, k: +k })));
    const off = [];
    // sections 1 à 3 : titre puis phrases, dans l'ordre de l'audio
    for (const [k, list] of [[1, truth.filter((x) => x.part === 1)], [2, truth.filter((x) => x.part === 2).slice(0, 13)], [3, truth.filter((x) => x.part === 2).slice(13)]]) list.forEach((x, n) => {
      const s = got.find((g) => g.k === k && g.i === n);
      off.push(s && s.a === id(x.part === 1 ? ".mp3" : ".m4b") ? s.s - x.start : 99);
      if (Math.abs(off.at(-1)) > 1) console.log(`    décalage ${off.at(-1).toFixed(2)} s : ${x.text}`);
    });
    const abs = off.map(Math.abs).sort((a, b) => a - b);
    console.log(`    ${off.length} phrases ; écart médian ${abs[abs.length >> 1].toFixed(2)} s, 9 sur 10 sous ${abs[Math.floor(abs.length * 0.9)].toFixed(2)} s`);
    assert.ok(abs[abs.length >> 1] < 0.4 && abs[Math.floor(abs.length * 0.9)] < 1, "calage imprécis");
    assert.ok(!got.some((g) => g.k === 0), "la page de titre n'est pas lue");

    await page.getByRole("button", { name: "Lire et écouter" }).click(); // depuis la couverture : début du livre
    const first = await until("surlignage", async () => { const l = await lit(); return l?.seen && l; });
    assert.match(first.text, /Le départ|Madeleine ferma/);
    await shot("14-voix-surligne");
    const at = (t) => page.getByLabel("Position audio").fill(String(Math.round(t + 1)));
    // plus loin dans le même fichier : la page doit suivre
    const far = truth.filter((x) => x.part === 1).at(-2);
    await at(far.start);
    await until("la page suit", async () => { const l = await lit(); return l?.seen && (l.text === far.text || l.text === truth.filter((x) => x.part === 1).at(-1).text); });
    // tourner la page soi-même : elle ne revient pas toute seule
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(1200);
    const hid = await lit();
    assert.ok(!hid?.seen, `la page a été reprise à l'utilisateur : ${JSON.stringify([hid, await page.evaluate(() => { const s = document.querySelector(".book-scroll"); return [s.scrollTop, s.clientHeight, s.scrollHeight, document.querySelector(".rb-tools").innerText]; })])}`);
    await page.getByRole("button", { name: "Suivre la voix" }).click();
    await until("retour au passage lu", async () => (await lit())?.seen);
    // l'autre fichier audio, au milieu du bloc de 5 minutes
    await page.getByRole("button", { name: "Sommaire" }).click();
    await page.locator(".toc").getByRole("button", { name: "Chapitre 4" }).click();
    const frame = { getByText: (t) => page.locator(".epub-box iframe").last().contentFrame().getByText(t) };
    await frame.getByText("Un dessin montrait trois rochers").waitFor();
    await frame.getByText("Un dessin montrait trois rochers").click({ position: { x: 8, y: 8 } });
    const hit = await until("clic sur une phrase", async () => { const l = await lit(); return l?.seen && /carnet noir|Un dessin|Les pages|On y parlait|Madeleine copia/.test(l.text) && l; });
    const now = await page.evaluate(() => document.querySelector("audio").currentTime);
    const real = truth.find((x) => x.text === hit.text);
    assert.ok(now > real.start - 1 && now < real.end + 1.2, `${hit.text} : ${now} au lieu de ${real.start}`);
    await shot("14-voix-clic");
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
    await until("surlignage retiré", async () => !(await lit()));
    await closeReader();
    const kept = await readdir(path.join(tmp, "biblio/sync"));
    assert.equal(kept.length, 1);
    await page.evaluate((x) => window.bridge.call("remove", [x]), i.id);
    assert.equal((await readdir(path.join(tmp, "biblio/sync"))).length, 0);
  });
  await step("lire en écoutant : sommaire ouvert et choisi très vite", async () => {
    const dir = path.join(tmp, "Sommaire");
    await makeAudiobook(dir);
    await attach("Sommaire", path.join(dir, "Le Carnet.epub"));
    await openLocalVideo().click();
    const first = { 1: "Tous droits réservés", 2: "Madeleine ferma", 3: "couverte d'herbe", 4: "elle découvrit un carnet" };
    await page.frameLocator(".epub-box iframe").first().getByText("Tous droits").waitFor();
    // un Mac chargé : c'est là que les sauts et les redimensionnements se croisent
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    for (const [k, wait] of [[4, 0], [2, 20], [3, 40], [1, 60], [4, 80], [3, 100], [2, 130], [4, 160], [1, 200], [3, 250]]) {
      // dans la page elle-même : plus vite que n'importe quelle main
      await page.evaluate(async ([n, ms]) => {
        const toc = () => document.querySelector('[aria-label="Sommaire"][aria-pressed]');
        const pause = () => new Promise((r) => setTimeout(r, ms));
        toc().click();
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        await pause();
        [...document.querySelectorAll(".toc button")].find((b) => b.textContent === `Chapitre ${n}`).click();
        await pause();
      }, [k, wait]);
      await page.waitForTimeout(1300);
      // seulement ce qui commence à l'écran
      const text = await page.evaluate(() => { const b = document.querySelector(".epub-box").getBoundingClientRect(); return [...document.querySelectorAll(".epub-box iframe")].filter((f) => { const r = f.getBoundingClientRect(); return Math.abs(r.top - b.top) < b.height * 0.5; }).map((f) => f.contentDocument.body.textContent).join(" "); });
      assert.ok(text.includes(first[k]), `chapitre ${k} demandé (${wait} ms), obtenu : ${text.trim().slice(0, 50)}`);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await closeReader();
  });
  await step("lire en écoutant : EPUB déjà synchronisé", async () => {
    const f = path.join(tmp, "Petit Quai.epub");
    await makeOverlay(f);
    await attach("Petit Quai", f);
    await openLocalVideo().click();
    await page.frameLocator(".epub-box iframe").first().getByText("Phrase 1 du quai 1").waitFor();
    await page.getByRole("button", { name: "Lire et écouter" }).click();
    await until("première phrase", async () => (await lit())?.text === "Phrase 1 du quai 1.");
    await until("deuxième phrase", async () => (await lit())?.text === "Phrase 2 du quai 1.");
    await page.getByLabel("Position audio").fill("16");
    await until("chapitre suivant", async () => { const l = await lit(); return l?.seen && l.text === "Phrase 2 du quai 2."; });
    await page.getByRole("button", { name: "Arrêter l'écoute" }).click();
    await closeReader();
  });
  await step("fiche : note, avis, statut, favori", async () => {
    await openSheet("Films", "La Traversée");
    const s = page.getByRole("slider", { name: "Ma note" });
    const b = await s.boundingBox();
    await s.click({ position: { x: b.width * 0.88, y: b.height / 2 } });
    await page.getByRole("textbox", { name: "Mon avis" }).fill("Superbe, **vraiment**.\n\n- la mer\n- le son <img src=x onerror=window.PWNED=2>");
    await page.getByRole("textbox", { name: "Mon avis" }).blur();
    await page.locator(".md strong").waitFor();
    await page.locator(".panel .statut").getByRole("button", { name: "Vu" }).click();
    await page.getByRole("button", { name: "Favori", exact: true }).click();
    await page.locator(".panel .details").getByRole("button").click();
    await page.getByLabel("Étiquettes").fill("mer, avec Lina"); await shot("14-fiche-details");
    await page.locator(".panel .details").getByRole("button", { name: "Terminé" }).click(); await page.locator(".panel .details dd", { hasText: "avec Lina" }).waitFor();
    // sans catalogue joignable, la bande-annonce ouvre une recherche YouTube
    await app.evaluate(({ shell }) => { globalThis.vu = []; shell.openExternal = async (u) => { globalThis.vu.push(u); }; });
    await page.getByRole("button", { name: "Bande-annonce" }).click();
    assert.match(await until("bande-annonce", () => app.evaluate(() => globalThis.vu[0])), /^https:\/\/www\.youtube\.com\/results\?search_query=La%20Travers%C3%A9e.*bande-annonce$/);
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
    for (const [k, v] of ["Général", "En ligne", "Catalogues", "Fichiers", "Comptes"].entries()) { await volet(v); await page.waitForTimeout(150); await shot(`09-reglages-${k}`); }
    for (let n = 0; n < 2; n++) { await page.getByRole("button", { name: "Choisir un fichier" }).click(); await until("importé", async () => await item("Akira")); await page.waitForTimeout(500); }
    const all = await items();
    assert.equal(all.length, 11);
    const c = all.find((i) => i.title === "Celeste");
    assert.deepEqual([c.kind, c.rating, c.status, c.finishedAt], ["jeu", 10, "termine", "2025-03-12"]);
    assert.equal(all.find((i) => i.title === "Akira").rating, 9);
    assert.equal(all.find((i) => i.title === "La Traversée").rating, 9);
  });
  await step("export MyAnimeList lâché dans la fenêtre, puis plus récent", async () => {
    const f = path.join(tmp, "animelist.xml"), xml = (n) => `<?xml version="1.0"?><myanimelist><myinfo></myinfo><anime><series_animedb_id>999999901</series_animedb_id><series_title><![CDATA[Essai Un 2nd Season]]></series_title><series_episodes>12</series_episodes><my_watched_episodes>${n}</my_watched_episodes><my_status>Watching</my_status></anime></myanimelist>`;
    const go = async (n) => { await writeFile(f, xml(n)); return page.evaluate((p) => window.bridge.call("dropFiles", [[p], null, null]).then((r) => r.ok), f); };
    assert.deepEqual(await go(3), { source: "MyAnimeList", added: 1, updated: 0, skipped: 0 });
    assert.deepEqual(await go(5), { source: "MyAnimeList", added: 0, updated: 1, skipped: 0 });
    assert.deepEqual(await go(2), { source: "MyAnimeList", added: 0, updated: 0, skipped: 1 });
    const i = await item("Essai Un 2nd Season"); assert.deepEqual([i.progress, i.status, i.kind], [5, "encours", "anime"]);
    await page.evaluate((x) => window.bridge.call("remove", [x]), i.id);
  });
  await step("vues", async () => {
    await nav("Films"); await page.getByRole("button", { name: "Cover Flow" }).click(); await page.waitForTimeout(900); await shot("10-coverflow");
    await nav("Accueil"); await page.waitForTimeout(300); await shot("11-accueil");
    await nav("Journal"); await shot("12-journal"); await nav("Statistiques"); await page.waitForTimeout(1100); await shot("13-stats");
    await openSheet("Films", "La Traversée"); await page.waitForTimeout(400); await shot("14-fiche");
    await page.keyboard.press("Escape");
    await page.getByLabel("Rechercher dans ma bibliothèque").fill("lina"); await page.locator(".card", { hasText: "La Traversée" }).waitFor();
    await page.evaluate(() => { document.documentElement.dataset.cfTheme = "light"; }); await nav("Films"); await page.getByRole("button", { name: "Cover Flow" }).click(); await page.waitForTimeout(900); await shot("15-clair");
  });
  await step("journal, bulles et couleurs", async () => {
    await page.evaluate(() => { document.documentElement.dataset.cfTheme = "dark"; });
    await nav("Journal");
    const day = page.locator(".calendar > .sheet .day.full"); await day.first().waitFor();
    await day.first().click(); await page.locator(".left .line", { hasText: "La Traversée" }).waitFor();
    const month = () => page.locator(".calendar > .sheet h2").innerText(), now = await month();
    await page.getByRole("button", { name: "Mois précédent" }).click(); await page.locator(".leaf").waitFor({ state: "detached" });
    await until("page tournée", async () => (await month()) !== now);
    await page.getByRole("button", { name: "Revenir à aujourd'hui" }).click(); await until("mois en cours", async () => (await month()) === now && !(await page.locator(".leaf").count()));
    assert.equal(await page.locator(".left canvas").count(), 0);
    await nav("Statistiques"); await until("bulles", async () => (await page.locator(".bubble").count()) >= 3); await page.waitForTimeout(700);
    const clash = await page.locator(".bubble").evaluateAll((l) => l.map((b) => b.getBoundingClientRect()).some((a, i, all) => all.slice(i + 1).some((b) => Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) < (a.width + b.width) / 2 - 1)));
    assert.equal(clash, false, "des bulles se chevauchent");
    await page.locator(".bubble", { hasText: "Mangas" }).click(); await page.locator("h1", { hasText: /mangas?$/ }).waitFor();
    await volet("Général"); const ink = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--h4").trim()), red = await ink();
    await page.getByRole("button", { name: "Bleu", exact: true }).click(); assert.notEqual(await ink(), red);
    assert.equal(await page.evaluate(() => localStorage.getItem("palette")), "bleu"); await page.getByRole("button", { name: "Rouge", exact: true }).click();
  });
  await step("cover flow : une fiche ajoutée ou déplacée reste visible", async () => {
    await nav("Jeux"); await page.getByRole("button", { name: "Cover Flow" }).click();
    const seen = () => page.evaluate(() => [...document.querySelectorAll(".cf-card")].map((c) => ({ t: c.getAttribute("aria-label"), v: getComputedStyle(c).visibility, o: Number(c.style.opacity) })));
    await until("un seul jeu", async () => (await seen()).length === 1);
    // l'app est déjà affichée quand la fiche arrive en tête
    await page.evaluate(() => window.bridge.call("create", [{ kind: "jeu", title: "Phantom Essai" }]));
    const two = await until("deux jeux", async () => { const l = await seen(); return l.length === 2 && l; });
    assert.match(two[0].t, /Phantom Essai/);
    assert.ok(two.every((c) => c.v === "visible" && c.o > 0.5), JSON.stringify(two));
    // sans pochette, le titre doit se lire
    assert.match(await page.locator(".cf-card .cf-face").first().innerText(), /Phantom Essai/);
    // même nombre de fiches, autre ordre
    await page.getByLabel("Trier par").selectOption("titre"); await page.waitForTimeout(300);
    assert.ok((await seen()).every((c) => c.v === "visible"));
    await page.getByLabel("Trier par").selectOption("recent");
    const id = (await item("Phantom Essai")).id;
    await page.evaluate((x) => window.bridge.call("remove", [x]), id);
    await until("retirée", async () => { const l = await seen(); return l.length === 1 && l[0].v === "visible"; });
  });
  await step("playstation : connexion, jeux, platine, fiche supprimée", async () => {
    await volet("Comptes");
    await page.getByRole("button", { name: "Se connecter à PlayStation" }).click();
    const sony = await until("fenêtre de Sony", async () => app.windows().find((w) => w.url().includes("/oauth/authorize")));
    await sony.getByRole("link", { name: "Continuer" }).click().catch(() => {}); // la fenêtre se ferme pendant le clic
    await page.getByText("joueur-essai", { exact: true }).waitFor();
    await page.locator(".toast", { hasText: "PlayStation : 2 jeux ajoutés" }).waitFor();
    assert.equal(app.windows().length, 1);
    await page.getByText("1 platine, 2 or").waitFor(); await page.getByRole("heading", { name: "PlayStation", exact: true }).scrollIntoViewIfNeeded(); await shot("18-playstation");
    const g = await item("Lune Noire");
    assert.deepEqual([g.status, g.progress, g.platform, g.trophies, g.finishedAt], ["termine", 42.5, "PlayStation 5", { earned: 31, total: 40, platinum: true }, "2026-02-03"]);
    await openSheet("Jeux", "Lune Noire"); await page.locator(".won .platine").waitFor(); await page.waitForTimeout(500); await shot("18-platine"); await page.keyboard.press("Escape");
    await nav("Jeux"); await page.getByRole("button", { name: "Platine", exact: true }).click(); await page.getByRole("button", { name: "Grille" }).click();
    await until("un platine", async () => (await page.locator(".card").count()) === 1 && (await page.locator(".card-platine").count()) === 1); await shot("18-filtre");
    await page.getByRole("button", { name: "Tout", exact: false }).first().click();
    const old = (await item("Petit Navire")).id;
    await page.evaluate((x) => window.bridge.call("remove", [x]), old);
    const again = await page.evaluate(() => window.bridge.call("psnSync", []));
    assert.deepEqual(again.ok, { added: 0, updated: 0 });
    assert.equal(await item("Petit Navire"), undefined);
    await page.evaluate((x) => window.bridge.call("remove", [x]), g.id);
    await page.evaluate(() => window.bridge.call("psnDisconnect", []));
    await page.getByRole("button", { name: "Cover Flow" }).click();
  });
  await step("mises à jour : réglages et bouton", async () => {
    await volet("Fichiers"); await page.getByText("Mises à jour", { exact: true }).scrollIntoViewIfNeeded();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("event", "update", { current: "1.0.1", step: "prete", version: "1.0.2" }));
    await page.locator(".maj").waitFor(); await page.getByRole("button", { name: "Redémarrer et installer" }).waitFor();
    await page.getByText("Version 1.0.2 prête").waitFor(); await page.waitForTimeout(600); await shot("17-reglages-maj");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("event", "update", { current: "1.0.1", step: "ajour" }));
    await page.locator(".maj").waitFor({ state: "detached" });
  });
  await step("fichiers lâchés, menu du clic droit", async () => {
    await mkdir(path.join(tmp, "Lâchés"));
    await writeFile(path.join(tmp, "Lâchés/Vagues T01.cbz"), await readFile(path.join(disk, "Mangas/Sora T01.cbz")));
    await writeFile(path.join(tmp, "Lâchés/notes.txt"), "rien");
    const n = await page.evaluate((p) => window.bridge.call("dropFiles", [[p], null, "manga"]), path.join(tmp, "Lâchés"));
    assert.equal(n.ok, 1);
    const v = await until("ajouté", async () => item("Vagues")); assert.equal(v.kind, "manga");
    assert.match((await page.evaluate((p) => window.bridge.call("dropFiles", [[p], null, null]), path.join(tmp, "Lâchés/notes.txt"))).error, /Aucun fichier/);
    // le vrai geste : un fichier du Finder arrive avec son chemin
    await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "x.txt")); window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: d })); });
    await page.locator(".drop").waitFor(); await shot("16-depot");
    await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "x.txt")); window.dispatchEvent(new DragEvent("drop", { dataTransfer: d })); });
    await page.locator(".drop").waitFor({ state: "detached" });
    await app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.lastMenu = this; }; });
    await nav("Mangas"); await page.getByRole("button", { name: "Grille" }).click();
    await page.locator(".card", { hasText: "Vagues" }).click({ button: "right" });
    const labels = await until("menu", () => app.evaluate(() => globalThis.lastMenu?.items.map((x) => x.label)));
    assert.ok(labels.includes("Voir la fiche") && labels.includes("Favori") && labels.includes("Montrer dans le Finder"), labels.join());
    await app.evaluate(() => globalThis.lastMenu.items.find((x) => x.label === "Favori").click());
    await until("favori", async () => (await item("Vagues")).favorite);
    await page.evaluate((x) => window.bridge.call("remove", [x]), v.id);
  });
  await step("disque débranché puis déplacé", async () => {
    await rename(disk, `${disk}2`);
    await openSheet("Films", "Orage Lointain");
    await openLocalVideo().click();
    await page.locator(".toast.bad").first().waitFor();
    await nav("Disques");
    await page.getByText("Débranché").waitFor();
    await pick(`${disk}2`);
    await page.getByRole("button", { name: "Ce dossier a changé de place" }).click();
    await until("chemins", async () => (await items()).every((i) => i.files.every((f) => f.path.startsWith(`${disk}2/`))));
  });
  await step("disque déplacé puis ajouté de nouveau : retrouvé sans doublon", async () => {
    const before = await items(), root = path.join(tmp, "Ailleurs", path.basename(`${disk}2`));
    await mkdir(path.dirname(root)); await rename(`${disk}2`, root); await pick(root);
    await page.getByRole("button", { name: "Ajouter un disque ou un dossier" }).click();
    await page.locator(".toast", { hasText: "fichiers déplacés retrouvés" }).waitFor();
    await until("chemins", async () => (await items()).every((i) => i.files.every((f) => f.path.startsWith(`${root}/`))));
    const count = (l) => l.map((i) => [i.id, i.files.map((f) => f.id + (f.position?.value ?? ""))]).sort();
    assert.deepEqual(count(await items()), count(before));
    await until("analyse finie", async () => !(await page.getByText(/^\d+ fichiers…$/).count()));
  });
  await step("redémarrage", async () => {
    const before = await items(), secret = () => page.evaluate(() => window.bridge.call("init", []).then((r) => r.ok.settings.igdbSecret));
    await page.evaluate(() => window.bridge.call("setSettings", [{ igdbSecret: "cle-tres-secrete" }]));
    await app.close();
    ({ app, page } = await launch());
    await page.locator(".side").waitFor();
    // sur Mac, la clé est chiffrée dans le fichier et relue grâce au Trousseau
    assert.equal(await secret(), "cle-tres-secrete");
    if (process.platform === "darwin") { assert.ok(!(await readFile(path.join(tmp, "data/settings.json"), "utf8")).includes("cle-tres-secrete")); assert.equal(await page.evaluate(() => window.bridge.call("keysTrouble", []).then((r) => r.ok)), ""); }
    await page.evaluate(() => window.bridge.call("setSettings", [{ igdbSecret: "" }])); assert.equal(await secret(), "");
    const clean = (l) => JSON.parse(JSON.stringify(l.sort((a, b) => a.id.localeCompare(b.id)))); // sans les champs vides
    assert.deepEqual(clean(await items()), clean(before));
    assert.equal((await readdir(path.join(tmp, "biblio/items/film"))).filter((n) => n.endsWith(".tmp")).length, 0);
  });
  await step("épisodes : à voir, sorties, avancement, suite", async () => {
    await app.close();
    const H = 3_600_000, now = Date.now(), eps = (s, l) => l.map((h, k) => ({ s, n: k + 1, name: `Titre ${s}.${k + 1}`, t: h === null ? null : now + h * H }));
    const fiche = (id, kind, title, more) => writeFile(path.join(tmp, `biblio/items/${kind}/${id}.md`), `---\nid: "${id}"\nkind: "${kind}"\ntitle: "${title}"\nsource: {"catalog":"${kind === "serie" ? "tvmaze" : "anilist"}","id":"1"}\naddedAt: "2026-01-01T00:00:00Z"\n${more}\n---\n`);
    await fiche("les-quais", "serie", "Les Quais", 'status: "encours"\nprogress: 3\nfiles: [{"id":"f1","path":"/absent/Les Quais S02E03.mkv","label":"S2 E3","season":2,"episode":3}]');
    await fiche("hoshi-no-umi", "anime", "Hoshi no Umi", 'status: "termine"\nfinishedAt: "2026-02-01"');
    await fiche("yoru-no-hi", "anime", "Yoru no Hi", 'status: "encours"\nprogress: 7\ntotal: 12');
    const sched = { checked: now, eps: [] };
    await writeFile(path.join(tmp, "data/episodes.json"), JSON.stringify({ told: now - 30 * H, all: {
      "les-quais": { ...sched, ref: "tvmaze:1", ended: false, eps: [...eps(1, [-9000, -8900, -8800]), ...eps(2, [-300, -170, -5, 50, null])] },
      "hoshi-no-umi": { ...sched, ref: "anilist:1", ended: true, eps: eps(1, [-20000, -19000]), sequel: { id: "2", title: "Hoshi no Umi 2", status: "encours", year: 2026 } },
    } }));
    ({ app, page } = await launch());
    await page.getByRole("heading", { name: "Nouveaux épisodes" }).waitFor();
    await page.locator(".news", { hasText: "3 épisodes, le dernier" }).waitFor();
    await page.locator(".news", { hasText: "Suite en cours de diffusion" }).waitFor();
    await page.locator(".news", { hasText: "S2 É4" }).waitFor();
    await page.locator(".toast", { hasText: "Les Quais, S2 É3 : Titre 2.3 est sorti" }).waitFor();
    await shot("15-nouveaux-episodes");
    await openSheet("Séries", "Les Quais");
    const eps1 = page.locator(".eps");
    await eps1.getByText("S2 É1 : Titre 2.1").waitFor();
    await eps1.getByRole("button", { name: "Vu", exact: true }).click();
    await until("un de plus", async () => (await item("Les Quais")).progress === 4);
    await shot("15-fiche-serie");
    // finir le fichier S2E3 mène au 6e épisode, sans terminer une série qui continue
    await page.evaluate(() => window.bridge.call("savePosition", ["les-quais", "f1", { value: 99, total: 100, done: true }]));
    await until("rang du fichier", async () => { const i = await item("Les Quais"); return i.progress === 6 && i.status === "encours"; });
    await eps1.getByText("Tu es à jour.").waitFor();
    await eps1.getByRole("button", { name: /Titre 2\.2/ }).click();
    await until("retour en arrière", async () => (await item("Les Quais")).progress === 4);
    assert.ok(await eps1.getByRole("button", { name: /Titre 2\.4/ }).isDisabled());
    await openSheet("Anime", "Hoshi no Umi");
    await eps1.getByText("Tout est vu.").waitFor();
    await eps1.getByText("Hoshi no Umi 2").waitFor();
  });
  await step("en ligne : plateformes officielles, mes préférées d'abord, question au retour", async () => {
    await app.evaluate(({ net, shell }) => {
      globalThis.vu = []; shell.openExternal = async (u) => { globalThis.vu.push(u); };
      const vrai = net.fetch.bind(net);
      net.fetch = async (u, i) => (String(i?.body ?? "").includes("externalLinks") ? new Response(JSON.stringify({ data: { Media: { externalLinks: [{ site: "Netflix", url: "https://example.com/serie", type: "STREAMING" }, { site: "Crunchyroll", url: "https://example.com/cr", type: "STREAMING" }], streamingEpisodes: [{ title: "Episode 8 - La nuit", site: "Crunchyroll", url: "https://example.com/8" }] } } })) : vrai(u, i));
    });
    await volet("En ligne"); await page.getByRole("group", { name: "Mes plateformes" }).getByRole("button", { name: "Crunchyroll" }).click(); await page.waitForTimeout(350);
    // un choix fait reste lisible, souris dessus ou non
    const seen = () => page.getByRole("button", { name: "Crunchyroll" }).evaluate((e) => { const x = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), lum = (c) => { x.fillStyle = c; x.fillRect(0, 0, 1, 1); return x.getImageData(0, 0, 1, 1).data[1]; }, s = getComputedStyle(e); return Math.abs(lum(s.color) - lum(s.backgroundColor)); });
    assert.ok((await seen()) > 150, `survolé ${await seen()}`); await page.mouse.move(2, 2); await page.waitForTimeout(300); assert.ok((await seen()) > 150, `choisi ${await seen()}`);
    assert.deepEqual(await page.getByRole("group", { name: "Mes plateformes" }).getByRole("button").allInnerTexts(), ["Crunchyroll", "ADN", "Netflix", "Prime Video", "Disney+", "Apple TV+", "Canal+"]);
    await shot("16-plateformes");
    await openSheet("Anime", "Yoru no Hi");
    await page.getByRole("button", { name: "Regarder en ligne" }).click();
    await until("plateformes", async () => (await page.locator(".places b").allInnerTexts()).join() === "Crunchyroll,Netflix");
    await page.locator(".places", { hasText: "droit à l'épisode 8" }).waitFor(); await page.waitForTimeout(300); await shot("16-en-ligne");
    // le lecteur PDF, préchargé, apporte ses styles : ils ne doivent pas repeindre nos fenêtres
    await until("styles du lecteur PDF", () => page.evaluate(() => [...document.styleSheets].some((c) => { try { return [...c.cssRules].some((r) => r.selectorText === ".pdfViewer" || r.cssText.startsWith(".pdfViewer")); } catch { return false; } })));
    assert.deepEqual(await page.locator("dialog[open]").evaluate((d) => { const p = document.createElement("i"); p.style.background = "var(--bg)"; d.append(p); const want = getComputedStyle(p).backgroundColor; p.remove(); const c = getComputedStyle(d); return [c.backgroundColor === want, c.borderTopWidth, c.borderRadius]; }), [true, "0px", "22px"]);
    // un nom très long reste dans la fenêtre
    const wide = await page.locator(".places").evaluate((u) => { const [b, m] = [u.querySelector("b"), u.querySelector("small")], keep = [b.textContent, m.textContent], d = u.closest("dialog"); b.textContent = "Un nom de plateforme vraiment très long ".repeat(3); m.textContent = "Un.titre.sans.espaces.".repeat(12); const r = u.querySelector("button").getBoundingClientRect(), over = d.scrollWidth - d.clientWidth, out = r.right - d.getBoundingClientRect().right; [b.textContent, m.textContent] = keep; return [over, out < 0]; });
    assert.deepEqual(wide, [0, true]);
    await page.locator(".places button").first().click();
    assert.equal(await until("navigateur", () => app.evaluate(() => globalThis.vu[0])), "https://example.com/8");
    await page.evaluate(() => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); });
    await page.locator(".back", { hasText: "Épisode 8 vu ?" }).waitFor(); await shot("16-retour");
    await page.locator(".back").getByRole("button", { name: "Vu", exact: true }).click();
    await until("avancement", async () => (await item("Yoru no Hi")).progress === 8);
    assert.equal(await page.locator(".back").count(), 0);
  });
} finally {
  await app.close().catch(() => {});
  await rm(tmp, { recursive: true, force: true });
}
console.log(process.exitCode ? "\nDes étapes ont échoué." : "\nTout passe.");
