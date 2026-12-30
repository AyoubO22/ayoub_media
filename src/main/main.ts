import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, powerSaveBlocker, protocol, session, shell } from "electron";
import { createReadStream, existsSync } from "node:fs";
import { access, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AudioPart, CatalogResult, FilePosition, FoundGroup, Item, Kind, Root, Settings, ZlibBook, Scan } from "../shared/types.ts";
import { IMAGE_EXT, KINDS, STATUSES, extOf, nextFile, norm, progressOf, readerFor, statusLabel } from "../shared/kinds.ts";
import { cap, lang2, names } from "../shared/langs.ts";
import { parseVtt } from "../renderer/readers/vtt.ts";
import { Library, today } from "./library.ts";
import { groupFiles, walk } from "./scan.ts";
import { bestMatch, details, fromMal, search } from "./catalogs.ts";
import { trailerOf } from "./trailer.ts";
import { whereToWatch } from "./watch.ts";
import { stopAniCli, streamWithAniCli } from "./anime.ts";
import { findSubtitle, findSubtitleByTitle } from "./opensubtitles.ts";
import { getImage, setFetch } from "./http.ts";
import { readImport, STEAM_BACK, STEAM_SIGN_IN, steamIdOf, steamLibrary, type Entry } from "./importers.ts";
import { scanChapter, scanChapters, scanPage, scanPages, searchScans, stopScans } from "./scans.ts";
import { closeComics, comic, epubAudio, epubInfo, epubOverlay } from "./archive.ts";
import { Sync } from "./sync.ts";
import { OLD_NAME, takeOver } from "./ancien.ts";
import { lock, macKeychain, SECRETS, unlock, Vault } from "./coffre.ts";
import { Updater } from "./update.ts";
import { Psn, SCHEME, statusOf, titleKey, type PsnGame } from "./psn.ts";
import { askSignIn } from "./signin.ts";
import { Releases } from "./releases.ts";
import { tvdbCheck } from "./tvdb.ts";
import { code, follow as whereIAm, out, rankOf, upNext } from "../shared/episodes.ts";
import { fluxLine } from "../shared/flux.ts";
import type { BookText } from "../shared/sync.ts";
import * as ff from "./ffmpeg.ts";
import { findMoved } from "./moved.ts";
import { downloadZlib, searchZlib } from "./zlib.ts";
import { TORRENTIO_MANIFEST, torrentioStreams } from "./torrentio.ts";
import type { TorrentAsk, TorrentEngine } from "./torrents.ts";
import { trim } from "./cache.ts";
import { byteRange } from "./range.ts";
import { homeAddress, TvServer, type TvSource } from "./samsung.ts";
import { CHOICE, TV_PORT, type TvFlux, type TvItem, type TvStatus } from "../shared/tv.ts";
import { torrentResponse } from "./torrent-response.ts";
import { castSubs, inputs, orderCast, startCast, stopCast, type CastOptions, type CastSource, type CastSubs } from "./tele.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.join(here, "../renderer");
if (process.env.MILLEMEDIA_DATA) app.setPath("userData", process.env.MILLEMEDIA_DATA);
else {
  let trouble = "";
  try {
    if (takeOver(path.join(app.getPath("appData"), OLD_NAME), app.getPath("userData")) === "ouverte") trouble = `${OLD_NAME} est encore ouverte. Quitte-la, puis rouvre Millemedia : tes réglages et tes clés suivront.`;
  } catch (e) { trouble = `Rien n'est perdu : rouvre l'app pour réessayer. (${(e as Error).message})`; }
  // sans la reprise, l'app repartirait de réglages vides
  if (trouble) { dialog.showErrorBox("Tes réglages ne sont pas encore repris", trouble); process.exit(0); }
}
if (!app.requestSingleInstanceLock()) app.quit();

try {
  const p = createRequire(import.meta.url)("ffmpeg-static") as string;
  // un exécutable ne peut pas tourner depuis l'archive de l'app
  ff.setFfmpeg(p.replace("app.asar", "app.asar.unpacked"));
} catch { /* ffmpeg du système */ }

app.commandLine.appendSwitch("disable-component-update"); // aucune connexion que l'app n'a pas demandée
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }, { scheme: "epub", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// ---------- réglages ----------
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const cacheDir = () => path.join(app.getPath("userData"), "cache");
let settings: Settings;
let vault: Vault, stuck: ReturnType<typeof unlock>["stuck"] = {};
/** Les matières du système (barre latérale, menus) suivent le thème choisi dans l'app. */
const dress = () => { nativeTheme.themeSource = settings.theme === "auto" ? "system" : settings.theme; };
async function loadSettings() {
  // les fiches restent où elles sont : les déplacer casserait les chemins qu'elles contiennent
  const home = app.getPath("home"), old = path.join(home, OLD_NAME);
  const base: Settings = {
    libraryDir: existsSync(old) ? old : path.join(home, "Millemedia"), roots: [], theme: "auto", tmdbKey: "", tvdbKey: "", tvdbPin: "", igdbId: "", igdbSecret: "", steamKey: "", steamUser: "", openSubtitlesKey: "", audioLang: "", subLang: "fre", platforms: [], country: "", torrentioManifestUrl: TORRENTIO_MANIFEST, updateKey: "", tvOn: false, tvs: [],
  };
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(await readFile(settingsFile(), "utf8")); } catch (e) {
    // réglages abîmés : on les met de côté au lieu de les perdre
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") await rename(settingsFile(), `${settingsFile()}.abime`).catch(() => {});
  }
  vault = await Vault.open(process.platform === "darwin" ? macKeychain("Millemedia") : null);
  const u = unlock(vault, saved);
  stuck = u.stuck;
  settings = { ...base, ...u.settings };
  dress();
  if (u.plain && vault.safe) await saveSettings({}); // clés écrites en clair par une ancienne version
}
let saving: Promise<void> = Promise.resolve();
async function saveSettings(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  for (const k of SECRETS) if (k in patch) delete stuck[k]; // remplacée ou effacée exprès
  dress();
  // l'un après l'autre : deux enregistrements simultanés se voleraient le fichier temporaire
  saving = saving.catch(() => {}).then(async () => {
    await mkdir(path.dirname(settingsFile()), { recursive: true });
    await writeFile(`${settingsFile()}.tmp`, JSON.stringify(lock(vault, settings, stuck), null, 2), { mode: 0o600 });
    await rename(`${settingsFile()}.tmp`, settingsFile());
  });
  await saving;
  return settings;
}

// ---------- état ----------
let lib: Library;
let win: BrowserWindow | null = null;
/** Comme un lecteur vidéo, pas comme une page web : sinon Electron bloque un référent en https vers un lien en http, et les sites qui ne disent rien des autres origines. */
const AS_SITE = { mode: "no-cors", referrerPolicy: "unsafe-url" } as const;
const remoteStreams = new Map<string, { url: string; referer?: string; origin?: string; audio?: string; subtitle?: string; hls?: boolean }>();
let torrentEngine: TorrentEngine | null = null;
const getTorrentEngine = async () => {
  if (!torrentEngine) {
    // chargé à la première lecture : une panne de webtorrent ne doit pas empêcher l'app de s'ouvrir
    const [{ TorrentEngine }, { default: WebTorrent }] = await Promise.all([import("./torrents.ts"), import("webtorrent")]);
    torrentEngine ??= new TorrentEngine(WebTorrent);
  }
  return torrentEngine;
};
const torrents = new Map<string, TorrentAsk>();
const torrentsDir = () => path.join(cacheDir(), "torrents");
async function openTorrent(token: string) {
  const ask = torrents.get(token);
  if (!ask) throw new Error("Torrent expiré.");
  return (await getTorrentEngine()).open(token, ask, torrentsDir());
}
/** Les vidéos déjà reçues servent à reprendre plus tard, dans cette limite. */
const TORRENTS_MAX = 10e9, COMICS_MAX = 5e9;
const trimTorrents = () => trim(torrentsDir(), TORRENTS_MAX, () => (torrentEngine ? torrentEngine.busy : new Set()));
const torrentErrors = new Map<string, string>();
let castTurn = 0, onTv = false;
function recordTorrentError(token: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (!torrentErrors.has(token)) {
    if (torrentErrors.size >= 100) torrentErrors.delete(torrentErrors.keys().next().value!);
    torrentErrors.set(token, message);
  }
  console.error("[torrent]", message);
}
const send = (name: string, data: unknown) => { if (win && !win.isDestroyed()) win.webContents.send("event", name, data); };
let libraryError = "";
async function openLibrary() {
  await lib?.flush();
  // remplacée une fois lue : à moitié chargée, elle ferait oublier les épisodes et revenir des jeux en double
  const next = new Library(settings.libraryDir);
  next.onChange = (c) => { send("items", c); tellTv(); };
  const error = await loadLibrary(next);
  lib = next;
  libraryError = error;
}
async function loadLibrary(next: Library): Promise<string> {
  // ne pas recréer une bibliothèque vide à la place d'un disque débranché
  const volume = settings.libraryDir.match(/^\/Volumes\/[^/]+/)?.[0];
  if (volume && !existsSync(volume)) return `Le disque de ta bibliothèque n'est pas branché (${settings.libraryDir}).`;
  try { await next.load(); return ""; } catch (e) { return `Bibliothèque inaccessible : ${(e as Error).message}`; }
}

/** Retrouve les fichiers déplacés sous les dossiers connus. Rend leur nombre. */
let healing: Promise<number> | null = null;
const heal = () => (healing ??= (async () => {
  if (!lib || libraryError) return 0;
  const map = findMoved([...lib.items.values()].flatMap((i) => i.files.map((f) => f.path)), settings.roots.map((r) => r.path));
  if (!map.size) return 0;
  for (const [from, to] of map) await sync.moved(from, to).catch((e) => console.error("[déplacés]", (e as Error).message));
  return lib.repath((p) => map.get(p) ?? null);
})().finally(() => { healing = null; }));

