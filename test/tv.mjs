// L'app Samsung dans une fausse télé : la vraie page, le vrai Mac, et un lecteur de télé imité avec les mêmes règles que celui de Samsung.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { promisify } from "node:util";
const require = createRequire(import.meta.url), { _electron } = require("playwright"), run = promisify(execFile);
const ff = (...a) => run(require("ffmpeg-static"), ["-hide_banner", "-loglevel", "error", "-y", ...a]);

const tmp = await mkdtemp(path.join(os.tmpdir(), "millemedia-tv-")), d = (...p) => path.join(tmp, ...p), shots = process.env.SHOTS;
await mkdir(d("data")); await mkdir(d("v"));
// ---------- une bibliothèque : la sienne, ou celle donnée par BIBLIO pour de belles captures ----------
if (process.env.BIBLIO) await cp(process.env.BIBLIO, d("biblio"), { recursive: true });
const src = (s) => ["-f", "lavfi", "-i", `testsrc2=size=1280x720:rate=24:duration=${s}`], tone = (s, f) => ["-f", "lavfi", "-i", `sine=frequency=${f}:duration=${s}`], x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-g", "48"];
await writeFile(d("s.srt"), Array.from({ length: 60 }, (_, i) => `${i + 1}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i).padStart(2, "0")},900\nRéplique ${i}\n`).join("\n"));
await Promise.all([
  // deux langues et des sous-titres rangés dans le fichier : lu tel quel
  ff(...src(60), ...tone(60, 440), ...tone(60, 660), "-i", d("s.srt"), "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s", ...x264, "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "srt", "-metadata:s:a:0", "language=jpn", "-metadata:s:a:1", "language=eng", "-metadata:s:s:0", "language=fre", d("v/e1.mkv")),
  ff(...src(8), ...tone(8, 440), ...x264, "-pix_fmt", "yuv420p", "-c:a", "aac", d("v/e2.mp4")),
  // son illisible sur une télé
  ff(...src(60), ...tone(60, 440), ...x264, "-pix_fmt", "yuv420p", "-c:a", "flac", d("v/flac.mkv")),
  // image illisible sur une télé
  ff(...src(40), ...tone(40, 440), ...x264, "-pix_fmt", "yuv420p10le", "-c:a", "aac", d("v/dix.mkv")),
]);
// un anime en ligne : un lien que le site refuse sans son référent, comme ceux d'ani-cli
await Promise.all([[1, 40], [2, 8]].map(async ([n, s]) => { await mkdir(d(`ani${n}`)); await ff(...src(s), ...tone(s, 440), ...x264, "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "hls", "-hls_time", "4", "-hls_list_size", "0", d(`ani${n}/i.m3u8`)); }));
let streams = [];
const site = http.createServer((q, r) => {
  const u = new URL(q.url, "http://x").pathname;
  if (u.startsWith("/stream/movie/")) return r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ streams }));
  if (q.headers.referer !== "https://exemple.test/") return r.writeHead(403).end();
  if (u === "/en.vtt") return r.writeHead(200, { "content-type": "text/vtt" }).end("WEBVTT\n\n00:00:00.000 --> 00:09:00.000\nEnglish line\n");
  readFile(d(u)).then((b) => r.writeHead(200, { "content-type": u.endsWith("m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t" }).end(b), () => r.writeHead(404).end());
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
site.unref();
const web = `http://127.0.0.1:${site.address().port}`;
await mkdir(d("bin"));
await writeFile(d("bin/ani-cli"), `#!/bin/sh\nl="${web}/ani$4/i.m3u8"\necho "$4" >> "${d("appels")}"\nprintf "All links:\\n1080 >$l|https://exemple.test/|https://exemple.test|1|\\nSelected link:\\n$l\\nAudio:\\n\\nSubtitles:\\n${web}/en.vtt\\n"\n`, { mode: 0o755 });
const fiche = async (kind, id, title, files, more = "") => {
  await mkdir(d("biblio/items", kind), { recursive: true });
  await writeFile(d("biblio/items", kind, `${id}.md`), `---\nid: "${id}"\ntitle: "${title}"\nkind: "${kind}"\nstatus: "envie"\n${more}addedAt: "2026-12-28T10:00:00.000Z"\nupdatedAt: "2026-12-28T10:00:00.000Z"\nfiles: ${JSON.stringify(files.map(([f, label, x]) => ({ id: f.replace(/\W/g, ""), path: d("v", f), label, ...x })))}\n---\n`);
};
await fiche("anime", "essai", "Série d'essai", [["e1.mkv", "S1 É1", { season: 1 }], ["e2.mp4", "S1 É2", { season: 1 }]]);
await fiche("film", "flac", "Son rare", [["flac.mkv", "flac.mkv"]], "favorite: true\n");
await fiche("film", "dix", "Dix bits", [["dix.mkv", "dix.mkv"]]);
await fiche("anime", "ligne", "Anime en ligne", [], "total: 2\n");
await fiche("film", "torrent", "Film par torrent", [], `source: {"catalog":"imdb","id":"tt0000001"}\n`);
await writeFile(d("data/settings.json"), JSON.stringify({ torrentioManifestUrl: `${web}/manifest.json`, libraryDir: d("biblio"), theme: "dark", subLang: "fre" }));

// ---------- la fausse télé ----------
// backgroundThrottling : une vraie télé n'est jamais cachée par la fenêtre du Mac
await writeFile(d("tele.cjs"), `const { app, BrowserWindow } = require("electron");
app.setPath("userData", ${JSON.stringify(d("tele"))});
app.whenReady().then(() => {
  // sur le wifi d'une maison, une adresse sans appareil échoue en quelques secondes ; en local sur Mac elle reste muette et bloque les connexions suivantes
  require("electron").session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (q, go) => go({ cancel: !q.url.startsWith("http://127.0.0.1:") }));
  new BrowserWindow({ width: 1920, height: 1080, useContentSize: true, frame: false, webPreferences: { preload: ${JSON.stringify(d("faux.cjs"))}, contextIsolation: false, sandbox: false, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" } }).loadFile(${JSON.stringify(path.resolve("dist-tv/app/index.html"))});
});`);
await writeFile(d("faux.cjs"), `
let v, state = "NONE", on = {}, seeking = false;
const T = window.TV = { log: [], refuse: false, quit: false };
const need = (n, ...ok) => { T.log.push(n); if (seeking) throw Object.assign(new Error(n + " pendant un saut"), { name: "InvalidStateError" }); if (!ok.includes(state)) { T.bad = n + " en " + state; throw Object.assign(new Error(T.bad), { name: "InvalidStateError" }); } };
window.webapis = {
  network: { getIp: () => "127.0.0.3" },
  appcommon: { AppCommonScreenSaverState: { SCREEN_SAVER_ON: 1, SCREEN_SAVER_OFF: 0 }, setScreenSaver: (s) => { T.saver = s; } },
  avplay: {
    open(u) { need("open", "NONE", "IDLE"); v = document.createElement("video"); v.style.cssText = "position:absolute;left:0;top:0;width:1920px;height:1080px;background:#000"; document.body.insertBefore(v, document.body.firstChild); T.url = u; T.v = v; v.dataset.u = u; state = "IDLE";
      v.ontimeupdate = () => state === "PLAYING" && on.oncurrentplaytime && on.oncurrentplaytime(v.currentTime * 1000); v.onended = () => on.onstreamcompleted && on.onstreamcompleted(); },
    setListener(l) { on = l; }, setDisplayRect() { need("rect", "IDLE", "READY", "PLAYING", "PAUSED"); }, setDisplayMethod() { need("method", "IDLE", "READY", "PLAYING", "PAUSED"); },
    prepareAsync(ok, no) { need("prepare", "IDLE"); if (T.refuse && !/m3u8/.test(T.url)) return setTimeout(() => no({ name: "PLAYER_ERROR_NOT_SUPPORTED_FILE" }), 50); const me = v; v.oncanplay = () => { me.oncanplay = null; if (state === "IDLE") { state = "READY"; ok(); } }; v.onerror = () => no({ name: "PLAYER_ERROR_NOT_SUPPORTED_FORMAT " + me.error.message }); v.src = T.url; },
    play() { need("play", "READY", "PAUSED", "PLAYING"); state = "PLAYING"; v.play(); }, pause() { need("pause", "PLAYING", "PAUSED"); state = "PAUSED"; v.pause(); },
    stop() { T.log.push("stop"); if (v) v.pause(); if (state !== "NONE") state = "IDLE"; seeking = false; }, close() { T.log.push("close"); if (v) { v.oncanplay = v.onerror = v.onended = v.ontimeupdate = null; v.removeAttribute("src"); v.load(); v.remove(); v = null; } state = "NONE"; },
    seekTo(ms, ok) { need("seek", "IDLE", "READY", "PLAYING", "PAUSED"); seeking = true; const me = v; v.onseeked = () => { me.onseeked = null; seeking = false; ok(); }; v.currentTime = ms / 1000; },
    getState: () => state, getCurrentTime: () => v.currentTime * 1000, getDuration: () => v.duration * 1000,
    getTotalTrackInfo: () => { need("tracks", "READY", "PLAYING", "PAUSED"); return [{ index: 0, type: "VIDEO" }, { index: 1, type: "AUDIO" }, { index: 2, type: "AUDIO" }, { index: 3, type: "TEXT" }]; },
    setSelectTrack(t, i) { need("select", "READY", "PLAYING", "PAUSED"); T.track = i; }, setSilentSubtitle() { need("silent", "READY", "PLAYING", "PAUSED"); },
    suspend() { need("suspend", "READY", "PLAYING", "PAUSED"); T.was = state; v.pause(); }, restore(u, ms) { T.log.push("restore"); v.currentTime = ms / 1000; state = "PLAYING"; v.play(); },
  },
};
window.tizen = { tvinputdevice: { registerKey() {} }, application: { getCurrentApplication: () => ({ exit() { T.quit = true; } }) }, systeminfo: { getCapability: () => "QE55 d'essai" } };`);

const electron = require("electron"), flags = process.platform === "linux" ? ["--no-sandbox"] : [];
const mac = await _electron.launch({ executablePath: electron, args: [".", ...flags], env: { ...process.env, PATH: `${d("bin")}${path.delimiter}${process.env.PATH}`, MILLEMEDIA_DATA: d("data") } }), page = await mac.firstWindow();
const box = await _electron.launch({ executablePath: electron, args: [d("tele.cjs"), ...flags] }), tv = await box.firstWindow();
let failed = 0;
for (const [n, p] of [["mac", page], ["télé", tv]]) { p.setDefaultTimeout(12_000); p.on("pageerror", (e) => { failed++; console.log(`KO  erreur page (${n}) :`, e.stack ?? e.message); }); }
mac.process().stderr.on("data", (x) => { if (/\[tv\]/.test(x)) console.log("  app:", String(x).trim()); });
const shot = async (n, p = tv) => { if (shots) { await p.waitForTimeout(450); await p.screenshot({ path: path.join(shots, `tv-${n}.png`) }); } };
const until = async (what, f, ms = 12_000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } await new Promise((r) => setTimeout(r, 80)); } throw new Error(`${what} : ${JSON.stringify(last)}`); };
const key = async (...l) => { for (const k of l) { await tv.keyboard.press({ g: "ArrowLeft", d: "ArrowRight", h: "ArrowUp", b: "ArrowDown", ok: "Enter", retour: "Escape" }[k]); await tv.waitForTimeout(40); } };
const media = (code) => tv.evaluate((c) => { const e = new Event("keydown", { bubbles: true, cancelable: true }); e.keyCode = c; document.dispatchEvent(e); }, code);
const at = () => tv.evaluate(() => { const a = document.activeElement; return a.getAttribute("data-k") || a.getAttribute("aria-label") || a.textContent; });
const go = async (k) => { await tv.evaluate((x) => [...document.querySelectorAll("[data-k]")].find((e) => e.getAttribute("data-k") === x).focus(), k); };
const vid = () => tv.evaluate(() => ({ t: TV.v?.currentTime ?? -1, paused: TV.v?.paused, url: TV.url, w: TV.v?.videoWidth, sub: document.querySelector(".subs")?.textContent, track: TV.track, bad: TV.bad, open: Boolean(document.querySelector(".player")), oops: document.querySelector(".oops")?.textContent }));
const pos = (id, f) => page.evaluate(([i, x]) => window.bridge.call("init", []).then((r) => r.ok.items.find((y) => y.id === i).files.find((y) => y.id === x).position), [id, f]);
// chaque étape part de la précédente : au premier échec, on s'arrête
const step = async (name, f) => { if (failed) return; const t = Date.now(); try { await f(); console.log(`ok  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`KO  ${name}\n    ${e.message}`); if (shots) await tv.screenshot({ path: path.join(shots, `tv-KO-${name.slice(0, 20).replace(/\W/g, "-")}.png`) }).catch(() => {}); } };

await page.locator(".side").waitFor();
await step("télé refusée tant que le Mac n'a rien autorisé", async () => {
  await tv.getByText("Mac introuvable").waitFor({ timeout: 40_000 });
  await shot("0-introuvable");
  assert.equal(await at(), "encore");
});
await step("relier la télé avec un code", async () => {
  await page.locator(".side").getByRole("button", { name: "Réglages" }).click();
  await page.locator(".volets").getByRole("button", { name: "Comptes" }).click();
  await page.getByRole("button", { name: "Autoriser l'app de la télé", exact: true }).click();
  await page.getByText("Ouvre Millemedia sur ta télé").waitFor();
  await shot("mac-reglages", page);
  await key("ok");
  const code = await tv.locator(".code-tv").textContent();
  await page.locator(".fenetre .code-tv", { hasText: code }).waitFor();
  await shot("1-code"); await shot("mac-code", page);
  await page.getByRole("button", { name: "Relier la télé" }).click();
  await tv.locator(".side").waitFor();
  await page.getByText("QE55 d'essai").waitFor();
  assert.ok(!(await readFile(d("data/settings.json"), "utf8")).includes(await tv.evaluate(() => localStorage.cle)), "la clé de la télé ne doit pas être écrite");
  await shot("2-accueil");
});
await step("naviguer aux flèches", async () => {
  await tv.evaluate(() => document.querySelector('[data-k="menu:accueil"]').focus());
  await key("b"); assert.equal(await at(), "menu:film");
  await key("b", "b"); assert.equal(await at(), "menu:anime");
  await key("b"); assert.equal(await at(), "menu:anime", "rien sous le dernier bouton");
  await key("h", "h", "ok"); // Films
  assert.match(await at(), /^grille:/, "un appui sur Films arrive dans la grille");
  await shot("3-films");
  await key("d"); assert.match(await at(), /^grille:/);
  await key("h"); assert.equal(await at(), "filtre:tout", "on arrive sur le filtre actif");
  await key("d", "d", "d", "ok"); assert.equal(await at(), "filtre:favoris");
  assert.ok(await tv.locator(".card").filter({ hasText: "Son rare" }).count());
  await key("g", "g", "g", "ok", "retour"); assert.equal(await at(), "menu:film", "Retour revient au menu");
  await key("retour"); assert.ok(await tv.locator(".duo").count(), "puis à l'accueil");
  await go("menu:accueil"); await key("retour"); await tv.getByText("Quitter Millemedia ?").waitFor(); await shot("4-quitter");
  await key("d"); assert.equal(await at(), "rester"); await key("ok"); assert.equal(await at(), "menu:accueil");
});
await step("fiche, puis lecture directe avec les bons sous-titres", async () => {
  await go("menu:anime"); await key("ok"); await go("grille:essai"); await key("ok");
  assert.equal(await at(), "regarder"); await shot("5-fiche");
  await key("b"); assert.equal(await at(), "flux"); await key("b"); assert.equal(await at(), "ep:e1mkv"); await key("h", "h", "ok");
  await until("ça joue", async () => { const s = await vid(); if (s.t > 1 && /film\.mkv$/.test(s.url) && s.w === 1280) return s; throw new Error(JSON.stringify({ ...s, log: await tv.evaluate(() => TV.log), vue: await tv.evaluate(() => document.visibilityState) })); });
  await until("sous-titre français", async () => { const s = await vid(); return s.sub && Math.abs(Number(s.sub.match(/\d+/)[0]) - s.t) < 1.5; });
  await shot("6-lecteur");
});
await step("avancer, pause, langue, tailles", async () => {
  const a = (await vid()).t;
  await key("d", "ok", "ok", "ok"); // trois fois +10 s
  await until("+30 s", async () => { const t = (await vid()).t; return t > a + 28 && t < a + 36; });
  await key("g", "ok"); await until("pause", async () => (await vid()).paused);
  await until("position enregistrée", async () => (await pos("essai", "e1mkv"))?.value >= Math.floor(a + 28));
  await key("d", "d", "ok"); assert.match(await at(), /Japonais/); await shot("7-langue");
  await key("b", "ok"); assert.equal((await vid()).track, 2);
  await key("d", "ok"); await tv.locator(".menu-list.on").getByText("Français").waitFor(); await shot("8-sous-titres");
  await key("b", "b"); await key("ok"); assert.match(await at(), /Normaux/); await key("b", "ok");
  assert.ok(await tv.locator(".subs.grand").count());
  await media(415); await until("reprise", async () => !(await vid()).paused);
  await tv.locator(".player.idle").waitFor({ timeout: 8000 }); await shot("9-film-seul");
  await key("g"); await until("−10 s sans barre", async () => (await vid()).t < a + 30);
  assert.equal((await vid()).bad, undefined);
});
await step("Retour quitte et propose de reprendre au même endroit", async () => {
  await tv.locator(".player.idle").waitFor({ timeout: 8000 });
  const t = (await vid()).t; await key("retour");
  await tv.locator(".player").waitFor({ state: "detached" });
  await tv.getByText("Reprendre S1 É1").waitFor(); assert.equal(await at(), "regarder");
  await key("ok"); await until("reprise", async () => Math.abs((await vid()).t - t) < 6 && !(await vid()).paused);
});
await step("à la fin, l'épisode suivant se lance, puis la fiche revient", async () => {
  await media(417); await until("suivant", async () => /film\.mp4$/.test((await vid()).url), 40_000);
  await until("fini", async () => !(await vid()).open, 30_000);
  await until("vus", async () => (await pos("essai", "e1mkv")).done && (await pos("essai", "e2mp4")).done);
  await shot("10-fiche-vue");
});
await step("son rare : converti par le Mac, avec saut", async () => {
  await key("retour"); await go("menu:film"); await key("ok"); await go("grille:flac"); await key("ok", "ok");
  await until("HLS", async () => { const s = await vid(); return /m3u8$/.test(s.url) && s.t > 1; }, 25_000);
  await media(417); await until("saut", async () => (await vid()).t > 30, 20_000);
  await tv.locator(".player.idle").waitFor({ timeout: 9000 }); await key("retour");
  await tv.locator(".player").waitFor({ state: "detached" });
});
await step("image en 10 bits : convertie aussi", async () => {
  await key("retour"); await go("grille:dix"); await key("ok", "ok");
  await until("HLS", async () => { const s = await vid(); return /m3u8$/.test(s.url) && s.t > 1; }, 25_000);
  await tv.locator(".player.idle").waitFor({ timeout: 9000 }); await key("retour"); await tv.locator(".player").waitFor({ state: "detached" }); await key("retour");
});
await step("la télé refuse le fichier : le Mac le convertit tout seul", async () => {
  await tv.evaluate(() => { TV.refuse = true; });
  await go("menu:anime"); await key("ok"); await go("grille:essai"); await key("ok"); await go("ep:e1mkv"); await key("ok");
  await until("HLS", async () => { const s = await vid(); return /m3u8$/.test(s.url) && s.t > 1; }, 25_000);
  await tv.evaluate(() => { TV.refuse = false; });
  await tv.locator(".player.idle").waitFor({ timeout: 9000 }); await key("retour"); await tv.locator(".player").waitFor({ state: "detached" }); await key("retour");
});
await step("« Regarder sur la télé » depuis le lecteur du Mac", async () => {
  await page.locator(".side").getByRole("button", { name: "Anime" }).click(); await page.getByRole("button", { name: "Grille" }).click();
  await page.locator(".card").filter({ hasText: "Série d'essai" }).click(); await page.locator(".hero .primary").first().click();
  await page.locator("video").waitFor(); await page.mouse.move(400, 400); await page.mouse.move(420, 420);
  await page.getByRole("button", { name: /télé/i }).click();
  await until("la télé joue", async () => { const s = await vid(); return s.open && s.t > 0.5; });
  await page.locator(".cast").waitFor(); await shot("mac-sur-la-tele", page);
  await page.locator(".ctl .mid").getByRole("button", { name: /pause/i }).click();
  await until("pause depuis le Mac", async () => (await vid()).paused);
});
const one = (id) => page.evaluate((i) => window.bridge.call("init", []).then((r) => r.ok.items.find((y) => y.id === i)), id);
const out = async () => { await tv.locator(".player.idle").waitFor({ timeout: 9000 }); await key("retour"); await tv.locator(".player").waitFor({ state: "detached" }); };
await step("anime sans fichier : ani-cli depuis la télécommande", async () => {
  await page.locator(".cast").getByRole("button", { name: "Arrêter" }).click(); await until("arrêtée", async () => !(await vid()).open); await page.keyboard.press("Escape"); await page.locator("video").waitFor({ state: "detached" });
  await key("retour"); await go("menu:anime"); await key("ok"); await go("grille:ligne"); await key("ok");
  assert.match(await tv.locator('[data-k="regarder"]').textContent(), /Regarder Épisode 1/); await shot("11-anime-en-ligne");
  await key("ok"); await until("ça joue", async () => { const s = await vid(); if (/m3u8$/.test(s.url) && s.t > 1 && s.w === 1280 && s.sub === "English line") return s; throw new Error(JSON.stringify({ ...s, note: await tv.locator(".note").textContent() })); }, 20_000);
  await media(417); await until("saut", async () => (await vid()).t > 28, 20_000);
  await out(); await until("position retenue", async () => (await one("ligne")).flux?.position.value >= 28);
  await tv.getByText("Reprendre Épisode 1").waitFor(); await key("ok");
  await until("reprise", async () => (await vid()).t > 27, 20_000);
  await until("épisode 2 tout seul", async () => /Épisode 2/.test(await tv.locator(".r-top").textContent()) && (await vid()).t > 0.5 && (await vid()).t < 8, 40_000);
  await until("fini", async () => !(await vid()).open, 30_000);
  await until("épisodes comptés", async () => (await one("ligne")).progress === 2);
  assert.deepEqual((await readFile(d("appels"), "utf8")).trim().split("\n"), ["1", "2"], "le lien déjà trouvé sert à reprendre");
});
await step("film sans fichier : liste Torrentio, puis torrent lu tel quel", async () => {
  const { default: WebTorrent } = await import("webtorrent"), { Server } = await import("bittorrent-tracker"), tracker = new Server({ udp: false, ws: false, stats: false });
  await new Promise((ok) => tracker.listen(0, "127.0.0.1", ok));
  const announce = `http://127.0.0.1:${tracker.http.address().port}/announce`, seeder = new WebTorrent({ dht: false, lsd: false, natUpnp: false, natPmp: false });
  const t = await new Promise((ok, ko) => { seeder.on("error", ko); seeder.seed(d("v/e1.mkv"), { announce: [announce] }, ok); });
  try {
    const s = (title) => ({ name: "Torrentio\n1080p", title, infoHash: t.infoHash, fileIdx: 0, sources: [`tracker:${announce}`] });
    streams = [s("Essai 1080p WEB 👤 12 💾 1.4 GB\n🇫🇷"), { ...s("Essai 720p"), name: "Torrentio\n720p" }];
    await key("retour"); await go("menu:film"); await key("ok"); await go("grille:torrent"); await key("ok", "ok");
    await tv.locator(".fenetre.flux").waitFor(); assert.match(await at(), /^choix:/); await shot("12-torrentio");
    assert.deepEqual(await tv.locator(".fenetre h3").allTextContents(), ["1080p", "720p"]);
    await key("b"); assert.match(await at(), /^choix:/); await key("h", "retour"); assert.equal(await at(), "regarder", "Retour ferme la liste");
    await key("ok"); await tv.locator(".fenetre.flux").waitFor(); await key("ok");
    await until("fichier direct", async () => { const v = await vid(); return /film\.mkv$/.test(v.url) && v.t > 1; }, 40_000);
    await media(417); await until("saut", async () => (await vid()).t > 30, 20_000);
    await out(); await until("position retenue", async () => (await one("torrent")).flux?.position.value >= 30);
  } finally { await new Promise((ok) => seeder.destroy(ok)); await new Promise((ok) => tracker.close(ok)); }
});
await step("streaming lancé sur le Mac, envoyé à la télé", async () => {
  await page.locator(".side").getByRole("button", { name: "Anime" }).click(); await page.locator(".card").filter({ hasText: "Anime en ligne" }).click();
  await page.evaluate(() => window.bridge.call("update", ["ligne", { progress: 0 }]));
  await page.getByRole("button", { name: "Regarder en streaming" }).click(); await page.locator("video").waitFor({ timeout: 20_000 });
  await page.getByText("English line").waitFor({ timeout: 20_000 }); await page.mouse.move(400, 400); await page.mouse.move(420, 420);
  await page.getByRole("button", { name: /télé/i }).click();
  await until("la télé joue", async () => { const s = await vid(); return s.open && s.t > 0.5 && s.sub === "English line"; }, 30_000);
  await page.locator(".cast").waitFor(); await page.locator(".ctl .mid").getByRole("button", { name: /pause/i }).click();
  await until("pause depuis le Mac", async () => (await vid()).paused);
});
await step("oublier la télé coupe tout, et elle redemande", async () => {
  const url = (await vid()).url;
  await page.evaluate(() => window.bridge.call("tvStatus", []).then((r) => window.bridge.call("tvForget", [r.ok.tvs[0].id])));
  assert.equal((await fetch(url).catch(() => ({ status: 0 }))).status, 401);
  await key("retour"); await until("nouveau code", async () => tv.locator(".code-tv").count(), 15_000);
});
await mac.close().catch(() => {}); await box.close().catch(() => {});
await rm(tmp, { recursive: true, force: true }).catch(() => {});
console.log(failed ? `Des essais ont échoué (${failed})` : "Tout passe");
process.exit(failed ? 1 : 0);