async function filePath(itemId: string, fileId: string): Promise<string> {
  // « fichier~n » : n-ième audio rangé dans un EPUB déjà synchronisé
  const [book, n] = fileId.split("~");
  if (n !== undefined) {
    const epub = await filePath(itemId, book);
    const name = (await epubOverlay(epub))?.audio[Number(n)];
    if (!name) throw new Error("Cet EPUB ne contient pas cet audio.");
    return epubAudio(epub, name, cacheDir());
  }
  const f = lib.get(itemId).files.find((x) => x.id === fileId);
  if (!f) throw new Error("Ce fichier n'est plus rattaché à la fiche.");
  if (!existsSync(f.path)) {
    const vol = f.path.match(/^\/Volumes\/([^/]+)/)?.[1];
    throw new Error(vol && !existsSync(`/Volumes/${vol}`) ? `Branche le disque « ${vol} » pour ouvrir ce fichier.` : `Fichier introuvable : ${f.path}`);
  }
  return f.path;
}

const updater = new Updater({
  dir: path.join(app.getPath("userData"), "maj"), version: app.getVersion(), exe: app.getPath("exe"), packaged: app.isPackaged,
  key: () => settings.updateKey, send: (s) => send("update", s), base: process.env.MILLEMEDIA_MAJ, homes: process.env.MILLEMEDIA_APPS?.split(":"),
});
let reopen = false;
let last = false;
app.on("will-quit", (e) => {
  // en se fermant, la fenêtre envoie la dernière position : on lui laisse le temps de s'écrire
  if (!last && lib) { e.preventDefault(); last = true; void lib.flush().then(() => setTimeout(() => app.quit())); return; } // au tour suivant : Electron ignore un « quitter » lancé pendant celui-ci
  updater.install(reopen);
});

const releases = new Releases({
  file: path.join(app.getPath("userData"), "episodes.json"), items: () => lib.items.values(), ready: () => !libraryError, settings: () => settings, send: (s) => send("episodes", s),
  notify(title, body, item) {
    send("news", { title, body, item });
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body });
    n.on("click", () => { showWindow(); if (item) send("open", item); });
    n.show();
  },
});
/** Rang de l'épisode d'un fichier, et s'il en reste après lui (sorti ou à venir). */
function reach(id: string, fileId: string) {
  const item = lib.get(id), s = releases.of(item), f = item.files.find((x) => x.id === fileId);
  if (!s || !f) return undefined;
  const rank = rankOf(s, f.season, f.episode);
  return { rank, more: Math.max(rank, item.progress ?? 0) < s.eps.length || !s.ended };
}
const sync = new Sync({ lib: () => lib, here, userData: app.getPath("userData"), filePath, send });

function fromCatalog(r: CatalogResult): Partial<Item> {
  const { catalog, id, image: _image, images: _images, ...rest } = r;
  return { ...Object.fromEntries(Object.entries(rest).filter(([k, v]) => v && k !== "url")), genres: r.genres ?? [], source: { catalog, id, url: r.url } };
}
async function tryCover(id: string, ...urls: (string | undefined)[]) {
  const old = lib.items.get(id)?.cover;
  for (const url of urls) {
    if (!url) continue;
    try {
      const image = await getImage(url);
      if (lib.items.get(id)?.cover !== old) return; // choisie à la main entre-temps
      await lib.setCover(id, image);
      return;
    } catch (e) { console.error("[pochette]", (e as Error).message); }
  }
}
/** Pochette tirée du fichier lui-même. */
async function coverFromFile(id: string) {
  const item = lib.get(id);
  const f = item.files[0];
  if (item.cover || !f || !existsSync(f.path)) return;
  try {
    const kind = readerFor(f.path);
    const data = kind === "comic" ? await (await comic(f.path, cacheDir())).read(0) : kind === "epub" ? (await epubInfo(f.path)).cover : kind === "video" || kind === "audio" ? await ff.thumbnail(f.path)
      // macOS sait dessiner la première page d'un PDF
      : kind === "pdf" && process.platform === "darwin" ? (await nativeImage.createThumbnailFromPath(f.path, { width: 600, height: 900 })).toJPEG(88) : null;
    if (data?.length && !lib.items.get(id)?.cover) await lib.setCover(id, data);
  } catch (e) { console.error("[pochette]", (e as Error).message); }
}

// Compléter les fiches en arrière-plan, une à la fois pour respecter les catalogues.
const queue: { id: string; image?: string; spare?: string; /** compléter aussi une fiche déjà identifiée */ full?: boolean; tries?: number }[] = [];
let working = false;
let total = 0;
async function enrich(jobs: typeof queue) {
  queue.push(...jobs);
  total += jobs.length;
  if (working) return;
  working = true;
  try { await enrichAll(); } finally {
    working = false;
    total = 0;
    win?.setProgressBar(-1);
    send("enrich", null);
  }
}
/** Ce que la fiche a déjà, sans les champs vides. */
const filled = (i: Item) => Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
/** Identifiée, mais sans ses détails : un jeu importé de Steam, ou un catalogue en panne ce jour-là. */
const unfinished = (i: Item) => /^(steam|openlibrary|tmdb-)/.test(i.source?.catalog ?? "") && !i.synopsis && !i.creator;
async function enrichAll() {
  while (queue.length) {
    const job = queue.shift()!;
    let item = lib.items.get(job.id);
    if (!item) continue;
    let pause = 0;
    const slow = item.kind === "anime" || item.kind === "manga" ? 2100 : 400;
    win?.setProgressBar((total - queue.length - 1) / total);
    send("enrich", { done: total - queue.length - 1, total, title: item.title });
    try {
      if (job.image) {
        await tryCover(item.id, job.image);
        item = lib.items.get(job.id); // relue, avec sa pochette
        if (!item) continue;
      }
      if (item.source?.catalog === "myanimelist" && !item.cover) {
        pause = slow;
        const r = (await fromMal([item.source.id], item.kind === "manga" ? "MANGA" : "ANIME")).get(item.source.id);
        if (r) { await lib.update(item.id, { ...fromCatalog(r), title: r.title, total: item.total ?? r.total }); await tryCover(item.id, r.image); }
      } else if (item.source && !item.cover) {
        // fiche déjà identifiée, mais sa pochette n'était pas arrivée
        pause = slow;
        const from = item.source, only = (c: string, key: string) => (from.catalog.startsWith(c) ? key : ""); // dans son catalogue d'origine
        const keys = { ...settings, tmdbKey: only("tmdb", settings.tmdbKey), tvdbKey: only("tvdb", settings.tvdbKey), igdbId: only("igdb", settings.igdbId) };
        const same = (await search(item.kind, item.title, keys)).find((r) => r.catalog === from.catalog && r.id === from.id);
        if (same) await tryCover(item.id, same.image, ...(same.images ?? []));
      }
      if (job.full && item.source && unfinished(item)) {
        pause = slow;
        const more = fromCatalog(await details({ ...item.source, title: item.title, genres: [] } as CatalogResult, settings)), now = lib.items.get(item.id);
        if (now) await lib.update(item.id, { ...more, ...filled(now) });
      }
      if (!item.source) {
        pause = slow;
        const found = await search(item.kind, [item.title, item.kind === "livre" ? item.creator : ""].filter(Boolean).join(" "), settings);
        const hit = bestMatch(found, item.title, item.year);
        if (hit) {
          const full = await details(hit, settings);
          const now = lib.items.get(item.id);
          if (now) {
            // ce que l'utilisateur ou son export a déjà rempli reste prioritaire
            if (now.psnId && !now.steamId) delete full.steamId; // joué sur console : pas de bouton Steam
            await lib.update(item.id, { ...fromCatalog(full), ...filled(now) });
            if (!now.cover) await tryCover(item.id, full.image, ...(full.images ?? []));
          }
        }
      }
    } catch (e) {
      const why = (e as Error).message;
      console.error("[catalogue]", why);
      // le catalogue dit stop : attendre et reprendre cette fiche, au lieu de gâcher toutes les suivantes
      job.tries = (job.tries ?? 0) + 1;
      if (/demande de patienter/.test(why) && job.tries < 3) { queue.unshift(job); await new Promise((r) => setTimeout(r, 60_000)); continue; }
    }
    if (pause) await new Promise((r) => setTimeout(r, pause));
    if (job.spare && lib.items.has(job.id) && !lib.get(job.id).cover) await tryCover(job.id, job.spare);
    if (lib.items.has(job.id)) await coverFromFile(job.id);
  }
}

const rootsOnline = (): Root[] => settings.roots.map((r) => ({ ...r, online: existsSync(r.path) }));
async function pick(options: Electron.OpenDialogOptions) {
  const r = await dialog.showOpenDialog(win!, options);
  return r.canceled ? [] : r.filePaths;
}

async function readExport(p: string, fallback: Kind) {
  const { source, entries } = await readImport(path.basename(p), await readFile(p), fallback);
  return { source, ...(await importEntries(entries)) };
}
/** Remplace les fiches MyAnimeList par les vraies fiches du catalogue ; sans réseau, elles restent comme dans le fichier. */
async function exact(entries: Entry[]): Promise<Entry[]> {
  const found = new Map<string, CatalogResult>();
  for (const kind of ["anime", "manga"] as const) {
    const ids = entries.filter((e) => e.kind === kind && e.source?.catalog === "myanimelist").map((e) => e.source!.id);
    if (ids.length) try { for (const [id, r] of await fromMal(ids, kind === "anime" ? "ANIME" : "MANGA")) found.set(`${kind}${id}`, r); } catch (e) { console.error("[import]", (e as Error).message); }
  }
  return entries.map((e) => {
    const r = e.source?.catalog === "myanimelist" && found.get(e.kind + e.source.id);
    return r ? { ...e, ...fromCatalog(r), title: r.title, total: e.total ?? r.total, image: r.image } : e;
  });
}
async function importEntries(list: Entry[]) {
  const entries = await exact(list);
  const have = new Map<string, Item[]>();
  for (const i of lib.items.values()) for (const t of new Set([i.title, i.originalTitle ?? i.title])) {
    const k = `${i.kind}|${norm(t)}`;
    have.set(k, [...(have.get(k) ?? []), i]);
  }
  let added = 0, updated = 0, skipped = 0;
  const jobs: typeof queue = [];
  for (const { image, my, ...e } of entries) {
    const key = `${e.kind}|${norm(e.title)}`;
    const same = e.source && [...lib.items.values()].find((i) => i.kind === e.kind && i.source?.catalog === e.source!.catalog && i.source.id === e.source!.id);
    const twin = same || (have.get(key) ?? []).find((i) => (e.steamId && i.steamId === e.steamId) || !e.year || !i.year || Math.abs(+e.year - +i.year) <= 1);
    if (twin) {
      // relancer un import Steam met à jour le temps de jeu, sans toucher au reste
      if (e.steamId && (e.progress ?? 0) > (twin.progress ?? 0)) { await lib.update(twin.id, { progress: e.progress, steamId: e.steamId }); updated++; }
      // MyAnimeList est en avance sur l'app : on rattrape, sans jamais reculer
      else if (my && (e.progress ?? 0) > (twin.progress ?? 0) && twin.status !== "termine") { await lib.update(twin.id, { progress: e.progress, status: e.status, rating: twin.rating ?? e.rating }); updated++; } else skipped++;
      continue;
    }
    const item = await lib.create(e);
    have.set(key, [...(have.get(key) ?? []), item]);
    jobs.push({ id: item.id, image });
    added++;
  }
  void enrich(jobs);
  return { added, updated, skipped };
}

// ---------- PlayStation ----------
// ---------- l'app des télés Samsung ----------
let palette = "rouge";
const thumbs = new Map<string, { type: string; data: Uint8Array }>();
/** La vidéo que le lecteur du Mac a confiée à la télé, et l'instant qu'elle a atteint. */
let lent: { item: string; file: string; at: number; gone?: NodeJS.Timeout } | null = null;
let kept = { file: "", at: 0, value: 0 }, awake = -1, sleepy: NodeJS.Timeout | undefined;
/** L'épisode de chaque flux proposé. */
const fluxEpisode = new Map<string, { s?: number; n?: number }>();
/** L'épisode de chaque lien ani-cli ouvert dans le lecteur du Mac. */
const fluxAni = new Map<string, number>();
/** Les liens d'ani-cli déjà trouvés : la télé redemande la vidéo quand elle échoue, et reprend celle du Mac. */
const aniLinks = new Map<string, { token: string; at: number }>();
const fluxSources = new Map<string, Promise<TvSource>>();
/** Le torrent que la télé regarde : fermer le lecteur du Mac ne doit pas l'arrêter. */
let tvTorrent = "";
/** Le lecteur du Mac est ouvert derrière la télé : il reprendra le torrent. */
let macWaits = false;
async function aniStream(id: string, n: number) {
  const key = `${id}~${n}`, old = aniLinks.get(key);
  // ces liens finissent par expirer
  if (old && Date.now() - old.at < 3_600_000) return old.token;
  const r = await streamWithAniCli(lib.get(id).title, n), token = randomUUID();
  remoteStreams.set(token, { url: r.video, referer: r.referer, origin: r.origin, audio: r.audio, subtitle: r.subtitle, hls: r.hls });
  aniLinks.set(key, { token, at: Date.now() });
  return token;
}
const aniNumber = (file: string) => Number(file.match(/^flux~ani~(\d{1,5})$/)?.[1] ?? 0);
const fluxToken = async (id: string, file: string) => (aniNumber(file) ? aniStream(id, aniNumber(file)) : file.replace(/^flux~jeton~/, ""));
const fluxAt = (file: string) => (aniNumber(file) ? { n: aniNumber(file) } : fluxEpisode.get(file.replace(/^flux~jeton~/, "")) ?? {}) as { s?: number; n?: number };
const fluxPosition = (i: Item, e: { s?: number; n?: number }) => (i.flux && i.flux.s === e.s && i.flux.n === e.n ? i.flux.position : undefined);
/** Le prochain épisode ; tout vu, on propose de revoir le dernier, ou le premier d'une série finie. */
function fluxNext(i: Item) {
  const sch = releases.of(i), next = upNext(i, sch, Date.now());
  if (next) return next;
  const k = sch && i.status !== "termine" ? Math.max(0, whereIAm(i, sch, Date.now()).seen - 1) : 0, e = sch?.eps[k];
  return { label: e ? code(e, sch!) : "Épisode 1", rank: k + 1, n: e?.n ?? 1, s: e?.s };
}
function tvFlux(i: Item): TvFlux {
  const next = fluxNext(i), ani = i.kind === "anime", p = fluxPosition(i, ani ? { n: next.rank } : { s: next.s, n: next.n });
  return { id: ani ? `flux~ani~${next.rank}` : CHOICE, label: next.label, at: p?.value, total: p?.total, done: p?.done, last: releases.of(i)?.eps.filter((e) => out(e, Date.now())).length ?? i.total ?? 0 };
}
/** Un flux pour la télé : tel quel quand elle peut le lire, sinon par ffmpeg. */
async function fluxSource(id: string, file: string): Promise<TvSource> {
  const token = await fluxToken(id, file), torrent = torrents.has(token);
  if (torrent) tvTorrent = token;
  const old = fluxSources.get(token);
  if (old) return old;
  const job = (async (): Promise<TvSource> => {
    const s = remoteStreams.get(token);
    if (!torrent && !s) throw new Error("Ce flux n'est plus disponible. Choisis-en un autre.");
    const name = torrent ? (await openTorrent(token)).file.name : new URL(s!.url).pathname;
    const { first, sound } = inputs(torrent ? { url: await torrentRelay(token) } : { url: s!.url, referer: s!.referer, origin: s!.origin, audioUrl: s!.audio, hls: s!.hls });
    const p = ff.parseProbe((await ff.run(first)).err), v = p.video;
    if (!v) throw new Error("Ce flux ne répond pas. Choisis-en un autre, ou réessaie dans un instant.");
    const copy = (v.codec === "h264" && !v.tenBit) || v.codec === "hevc";
    return {
      name, input: first, sound,
      // les sous-titres rangés dans un flux demanderaient de le télécharger en entier
      info: { duration: p.duration, audio: p.audio, subs: s?.subtitle ? [{ index: 0, id: "remote", lang: "eng", title: "ani-cli", codec: "webvtt", isDefault: false, text: true }] : [], hasVideo: true, image: v, direct: false, copyVideo: copy },
      ...(torrent || !(s!.hls || s!.audio) ? { reply: (method: string, range?: string) => handle(new Request(`app://local/${torrent ? "torrent" : "remote"}/${token}`, { method, headers: range ? { range } : {} })) } : {}),
    };
  })();
  fluxSources.set(token, job);
  // un échec n'est pas retenu, et un lien d'ani-cli qui ne répond pas est cherché à nouveau
  job.catch(() => { fluxSources.delete(token); aniLinks.delete(`${id}~${aniNumber(file)}`); });
  return job;
}
/** Où j'en suis dans un flux : il n'a pas de fichier, la fiche le retient elle-même. */
async function saveFlux(id: string, file: string, pos: Omit<FilePosition, "at">) {
  const item = lib.get(id), e = fluxAt(file), sch = releases.of(item);
  await lib.update(id, { flux: { ...e, position: { ...pos, at: new Date().toISOString() } }, ...(item.status === "envie" || item.status === "pause" ? { status: "encours" as const } : {}) });
  if (!pos.done) return;
  if (item.kind === "film") { if (item.status !== "termine") await lib.update(id, { status: "termine" }); return; }
  const rank = item.kind === "anime" || !sch ? e.n ?? 0 : rankOf(sch, e.s, e.n);
  if (rank > (item.progress ?? 0)) await api.seen(id, rank);
}
/** La télé a fini avec son torrent. */
function freeTorrent() {
  if (!tvTorrent) return;
  tvTorrent = "";
  if (!macWaits && torrentEngine) void torrentEngine.stop().then(trimTorrents);
}
const tv: TvServer = new TvServer({
  linked: () => settings.tvs,
  async link(t) { await saveSettings({ tvs: [...settings.tvs, t] }); },
  changed() {
    send("tv", tvStatus());
    if (!lent) return;
    clearTimeout(lent.gone);
    // une coupure de quelques secondes se répare seule
    if (!tv.live) lent.gone = setTimeout(() => { if (lent) { const time = lent.at; lent = null; send("tele", { state: "end", time, error: "La télé ne répond plus." }); } }, 10_000);
  },
  library: () => ({
    look: { palette, theme: nativeTheme.shouldUseDarkColors ? "dark" : "light" },
    items: libraryError ? [] : [...lib.items.values()].flatMap((i): TvItem[] => {
      const files = ["film", "serie", "anime"].includes(i.kind) ? i.files.filter((f) => readerFor(f.path) === "video") : [];
      if (!["film", "serie", "anime"].includes(i.kind)) return [];
      const flux = tvFlux(i), pos = i.flux?.position;
      return [{
        id: i.id, kind: i.kind, title: i.title, by: i.creator, year: i.year, text: i.synopsis, cover: i.cover, status: i.status, fav: i.favorite, rating: i.rating,
        added: i.addedAt, used: files.reduce((m, f) => (f.position && f.position.at > m ? f.position.at : m), pos?.at ?? ""), part: i.kind === "film" && !files.length && pos?.total ? Math.min(1, pos.done ? 1 : pos.value / pos.total) : progressOf(i), next: files.length ? nextFile({ ...i, files }).id : flux.id, flux,
        files: files.length ? files.map((f) => ({ id: f.id, label: f.label, season: f.season, at: f.position?.value, total: f.position?.total, done: f.position?.done })) : [flux],
      }];
    }),
  }),
  async cover(name, soft) {
    const id = `${soft}${name}`, max = soft ? 20 : 440, old = thumbs.get(id);
    if (old) return old;
    const data = await readFile(path.join(lib.coversDir, name)), img = nativeImage.createFromBuffer(data), { width } = img.getSize();
    // les formats que macOS ne sait pas réduire passent tels quels
    const c = img.isEmpty() ? { type: MIME[extOf(name)] ?? "image/jpeg", data: new Uint8Array(data) } : { type: "image/jpeg", data: new Uint8Array((width > max ? img.resize({ width: max, quality: "good" }) : img).toJPEG(84)) };
    thumbs.set(id, c);
    if (thumbs.size > 300) thumbs.delete(thumbs.keys().next().value!);
    return c;
  },
  async source(item, file) {
    if (file.startsWith("flux~")) return fluxSource(item, file);
    const f = await filePath(item, file);
    return { name: f, file: f, info: await ff.videoInfo(f, { hevc: true }), input: ["-i", f] };
  },
  async streams(id) {
    const { n, s } = fluxNext(lib.get(id));
    // au-delà, la liste ne se parcourt plus avec une télécommande
    return (await api.torrentioStreams(id, n, s)).slice(0, 80).map((x) => ({ id: `flux~jeton~${x.url.split("/").at(-1)}`, ...fluxLine(x) }));
  },
  resume(item, file) { const i = lib.get(item), p = file.startsWith("flux~") ? fluxPosition(i, fluxAt(file)) : i.files.find((f) => f.id === file)?.position; return p && !p.done && p.value > 5 ? p.value : 0; },
  langs: () => ({ audio: settings.audioLang, sub: settings.subLang, online: Boolean(settings.openSubtitlesKey && lang2(settings.subLang)) }),
  async cues(item, file, sub) {
    if (!file.startsWith("flux~")) return parseVtt(await ff.subtitles(await filePath(item, file), sub, cacheDir()));
    if (sub !== "remote") return parseVtt(await api.remoteSubtitleFile(sub));
    const s = remoteStreams.get(await fluxToken(item, file));
    if (!s?.subtitle) throw new Error("Ces sous-titres ne sont plus disponibles.");
    return parseVtt(await api.remoteSubtitle(s.subtitle, s.referer, s.origin));
  },
  async search(item, file, asked) {
    const lang = lang2(settings.subLang), e = fluxAt(file), p = await (file.startsWith("flux~") ? api.findRemoteSubtitle(item, e.s, e.n, lang, asked) : api.findSubtitle(item, file, lang, asked));
    return p ? { id: p.id, name: `${cap(names.of(lang)!)}, OpenSubtitles` } : null;
  },
  state(s) {
    if (s.at >= 5 && s.total && Math.abs(s.at - kept.value) >= 1 && (s.end || s.paused || s.file !== kept.file || Date.now() - kept.at > 10_000)) {
      kept = { file: s.file, at: Date.now(), value: s.at };
      const p = { value: Math.round(s.at), total: Math.round(s.total), done: s.at / s.total > 0.92 };
      void Promise.resolve(s.file.startsWith("flux~") ? saveFlux(s.item, s.file, p) : api.savePosition(s.item, s.file, p)).catch((e) => console.error("[tv]", (e as Error).message));
    }
    // un Mac qui s'endort couperait le film
    clearTimeout(sleepy);
    const rest = () => { if (awake >= 0) powerSaveBlocker.stop(awake); awake = -1; };
    if (s.end || s.paused) rest(); else if (awake < 0) awake = powerSaveBlocker.start("prevent-app-suspension");
    // une télé éteinte ne dit pas au revoir
    if (s.end) { if (s.file === `flux~jeton~${tvTorrent}`) freeTorrent(); } else sleepy = setTimeout(() => { rest(); freeTorrent(); }, 60_000);
    if (!lent || lent.item !== s.item || lent.file !== s.file) return;
    lent.at = s.at;
    send("tele", s.end ? { state: "end", time: s.at, error: s.error } : { state: "play", time: s.at, tv: true, paused: s.paused });
    if (s.end) lent = null;
  },
  get tmp() { return path.join(cacheDir(), "tmp"); },
});
const tvStatus = (): TvStatus => ({ on: tv.on, address: homeAddress(), live: tv.live, call: tv.call, error: tv.error, tvs: settings.tvs.map(({ id, name }) => ({ id, name })) });
/** La bibliothèque ou les couleurs ont changé : la télé relit, une seule fois pour une rafale de changements. */
let telling: NodeJS.Timeout | undefined;
const tellTv = () => { clearTimeout(telling); if (tv.live) telling = setTimeout(() => tv.order({ a: "relire" }, true), 1500); };
nativeTheme.on("updated", tellTv);

const psn = new Psn(path.join(app.getPath("userData"), "playstation.json"), (s) => send("psn", s), process.env.MILLEMEDIA_PSN, () => vault);
async function storePsn(games: PsnGame[], known: Set<string>) {
  const mine = [...lib.items.values()].filter((i) => i.kind === "jeu");
  const byPsn = new Map(mine.filter((i) => i.psnId).map((i) => [i.psnId!, i.id])), byTitle = new Map<string, string>();
  for (const i of mine) for (const t of [i.title, i.originalTitle]) if (t) byTitle.set(titleKey(t), i.id);
  let added = 0, updated = 0;
  const jobs: typeof queue = [];
  for (const g of games) {
    const status = statusOf(g, Date.now()), hours = g.minutes ? Math.round(g.minutes / 6) / 10 : undefined;
    // la date du dernier trophée est la meilleure idée qu'on ait de la fin
    const finishedAt = status === "termine" ? (g.trophyDate && new Date(g.trophyDate).toLocaleDateString("sv")) || undefined : undefined;
    const id = byPsn.get(g.psnId) ?? byTitle.get(titleKey(g.title)), old = id ? lib.items.get(id) : undefined;
    if (!old) {
      if (known.has(g.psnId)) continue; // supprimée par l'utilisateur : elle ne revient pas
      const item = await lib.create({ kind: "jeu", title: g.title, status, finishedAt, progress: hours, platform: g.platform, psnId: g.psnId, trophies: g.trophies });
      byPsn.set(g.psnId, item.id); byTitle.set(titleKey(g.title), item.id);
      jobs.push({ id: item.id, spare: g.image });
      added++;
      continue;
    }
    const patch: Partial<Item> = {};
    if (!old.psnId) patch.psnId = g.psnId;
    if (!old.platform && g.platform) patch.platform = g.platform;
    if ((hours ?? 0) > (old.progress ?? 0)) patch.progress = hours;
    if (g.trophies && JSON.stringify(g.trophies) !== JSON.stringify(old.trophies)) patch.trophies = g.trophies;
    // le statut choisi à la main reste, sauf si le jeu vient d'être fini ou relié
    const won = (g.trophies?.platinum && !old.trophies?.platinum) || (g.trophies?.story && !old.trophies?.story);
    if (old.status !== "termine" && (won || (!old.psnId && old.status === "envie" && status !== "envie"))) { patch.status = status; if (!old.finishedAt && finishedAt) patch.finishedAt = finishedAt; }
    if (Object.keys(patch).length) { await lib.update(old.id, patch); updated++; }
  }
  void enrich(jobs);
  return { added, updated };
}

/** Le livre déjà dans la bibliothèque, d'après ce que dit l'EPUB. */
const sameBook = (title: string, creator?: string, isbn?: string) =>
  [...lib.items.values()].find((i) => i.kind === "livre" && ((isbn && i.isbn === isbn) || (norm(i.title) === norm(title) && (!creator || norm(i.creator ?? "") === norm(creator)))));
/** Un dossier et ce qu'il contient, ou le dossier lui-même s'il n'y a que des images (et leur ComicInfo.xml). */
async function inside(dir: string): Promise<string[]> {
  const l = await walk(dir);
  if (l.some((p) => readerFor(p) !== "external")) return l;
  return (await readdir(dir)).some((n) => IMAGE_EXT.has(extOf(n))) ? [`${dir}/`] : l;
}
/** Des fichiers ont changé de dossier : les fiches et les synchronisations suivent. */
async function follow(from: string, to: string) {
  for (const f of [...lib.items.values()].flatMap((i) => i.files)) if (f.path.startsWith(`${from}/`)) await sync.moved(f.path, to + f.path.slice(from.length)).catch(() => {});
  return lib.relocate(from, to);
}

// ---------- ce que l'interface peut demander ----------
const api = {
  init: () => ({ episodes: releases.all, items: [...lib.items.values()], broken: lib.broken, error: libraryError, settings, roots: rootsOnline(), mac: process.platform === "darwin" }),
  async setSettings(patch: Partial<Settings>) {
    const r = await saveSettings(patch);
    if (patch.tvdbKey || patch.tvdbPin) releases.forget();
    if (patch.tvdbKey || patch.tvdbPin) void releases.check().catch((e) => console.error("[épisodes]", (e as Error).message));
    return r;
  },
  /** Les clés sont-elles bien chiffrées et lisibles ? Vide si tout va bien. */
  keysTrouble: () => process.platform !== "darwin" || (vault.safe && !Object.keys(stuck).length) ? ""
    : Object.keys(stuck).length ? "Le Trousseau du Mac n'a pas rendu tes clés. Rouvre l'app et accepte sa demande, ou colle-les à nouveau." : "Le Trousseau du Mac a refusé l'accès : tes clés sont enregistrées sans être chiffrées.",
  async tvdbCheck() { await tvdbCheck(settings); return true; },
  search: (kind: Kind, q: string) => search(kind, q, settings),
  zlibSearch: (q: string, language?: string): Promise<ZlibBook[]> => searchZlib(q, language),
  async zlibDownload(id: string) {
    const file = await downloadZlib(id, settings.libraryDir);
    const meta = await epubInfo(file).catch(() => null);
    const title = meta?.title?.trim() || path.basename(file, path.extname(file));
    const isbn = meta?.isbn;
    const creator = meta?.creator;
    const item = sameBook(title, creator, isbn) ?? await lib.create({ kind: "livre", title, creator, isbn, status: "envie" });
    await lib.addFiles(item.id, [{ path: file, label: path.basename(file) }]);
    void coverFromFile(item.id);
    const updated = lib.get(item.id);
    return { item: updated, file: updated.files.find((f) => f.path === file)! };
  },
  async addFromCatalog(kind: Kind, r: CatalogResult, status: Item["status"]) {
    const full = await details(r, settings);
    const item = await lib.create({ ...fromCatalog(full), kind, title: full.title, status, startedAt: status === "encours" ? today() : undefined });
    void tryCover(item.id, full.image, ...(full.images ?? []));
    return item;
  },
  async applyCatalog(id: string, r: CatalogResult) {
    const full = await details(r, settings), old = lib.get(id), was = old.source;
    // ce que l'ancienne fiche avait apporté ne concerne pas la nouvelle
    const wrong: Partial<Item> = was && (was.catalog !== r.catalog || was.id !== r.id) ? { originalTitle: undefined, creator: undefined, year: undefined, synopsis: undefined, total: undefined, ...(old.platform !== "PC (Steam)" && { steamId: undefined }) } : {};
    const item = await lib.update(id, { ...wrong, ...fromCatalog(full) });
    await tryCover(id, full.image, ...(full.images ?? []));
    return lib.get(item.id);
  },
  create: (data: Partial<Item> & { kind: Kind; title: string }) => lib.create(data),
  update: (id: string, patch: Partial<Item>) => lib.update(id, patch),
  async remove(id: string) { await sync.forget(id, lib.get(id).files.map((f) => f.id)); await lib.remove(id); },
  async coverFromUrl(id: string, url: string) { return lib.setCover(id, await getImage(url)); },
  async coverFromDisk(id: string) {
    const [p] = await pick({ properties: ["openFile"], filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif", "avif"] }] });
    return p ? lib.setCover(id, await readFile(p)) : null;
  },
  coverFromData: (id: string, data: Uint8Array) => lib.setCover(id, data),

  /** Fichiers lâchés depuis le Finder. Rend le nombre de fichiers rattachés ou d'œuvres ajoutées. */
  async dropFiles(paths: string[], id: string | null, kind: Kind | null) {
    // un export (MyAnimeList, Goodreads…) lâché dans la fenêtre
    if (!id && paths.length === 1 && /\.(xml|csv|gz)$/i.test(paths[0])) return readExport(paths[0], kind ?? "jeu");
    const all: string[] = [];
    for (const p of paths) {
      if (!(await stat(p)).isDirectory()) { all.push(p); continue; }
      all.push(...await inside(p));
    }
    const k = id ? lib.get(id).kind : kind;
    const groups = groupFiles(all, { path: path.dirname(paths[0]), kind: k ?? "auto" }, id ? [] : lib.items.values());
    const files = groups.flatMap((g) => g.files);
    if (!files.length) throw new Error("Aucun fichier que l'app sache lire. Vidéos, PDF, EPUB, CBZ, CBR et dossiers d'images fonctionnent. Un audiolivre se lâche sur l'étagère Livres ou sur sa fiche.");
    if (!id) return api.importGroups(groups);
    await lib.addFiles(id, files);
    void coverFromFile(id);
    return files.length;
  },
  psnState: () => psn.state,
  /** Ouvre la page de Sony, ou utilise un code NPSSO collé. Rend null si la fenêtre est fermée. */
  async psnConnect(npsso?: string) {
    if (npsso) await psn.signInNpsso(npsso);
    else { const back = await askSignIn("Connexion PlayStation", psn.signInUrl, `${SCHEME}:`, win ?? undefined); if (!back) return null; await psn.signIn(back); }
    return psn.sync(storePsn);
  },
  psnSync: () => psn.sync(storePsn),
  psnDisconnect: () => psn.signOut(),
  updateState: () => updater.state,
  updateCheck: () => updater.check(),
  async updateSettle() { await updater.settle(); app.quit(); },
  updateNow() { reopen = true; app.quit(); },
  badge(n: number) { app.setBadgeCount(Math.max(0, Math.floor(n))); },
  /** Menu du clic droit, celui du système. */
  cardMenu(id: string) {
    const i = lib.get(id), f = nextFile(i);
    const set = (patch: Partial<Item>) => void lib.update(id, patch).catch((e) => console.error(e));
    Menu.buildFromTemplate([
      ...(f ? [{ label: f.position && !f.position.done ? "Reprendre" : "Ouvrir", click: () => send("play", { item: id, file: f.id }) }] : []),
      { label: "Voir la fiche", click: () => send("open", id) },
      { type: "separator" },
      ...STATUSES.map((s): Electron.MenuItemConstructorOptions => ({ label: statusLabel(i.kind, s), type: "radio", checked: i.status === s, click: () => set({ status: s }) })),
      { type: "separator" },
      { label: "Favori", type: "checkbox", checked: Boolean(i.favorite), click: () => set({ favorite: !i.favorite }) },
      { label: "Ma note", submenu: [...[10, 8, 6, 4, 2].map((n): Electron.MenuItemConstructorOptions => ({ label: "★".repeat(n / 2), type: "radio", checked: i.rating === n, click: () => set({ rating: n }) })), { type: "separator" }, { label: "Effacer", enabled: Boolean(i.rating), click: () => set({ rating: undefined }) }] },
      ...(f ? [{ type: "separator" as const }, { label: "Montrer dans le Finder", click: () => void filePath(id, f.id).then((p) => shell.showItemInFolder(p), (e) => send("oops", (e as Error).message)) }] : []),
    ]).popup({ window: win ?? undefined });
  },
  async attachFiles(id: string, folder: boolean) {
    const item = lib.get(id);
    const picked = await pick({ properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"] });
    if (!picked.length) return null;
    let paths = picked;
    if (folder) paths = await inside(picked[0]);
    const groups = groupFiles(paths, { path: path.dirname(picked[0]), kind: item.kind }, []);
    let files = groups.flatMap((g) => g.files);
    if (!folder) {
      const seen = new Set(files.map((f) => f.path));
      files = [...files, ...picked.filter((p) => !seen.has(p)).map((p) => ({ path: p, label: path.basename(p) }))];
    }
    if (!files.length) throw new Error("Aucun fichier lisible dans ce dossier.");
    await lib.addFiles(id, files);
    void coverFromFile(id);
    return lib.get(id);
  },
  async detachFile(id: string, fileId: string) { await sync.forget(id, [fileId]); return lib.update(id, { files: lib.get(id).files.filter((f) => f.id !== fileId) }); },
  savePosition(id: string, fileId: string, pos: Omit<FilePosition, "at">) {
    if (!fileId.startsWith("web~")) return lib.savePosition(id, fileId, pos, reach(id, fileId));
    const item = lib.get(id), c = scanChapter(fileId);
    if (!item.scan || !c) throw new Error("Ce chapitre n'est plus ouvert.");
    return lib.update(id, { scan: { ...item.scan, chapter: c.path, label: c.label, position: { ...pos, at: new Date().toISOString() } }, ...(item.status === "envie" || item.status === "pause" ? { status: "encours" as const } : {}) });
  },
  searchScans: (titles: string[]) => searchScans(titles),
  /** Les chapitres en ligne et celui à ouvrir ; `pick` change de source, en gardant le chapitre s'il y est aussi. */
  async openScan(id: string, pick?: Scan) {
    const item = lib.get(id), scan = pick ?? item.scan;
    if (!scan) throw new Error("Choisis d'abord une source.");
    const chapters = await scanChapters(scan.manga), old = item.scan;
    let i = chapters.findIndex((c) => c.path === old?.chapter);
    if (i < 0 && old?.label) i = chapters.findIndex((c) => c.label === old.label);
    if (i >= 0 && old?.position?.done && chapters[i + 1]) i++;
    if (pick) await lib.update(id, { scan: { source: pick.source, manga: pick.manga, title: pick.title, ...(old?.source === pick.source && old.title === pick.title ? { chapter: old.chapter, position: old.position } : {}), label: old?.label } });
    return { chapters, file: chapters[Math.max(0, i)].id };
  },
  setDone: (id: string, fileId: string, done: boolean) => lib.setDone(id, fileId, done, reach(id, fileId)),
  /** « J'ai vu jusqu'à cet épisode » : le statut suit. */
  async seen(id: string, rank: number) {
    const item = lib.get(id), s = releases.of(item);
    const patch: Partial<Item> = { progress: rank };
    if (s && rank >= s.eps.length && s.ended) patch.status = "termine";
    else if (rank > 0 || item.status === "termine") patch.status = "encours";
    if (item.status === "termine" && patch.status === "encours") patch.finishedAt = undefined;
    return lib.update(id, patch);
  },
  episodesCheck: (id: string) => releases.check(id),
  async addSequel(id: string) {
    const r = await releases.sequel(lib.get(id));
    const old = [...lib.items.values()].find((i) => i.kind === "anime" && i.source?.catalog === "anilist" && i.source.id === r.id);
    if (old) return old;
    const item = await lib.create({ ...fromCatalog(r), kind: "anime", title: r.title, status: "envie" });
    void tryCover(item.id, r.image);
    return item;
  },
  async checkFile(id: string, fileId: string) { await filePath(id, fileId); return true; },
  async openExternal(id: string, fileId: string) {
    const err = await shell.openPath(await filePath(id, fileId));
    if (err) throw new Error(err);
  },
  async reveal(id: string, fileId: string) { shell.showItemInFolder(await filePath(id, fileId)); },
  async openTrailer(id: string) { await shell.openExternal(await trailerOf(lib.get(id), settings)); },
  async streamAnime(id: string, fileId?: string) {
    const item = lib.get(id);
    if (item.kind !== "anime") throw new Error("ani-cli est réservé aux fiches anime.");
    const file = fileId ? item.files.find((f) => f.id === fileId) : nextFile(item);
    const episode = file?.episode ?? (item.progress ?? 0) + 1;
    // demandé sur le Mac : toujours un lien neuf
    aniLinks.delete(`${id}~${episode}`);
    const token = await aniStream(id, episode), resolved = remoteStreams.get(token)!;
    fluxAni.set(token, episode);
    // Le fichier existant sert uniquement de contexte pour le lecteur et le suivi de position.
    // Si la fiche n'en a pas, le renderer crée un fichier de session éphémère.
    return { item: id, file: file?.id, episode, url: `app://local/remote/${token}`, subtitle: resolved.subtitle, referer: resolved.referer, origin: resolved.origin, hls: resolved.hls };
  },
  /** Cherche un sous-titre sur OpenSubtitles ; `again` oublie un échec récent. */
  async findSubtitle(id: string, fileId: string, lang: string, again?: boolean) {
    const item = lib.get(id), file = item.files.find((f) => f.id === fileId);
    if (!file) throw new Error("Ce fichier n'est plus rattaché à la fiche.");
    const p = await findSubtitle(await filePath(id, fileId), item, file, lang, settings.openSubtitlesKey, cacheDir(), again);
    return p && { id: `f${p}` };
  },
  async findRemoteSubtitle(id: string, season: number | undefined, episode: number | undefined, lang: string, again?: boolean) {
    const item = lib.get(id);
    const p = await findSubtitleByTitle(item, { id: "remote", path: "", label: "Streaming", season, episode }, lang, settings.openSubtitlesKey, cacheDir(), again);
    return p && { id: `f${p}` };
  },
  async remoteSubtitleFile(subId: string) {
    if (!subId.startsWith("f")) throw new Error("Sous-titre distant invalide.");
    const p = subId.slice(1), root = path.join(cacheDir(), "opensubtitles") + path.sep;
    if (!p.startsWith(root)) throw new Error("Sous-titre distant refusé.");
    return ff.subtitles("", subId, cacheDir());
  },
  whereToWatch: (id: string, episode?: number) => whereToWatch(lib.get(id), episode, settings, settings.country || app.getLocaleCountryCode() || "FR"),
  async torrentioStreams(id: string, episode?: number, season?: number) {
    const item = lib.get(id);
    const streams = await torrentioStreams(item, settings.torrentioManifestUrl || TORRENTIO_MANIFEST, settings.tmdbKey, episode, season);
    await mkdir(torrentsDir(), { recursive: true });
    const playable = [];
    for (const stream of streams) {
      const token = randomUUID();
      fluxEpisode.set(token, { s: season, n: episode });
      if (stream.url) {
        remoteStreams.set(token, { url: stream.url, hls: /mpegurl|\.m3u8(?:$|\?)/i.test(stream.url) });
        playable.push({ ...stream, url: `app://local/remote/${token}`, sourceUrl: stream.url });
      } else if (stream.infoHash) {
        torrents.set(token, { infoHash: stream.infoHash, sources: stream.sources, fileIdx: stream.fileIdx });
        playable.push({ ...stream, url: `app://local/torrent/${token}` });
      }
    }
    return playable;
  },
  torrentPlaybackError(url: string) {
    const source = new URL(url);
    const match = source.protocol === "app:" && source.hostname === "local" && source.pathname.match(/^\/torrent\/([a-f0-9-]+)$/i);
    return match ? torrentErrors.get(match[1]) ?? null : null;
  },
  async openUrl(url: string) { if (/^(https?|steam):\/\//i.test(url)) await shell.openExternal(url); },
  openLibraryDir: () => shell.openPath(settings.libraryDir),

  async addRoot(kind: Root["kind"]) {
    const [p] = await pick({ properties: ["openDirectory"], message: "Choisis un dossier ou un disque entier", defaultPath: process.platform === "darwin" ? "/Volumes" : undefined });
    if (p && !settings.roots.some((r) => r.path === p)) await saveSettings({ roots: [...settings.roots, { path: p, kind }] });
    if (p) send("moved", await heal());
    return rootsOnline();
  },
  async setRoots(roots: Root[]) { await saveSettings({ roots: roots.map(({ path: p, kind }) => ({ path: p, kind })) }); return rootsOnline(); },
  roots: rootsOnline,
  heal,
  async relocateRoot(from: string) {
    const [to] = await pick({ properties: ["openDirectory"], message: "Où se trouve ce dossier maintenant ?" });
    if (!to) return null;
    const moved = await follow(from, to);
    await saveSettings({ roots: settings.roots.map((r) => (r.path === from ? { ...r, path: to } : r)) });
    return { roots: rootsOnline(), moved };
  },
  async scan(rootPath: string): Promise<FoundGroup[]> {
    const root = settings.roots.find((r) => r.path === rootPath);
    if (!root) throw new Error("Dossier inconnu.");
    if (!existsSync(root.path)) throw new Error("Ce disque n'est pas branché.");
    send("moved", await heal()); // avant l'analyse, sinon chaque fichier déplacé serait ajouté en double
    return groupFiles(await walk(root.path, (n) => send("scan", n)), root, lib.items.values());
  },
  async importGroups(groups: FoundGroup[]) {
    const jobs: typeof queue = [];
    for (const g of groups) {
      if (g.existingId && lib.items.has(g.existingId)) { await lib.addFiles(g.existingId, g.files); continue; }
      let data: Partial<Item> = {};
      if (extOf(g.files[0].path) === "epub") {
        const e = await epubInfo(g.files[0].path).catch(() => null);
        if (e) data = { title: e.title, creator: e.creator, isbn: e.isbn };
        const same = g.kind === "livre" && e?.title && sameBook(e.title, e.creator, e.isbn);
        if (same && !same.files.some((f) => extOf(f.path) === "epub")) { await lib.addFiles(same.id, g.files); continue; } // deux tomes portent souvent le même titre à l'intérieur
      }
      const item = await lib.create({ ...data, kind: g.kind, title: data.title || g.title, year: g.year });
      await lib.addFiles(item.id, g.files);
      jobs.push({ id: item.id });
    }
    void enrich(jobs);
    return groups.length;
  },
  enrichMissing() {
    const jobs = [...lib.items.values()].filter((i) => !i.source || !i.cover || unfinished(i)).map((i) => ({ id: i.id, full: true }));
    void enrich(jobs);
    return jobs.length;
  },

  async importFile(fallback: Kind) {
    const [p] = await pick({ properties: ["openFile"], filters: [{ name: "Exports", extensions: ["csv", "zip", "xml", "gz"] }] });
    return p ? readExport(p, fallback) : null;
  },
  /** Trouve le SteamID en passant par la page de connexion de Steam. */
  async steamConnect() {
    const back = await askSignIn("Connexion Steam", STEAM_SIGN_IN, STEAM_BACK, win ?? undefined);
    if (!back) return null;
    await saveSettings({ steamUser: steamIdOf(back) });
    return settings;
  },
  async importSteam() { return { source: "Steam", ...(await importEntries(await steamLibrary(settings.steamKey, settings.steamUser))) }; },

  async moveLibrary() {
    const [p] = await pick({ properties: ["openDirectory", "createDirectory"], message: "Choisis le nouveau dossier de ta bibliothèque" });
    if (!p || p === settings.libraryDir) return false;
    const from = settings.libraryDir;
    if (p.startsWith(`${from}/`)) throw new Error("Choisis un dossier en dehors de la bibliothèque actuelle.");
    // un dossier qui contient déjà une bibliothèque est ouvert tel quel ; sinon on y copie l'actuelle, sans effacer l'ancienne
    const copy = !existsSync(path.join(p, "items")) && existsSync(path.join(from, "items"));
    if (copy) {
      const bring = async (d: string, force = true) => { if (existsSync(path.join(from, d))) await cp(path.join(from, d), path.join(p, d), { recursive: true, force }); };
      for (const d of ["covers", "sync", "Z-Library"]) await bring(d);
      // les fiches en dernier et sous un autre nom : une copie interrompue ne passe jamais pour une bibliothèque entière
      const half = path.join(p, "items.copie");
      await rm(half, { recursive: true, force: true });
      await lib.flush();
      await cp(path.join(from, "items"), half, { recursive: true, filter: (f) => !f.endsWith(".tmp") });
      await bring("covers", false); // celles arrivées pendant la copie : une fiche citerait une image absente
      await rename(half, path.join(p, "items"));
    }
    await saveSettings({ libraryDir: p });
    await openLibrary();
    if (copy) await follow(path.join(from, "Z-Library"), path.join(p, "Z-Library"));
    return true;
  },
  reload: () => openLibrary(),

  async videoInfo(id: string, fileId: string, hevc: boolean) { return ff.videoInfo(await filePath(id, fileId), { hevc }); },
  async prepareStream(id: string, fileId: string, o: { sid: string; t: number; audio: number; copy: boolean }) {
    const file = await filePath(id, fileId);
    const offset = o.copy ? await ff.keyframeBefore(file, o.t) : Math.max(0, o.t);
    const q = new URLSearchParams({ sid: o.sid, t: String(offset), audio: String(o.audio), copy: o.copy ? "1" : "", n: String(Date.now()) });
    return { url: `app://local/stream/${id}/${fileId}?${q}`, offset };
  },
  stopStream: (sid: string) => ff.stopStream(sid),
  /** Envoie la vidéo ouverte à la télé, d'où qu'elle vienne : disque, ani-cli ou Torrentio. */
  async castStart(id: string, fileId: string, o: CastOptions, remoteUrl?: string) {
    // l'app Samsung est ouverte : elle lit la vidéo elle-même, sans rien préparer
    if (tv.live) {
      const token = remoteUrl && new URL(remoteUrl).pathname.split("/")[2], ani = token && fluxAni.get(token);
      const file = !token ? fileId : ani ? `flux~ani~${ani}` : `flux~jeton~${token}`;
      lent = { item: id, file, at: o.start };
      macWaits = Boolean(token);
      send("tele", { state: "prepare", progress: 0 });
      // le lecteur du Mac ne connaît pas les pistes d'un flux : la télé choisit d'après les réglages
      tv.order({ a: "lire", item: id, file, at: o.start, audio: token ? undefined : o.audio, cues: o.subs.cues, name: o.subs.name });
      return;
    }
    if (process.platform !== "darwin") throw new Error("La télé n'est disponible que sur Mac.");
    const me = ++castTurn;
    let src: CastSource;
    if (remoteUrl) {
      const [, from, token] = new URL(remoteUrl).pathname.split("/");
      const source = remoteStreams.get(token);
      if (from === "torrent") src = { url: await torrentRelay(token), size: (await openTorrent(token)).file.length };
      else if (from === "remote" && source) src = { url: source.url, referer: source.referer, origin: source.origin, audioUrl: source.audio, hls: source.hls };
      else throw new Error("Flux expiré.");
    } else {
      const file = await filePath(id, fileId);
      src = { url: file, size: (await stat(file)).size };
    }
    if (me !== castTurn) return; // annulé pendant l'ouverture du torrent
    await startCast(src, o, { helper: path.join(here, "../native/Tele.app/Contents/MacOS/Tele").replace("app.asar", "app.asar.unpacked"), tmp: path.join(cacheDir(), "tmp"), tell: (s) => {
      // choisir la télé fait passer le Mac sur l'outil d'envoi : on lui rend le lecteur
      if (s.tv && !onTv) win?.focus();
      onTv = Boolean(s.tv);
      send("tele", s);
    } });
  },
  castStop() {
    castTurn++;
    if (!lent) return stopCast();
    const { at } = lent;
    lent = null;
    tv.order({ a: "stop" });
    return at;
  },
  castSubs: (s: CastSubs) => (lent ? tv.order({ a: "titres", cues: s.cues, name: s.name }) : castSubs(s)),
  castPlay: (on: boolean) => (lent ? tv.order({ a: on ? "play" : "pause" }) : orderCast({ a: on ? "play" : "pause" })),
  castSeek: (t: number) => (lent ? tv.order({ a: "aller", at: t }) : orderCast({ a: "aller", t })),
  tvStatus: () => tvStatus(),
  /** Laisse ou non les télés Samsung trouver ce Mac. */
  async tvSwitch(on: boolean) {
    if (on) await tv.start(Number(process.env.MILLEMEDIA_TV) || TV_PORT); else await tv.stop();
    await saveSettings({ tvOn: on });
    return tvStatus();
  },
  async tvAnswer(yes: boolean) { await tv.accept(yes); return tvStatus(); },
  async tvForget(id: string) {
    await saveSettings({ tvs: settings.tvs.filter((t) => t.id !== id) });
    await tv.forgot();
    return tvStatus();
  },
  /** La couleur choisie dans l'app, reprise par la télé. */
  setLook(p: string) { palette = p; tellTv(); },
  /** Ouvre la liste des télés au-dessus du bouton, donné par son centre dans la page. */
  castPick(x: number, y: number) {
    if (!win) return;
    const b = win.getContentBounds(), z = win.webContents.getZoomFactor();
    orderCast({ a: "choisir", x: b.x + x * z, y: b.y + y * z });
  },
  async subtitle(id: string, fileId: string, subId: string) { return ff.subtitles(await filePath(id, fileId), subId, cacheDir()); },
  async remoteSubtitle(url: string, referer?: string, origin?: string) {
    if (!/^https?:\/\//i.test(url)) throw new Error("Adresse de sous-titres refusée.");
    const headers: Record<string, string> = {};
    if (referer && /^https?:\/\//i.test(referer)) headers.Referer = referer;
    if (origin && /^https?:\/\//i.test(origin)) headers.Origin = origin;
    const r = await net.fetch(url, { headers, ...AS_SITE });
    if (!r.ok) throw new Error(`Sous-titres indisponibles (${r.status}).`);
    return r.text();
  },
  async pickSubtitle() {
    const [p] = await pick({ properties: ["openFile"], filters: [{ name: "Sous-titres", extensions: ["srt", "ass", "ssa", "vtt"] }] });
    return p ? { id: `f${p}`, title: path.basename(p) } : null;
  },
  async comicPages(id: string, fileId: string) { if (fileId.startsWith("web~")) return (await scanPages(fileId)).length; return (await comic(await filePath(id, fileId), cacheDir())).pages.length; },
  /** Durée et chapitres de toutes les parties audio d'une fiche. */
  async audioParts(id: string, fileId: string): Promise<AudioPart[]> {
    let files: { id: string; path: string }[] = lib.get(id).files.filter((f) => readerFor(f.path) === "audio" && existsSync(f.path));
    const [book, inner] = fileId.split("~");
    if (inner !== undefined) {
      const names = (await epubOverlay(await filePath(id, book)))?.audio ?? [];
      files = [];
      for (let n = 0; n < names.length; n++) files.push({ id: `${book}~${n}`, path: await filePath(id, `${book}~${n}`) });
    }
    const out: AudioPart[] = [];
    for (let i = 0; i < files.length; i += 4) out.push(...await Promise.all(files.slice(i, i + 4).map(async (f) => {
      const p = await ff.probe(f.path);
      return { id: f.id, duration: p.duration, chapters: p.chapters, direct: ["aac", "mp3", "opus", "vorbis", "flac"].includes(p.audio[0]?.codec) || /^pcm_/.test(p.audio[0]?.codec ?? "") };
    })));
    return out;
  },
  syncState: (id: string, fileId: string) => sync.state(id, fileId),
  syncData: (id: string, fileId: string) => sync.data(id, fileId),
  syncStart: (id: string, fileId: string, book: BookText) => sync.start(id, fileId, book),
  syncStop: () => sync.stop(),
  addTime: (id: string, field: "readTime" | "listenTime", seconds: number) => lib.addTime(id, field, seconds),
  /** Lecteur fermé : les archives sont rendues au disque, et le torrent arrête de se télécharger. */
  releaseFiles() {
    castTurn++; void stopCast(); // d'abord la télé : sinon ffmpeg redemande le torrent, qui repart seul
    closeComics();
    macWaits = false;
    if (torrentEngine && !tvTorrent) void torrentEngine.stop().then(trimTorrents);
  },
  fullscreen: (on: boolean) => win?.setFullScreen(on),
};
export type Api = typeof api;

// ---------- app://local/… : interface, pochettes, fichiers et flux ----------
const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", avif: "image/avif", wasm: "application/wasm", woff2: "font/woff2", json: "application/json", pdf: "application/pdf", epub: "application/epub+zip",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", mkv: "video/x-matroska", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", m4b: "audio/mp4", aac: "audio/aac",
  flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav",
};
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' blob:; img-src 'self' https: data: blob:; font-src 'self' data: blob:; media-src 'self' blob: https:; connect-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'";

async function sendFile(file: string, req: Request, headers: Record<string, string> = {}): Promise<Response> {
  const { size } = await stat(file);
  const h: Record<string, string> = { "Content-Type": MIME[extOf(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes", ...headers };
  const r = byteRange(req.headers.get("range"), size);
  if (!r) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const { start, end, part } = r;
  if (part) h["Content-Range"] = `bytes ${start}-${end}/${size}`;
  h["Content-Length"] = String(size ? end - start + 1 : 0);
  if (req.method === "HEAD" || !size) return new Response(null, { status: part ? 206 : 200, headers: h });
  const s = createReadStream(file, { start, end });
  s.on("error", (e) => console.error("[lecture]", e.message)); // disque débranché en pleine lecture
  return new Response(Readable.toWeb(s) as ReadableStream, { status: part ? 206 : 200, headers: h });
}

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  try {
    switch (parts[0]) {
      case "cover": return await sendFile(path.join(lib.coversDir, path.basename(parts[1])), req, { "Cache-Control": "max-age=31536000" });
      case "file": return await sendFile(await filePath(parts[1], parts[2]), req);
      case "page": {
        const i = Number(parts[3]), web = parts[2].startsWith("web~") ? await scanPage(parts[2], i) : null;
        const c = web ? null : await comic(await filePath(parts[1], parts[2]), cacheDir());
        const data = web?.data ?? await c!.read(i);
        const w = Number(url.searchParams.get("w"));
        if (w) {
          // vignette ; les formats que macOS ne sait pas réduire passent tels quels
          const img = nativeImage.createFromBuffer(data);
          if (!img.isEmpty()) return new Response(new Uint8Array(img.resize({ width: Math.min(w, 600), quality: "good" }).toJPEG(78)), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "max-age=3600" } });
        }
        return new Response(new Uint8Array(data), { headers: { "Content-Type": web?.type ?? MIME[extOf(c!.pages[i])] ?? "image/jpeg", "Cache-Control": "max-age=3600" } });
      }
      case "stream": {
        const file = await filePath(parts[1], parts[2]);
        const p = await ff.probe(file);
        const q = url.searchParams;
        const audio = Number(q.get("audio") ?? 0);
        const body = ff.openStream({
          sid: q.get("sid")!, file, t: Number(q.get("t")), audio, copy: Boolean(q.get("copy")), hevc: p.video?.codec === "hevc",
          copyAudio: p.audio[audio]?.codec === "aac", video: Boolean(p.video), mac: process.platform === "darwin",
        });
        return new Response(body, { headers: { "Content-Type": p.video ? "video/mp4" : "audio/mp4", "Cache-Control": "no-store" } });
      }
      case "torrent": {
        const token = parts[1];
        torrentErrors.delete(token); // un nouvel essai ne doit pas afficher l'ancienne panne
        const session = await openTorrent(token);
        return torrentResponse(session.file, req, MIME[extOf(session.file.name)] ?? "video/mp4", (e) => recordTorrentError(token, e));
      }
      case "remote": {
        const source = remoteStreams.get(parts[1]);
        if (!source) return new Response("Flux expiré.", { status: 404 });
        const target = url.searchParams.get("source") ?? source.url;
        let targetUrl: URL;
        try { targetUrl = new URL(target); } catch { return new Response("Adresse de flux invalide.", { status: 400 }); }
        if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") return new Response("Adresse de flux refusée.", { status: 400 });
        const headers = new Headers(req.headers);
        // l'adresse interne de l'app ferait refuser la demande par certains serveurs
        for (const h of ["host", "origin", "referer"]) headers.delete(h);
        if (source.referer) headers.set("Referer", source.referer);
        if (source.origin) headers.set("Origin", source.origin);
        const r = await net.fetch(targetUrl.href, { method: req.method, headers, ...AS_SITE });
        if (!r.ok) return new Response(`Le serveur vidéo a répondu ${r.status}.`, { status: r.status, headers: { "Cache-Control": "no-store" } });
        const type = r.headers.get("content-type") ?? "";
        if (/mpegurl/i.test(type) || /\.m3u8(?:$|\?)/i.test(targetUrl.href)) {
          const manifest = await r.text();
          const base = new URL(r.url || targetUrl.href);
          const local = (ref: string) => {
            try {
              const next = new URL(ref, base);
              if (next.protocol !== "https:" && next.protocol !== "http:") return ref;
              return `app://local/remote/${parts[1]}?source=${encodeURIComponent(next.href)}`;
            } catch { return ref; }
          };
          const rewritten = manifest.replace(/URI="([^"]+)"/g, (_all, ref: string) => `URI="${local(ref)}"`).split(/\r?\n/).map((line) => line && !line.startsWith("#") ? local(line) : line).join("\n");
          return new Response(rewritten, { headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" } });
        }
        return r;
      }
      default: {
        const file = path.join(ui, path.normalize(`/${parts.join("/") || "index.html"}`));
        return await sendFile(file, req, { "Content-Security-Policy": CSP });
      }
    }
  } catch (e) {
    if (parts[0] === "torrent") {
      recordTorrentError(parts[1], e);
      return new Response(torrentErrors.get(parts[1]), { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
    return new Response((e as Error).message, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

/** ffmpeg ne lit pas « app:// » : les torrents lui passent par une adresse que seul ce Mac peut joindre. */
let relay: Promise<number> | null = null;
async function torrentRelay(token: string): Promise<string> {
  relay ??= new Promise<number>((resolve, reject) => {
    const server = createServer((req, res) => {
      const token = req.url?.match(/^\/([a-f0-9-]{36})$/i)?.[1];
      if (!token || !["GET", "HEAD"].includes(req.method ?? "")) { res.writeHead(404).end(); return; }
      void handle(new Request(`app://local/torrent/${token}`, { method: req.method, headers: req.headers.range ? { range: req.headers.range } : {} })).then((r) => {
        res.writeHead(r.status, Object.fromEntries(r.headers));
        if (!r.body) { res.end(); return; }
        const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream);
        body.on("error", () => res.destroy());
        res.on("close", () => body.destroy());
        body.pipe(res);
      }, () => res.destroy());
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
  });
  return `http://127.0.0.1:${await relay}/${token}`;
}

// ---------- fenêtre ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 900, minHeight: 600, show: false, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 33, y: 29 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0e0e10" : "#fdfdfd",
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once("ready-to-show", () => win?.show());
  win.on("enter-full-screen", () => send("fullscreen", true));
  win.on("leave-full-screen", () => send("fullscreen", false));
  // rien ne remplace l'app dans sa fenêtre ; les liens s'ouvrent dans le navigateur
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) void shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("app://local/")) { e.preventDefault(); if (/^https?:/.test(url)) void shell.openExternal(url); } });
  // sur Mac, l'app continue sans fenêtre : une fenêtre détruite ne doit plus servir
  const mine = win;
  mine.on("closed", () => { if (win === mine) win = null; });
  void win.loadURL("app://local/index.html");
}
let started = false; // avant, ni l'adresse app:// ni la bibliothèque ne sont prêtes
function showWindow() {
  if (!win) { if (started) createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function menu() {
  const go = (label: string, view: string, accelerator?: string): Electron.MenuItemConstructorOptions => ({ label, accelerator, click: () => send("go", view) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ label: app.name, submenu: [{ role: "about", label: "À propos" }, { type: "separator" }, go("Réglages…", "reglages", "Cmd+,"), { type: "separator" }, { role: "hide", label: "Masquer" }, { role: "quit", label: "Quitter" }] } as Electron.MenuItemConstructorOptions] : []),
    { label: "Fichier", submenu: [go("Ajouter une œuvre…", "ajouter", "CmdOrCtrl+N"), go("Rechercher", "recherche", "CmdOrCtrl+F"), { type: "separator" }, { role: "close", label: "Fermer la fenêtre" }] },
    { label: "Édition", submenu: [{ role: "undo", label: "Annuler" }, { role: "redo", label: "Rétablir" }, { type: "separator" }, { role: "cut", label: "Couper" }, { role: "copy", label: "Copier" }, { role: "paste", label: "Coller" }, { role: "selectAll", label: "Tout sélectionner" }] },
    { label: "Présentation", submenu: [go("Accueil", "accueil", "CmdOrCtrl+1"), ...KINDS.map((k, i) => go(k.plural, k.id, `CmdOrCtrl+${i + 2}`)), { type: "separator" }, { role: "togglefullscreen", label: "Plein écran" }, { role: "toggleDevTools", label: "Outils de développement" }] },
  ]));
}

app.on("second-instance", showWindow);
app.on("activate", () => { if (!win) showWindow(); });
app.on("window-all-closed", () => { ff.stopAllStreams(); void stopCast(); api.releaseFiles(); if (process.platform !== "darwin") app.quit(); });
let flushed = false;
/** Un réseau ou une télé qui ne répond plus ne doit pas empêcher l'app de quitter. */
const soon = (p: Promise<unknown>) => Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
app.on("before-quit", (e) => {
  ff.stopAllStreams();
  stopAniCli();
  stopScans();
  sync.stop();
  if (flushed || !lib) return;
  e.preventDefault();
  void Promise.all([lib.flush(), saving.catch(() => {}), soon(stopCast()), soon(tv.stop()), torrentEngine && soon(torrentEngine.closeAll())]).then(() => { flushed = true; app.quit(); });
});

void app.whenReady().then(async () => {
  setFetch(((u: string, i?: RequestInit) => net.fetch(u, i)) as typeof fetch);
  await loadSettings();
  await rm(path.join(cacheDir(), "tmp"), { recursive: true, force: true });
  await openLibrary();
  protocol.handle("app", handle);
  session.defaultSession.setPermissionRequestHandler((_w, perm, cb) => cb(perm === "fullscreen"));
  ipcMain.handle("api", async (e, name: string, args: unknown[]) => {
    if (e.senderFrame !== win?.webContents.mainFrame || !Object.hasOwn(api, name)) throw new Error("refusé");
    // Electron préfixe les erreurs lancées ici : on les renvoie comme données pour garder un message propre
    try { return { ok: await (api as Record<string, (...a: any[]) => unknown>)[name](...args) }; } catch (err) { return { error: (err as Error).message }; }
  });
  menu();
  if (settings.tvOn) await tv.start(Number(process.env.MILLEMEDIA_TV) || TV_PORT).catch((e) => console.error("[tv]", (e as Error).message));
  started = true;
  createWindow();
  await releases.load();
  send("episodes", releases.all);
  // au lancement, puis en surveillant les fiches ajoutées et les sorties du jour
  const watch = () => void releases.check().catch((e) => console.error("[épisodes]", (e as Error).message));
  setTimeout(watch, 4000);
  // une pochette qui n'était pas arrivée : nouvel essai à chaque lancement
  setTimeout(() => { const l = [...(lib?.items.values() ?? [])].filter((i) => i.source && !i.cover).map((i) => ({ id: i.id })); if (l.length) void enrich(l); }, 3000);
  setInterval(watch, 5 * 60_000);
  const consoles = () => { if (psn.state.connected && !libraryError) void psn.sync(storePsn).catch((e) => console.error("[psn]", (e as Error).message)); };
  void psn.load().then(() => { setTimeout(consoles, 8000); setInterval(consoles, 6 * 3_600_000); });
  const fresh = () => void updater.check().catch((e) => console.error("[maj]", (e as Error).message));
  void updater.start().then(() => { setTimeout(fresh, 5000); setInterval(fresh, 3 * 3_600_000); }, (e) => console.error("[maj]", (e as Error).message));
  // sans bloquer l'app quand un disque met du temps à répondre
  let before = "", asking = false;
  setInterval(async () => {
    if (asking) return;
    asking = true;
    const r: Root[] = await Promise.all(settings.roots.map(async (x) => ({ ...x, online: await access(x.path).then(() => true, () => false) })));
    asking = false;
    const key = JSON.stringify(r);
    if (key !== before) { before = key; send("roots", r); }
  }, 4000);
  // ménage du cache, une fois l'app ouverte
  setTimeout(async () => {
    // laissés par les premières versions du streaming d'anime
    for (const n of await readdir(cacheDir()).catch(() => [])) if (/^ani-cli-\w+$/.test(n)) await rm(path.join(cacheDir(), n), { recursive: true, force: true }).catch(() => {});
    await trimTorrents();
    await trim(path.join(cacheDir(), "comics"), COMICS_MAX);
  }, 15_000);
});
