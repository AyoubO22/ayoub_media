// Lecture de mangas en ligne : Suwayomi, installé dans ~/Suwayomi, démarré à la demande et arrêté quand on ne lit plus.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { norm } from "../shared/kinds.ts";
import type { MediaFile, ScanFound } from "../shared/types.ts";

const BASE = process.env.AYOUB_MEDIA_SCANS || "http://127.0.0.1:4567";
const HOME = path.join(os.homedir(), "Suwayomi"), JAR = path.join(HOME, "Suwayomi-Server.jar");
const IDLE = 15 * 60_000;

let child: ChildProcess | null = null;
let starting: Promise<void> | null = null;
let timer: NodeJS.Timeout | undefined;

const alive = () => fetch(`${BASE}/api/v1/settings/about`, { signal: AbortSignal.timeout(2000) }).then(async (r) => r.ok && /^Suwayomi/.test((await r.json() as { name?: string }).name ?? ""), () => false);
export function stopScans() { clearTimeout(timer); child?.kill(); child = null; }

async function start() {
  if (await alive()) return; // déjà ouvert par l'utilisateur : on s'en sert, sans jamais l'arrêter
  if (!existsSync(JAR)) throw new Error("Suwayomi n'est pas installé : place Suwayomi-Server.jar dans le dossier Suwayomi de ton dossier personnel.");
  const home = await promisify(execFile)("/usr/libexec/java_home", ["-v", "21+"]).then((r) => r.stdout.trim(), () => "");
  const set = Object.entries({ rootDir: path.join(HOME, "data"), ip: "127.0.0.1", port: 4567, webUIEnabled: false, systemTrayEnabled: false, initialOpenInBrowserEnabled: false }).map(([k, v]) => `-Dsuwayomi.tachidesk.config.server.${k}=${v}`);
  const mine = spawn(home ? path.join(home, "bin/java") : "java", [...set, "-jar", JAR], { stdio: "ignore" });
  child = mine;
  let dead = false;
  mine.once("error", () => { dead = true; });
  mine.once("exit", () => { dead = true; if (child === mine) child = null; });
  for (const end = Date.now() + 60_000; Date.now() < end && !dead; await new Promise((r) => setTimeout(r, 300))) if (await alive()) return;
  mine.kill();
  throw new Error(dead ? "Suwayomi n'a pas pu démarrer. Il lui faut Java 21 ou plus récent." : "Suwayomi met trop de temps à démarrer. Réessaie.");
}
/** Démarre le serveur au besoin ; sans demande pendant un quart d'heure, il s'arrête et repartira tout seul. */
async function ready() {
  clearTimeout(timer);
  timer = setTimeout(stopScans, IDLE);
  if (child && !starting) return;
  await (starting ??= start().finally(() => { starting = null; }));
}

async function ask<T>(query: string, variables: object, ms = 30_000): Promise<T> {
  await ready();
  const r = await fetch(`${BASE}/api/graphql`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(ms) })
    .catch(() => { throw new Error("La source de scans ne répond pas. Réessaie ou change de source."); });
  const d = await r.json() as { data?: T; errors?: { message: string }[] };
  if (d.errors?.length || !d.data) throw new Error(/cloudflare/i.test(d.errors?.[0]?.message ?? "") ? "Cette source est protégée contre les robots. Change de source." : "La source de scans a répondu par une erreur. Réessaie ou change de source.");
  return d.data;
}

/** Les résultats qui portent bien ce titre, l'exact d'abord. */
export function matching<T extends { title: string }>(found: T[], q: string): T[] {
  const n = norm(q), rank = (t: string) => (t === n ? 0 : t.length >= 4 && n.length >= 4 && (t.includes(n) || n.includes(t)) ? 1 : 2);
  return found.map((m) => ({ m, r: rank(norm(m.title)) })).filter((x) => x.r < 2).sort((a, b) => a.r - b.r).slice(0, 3).map((x) => x.m);
}
interface Raw { id: number; name: string; url: string; chapterNumber: number; sourceOrder: number }
/** Du premier au dernier ; un chapitre publié par deux équipes n'apparaît qu'une fois. */
export function chaptersOf(raw: Raw[]): MediaFile[] {
  const seen = new Set<number>();
  return [...raw].sort((a, b) => a.sourceOrder - b.sourceOrder).filter((c) => c.chapterNumber < 0 || (!seen.has(c.chapterNumber) && seen.add(c.chapterNumber)))
    .map((c) => ({ id: `web~${c.id}`, path: `${encodeURIComponent(c.url)}.cbz`, label: c.name.trim() || `Chapitre ${c.chapterNumber}` }));
}
const CHAPTERS = "mutation($m:Int!){fetchMangaAndChapters(input:{id:$m,fetchManga:false,fetchChapters:true}){chapters{id name url chapterNumber sourceOrder}}}";
const known = new Map<string, MediaFile>();
export async function scanChapters(manga: number): Promise<MediaFile[]> {
  const d = await ask<{ fetchMangaAndChapters: { chapters: Raw[] } }>(CHAPTERS, { m: manga });
  const list = chaptersOf(d.fetchMangaAndChapters.chapters);
  if (!list.length) throw new Error("Cette source n'a aucun chapitre lisible. Change de source.");
  for (const c of list) known.set(c.id, c);
  return list;
}
export const scanChapter = (fileId: string) => known.get(fileId);

/** Cherche chaque variante du titre dans toutes les sources françaises installées ; celles qui échouent sont ignorées. */
export async function searchScans(titles: string[]): Promise<ScanFound[]> {
  const all = (await ask<{ sources: { nodes: { id: string; name: string; lang: string }[] } }>("{sources{nodes{id name lang}}}", {})).sources.nodes.filter((s) => s.lang === "fr");
  if (!all.length) throw new Error("Aucune source française n'est installée dans Suwayomi.");
  const out = await Promise.all(all.map(async (s) => {
    const mangas = new Map<number, { id: number; title: string }>();
    await Promise.all(titles.map(async (q) => {
      const d = await ask<{ fetchSourceManga: { mangas: { id: number; title: string }[] } }>("mutation($s:LongString!,$q:String!){fetchSourceManga(input:{source:$s,type:SEARCH,query:$q,page:1}){mangas{id title}}}", { s: s.id, q }, 15_000).catch(() => null);
      for (const m of matching(d?.fetchSourceManga.mangas ?? [], q)) mangas.set(m.id, m);
    }));
    return Promise.all([...mangas.values()].map(async (m) => ({ source: s.name, manga: m.id, title: m.title, count: await scanChapters(m.id).then((c) => c.length, () => 0) })));
  }));
  const names = titles.map(norm), exact = (f: ScanFound) => Number(names.includes(norm(f.title)));
  return out.flat().filter((f) => f.count).sort((a, b) => exact(b) - exact(a) || b.count - a.count);
}

const pages = new Map<string, Promise<string[]>>();
export function scanPages(fileId: string): Promise<string[]> {
  let p = pages.get(fileId);
  if (!p) {
    p = ask<{ fetchChapterPages: { pages: string[] } }>("mutation($c:Int!){fetchChapterPages(input:{chapterId:$c}){pages}}", { c: Number(fileId.slice(4)) }).then((d) => d.fetchChapterPages.pages);
    p.catch(() => pages.delete(fileId));
    pages.set(fileId, p);
  }
  return p;
}
export async function scanPage(fileId: string, i: number): Promise<{ data: Buffer; type: string }> {
  const at = (await scanPages(fileId))[i];
  if (!at) throw new Error("Page introuvable.");
  await ready();
  const r = await fetch(new URL(at, BASE), { signal: AbortSignal.timeout(45_000) }), type = r.headers.get("content-type") ?? "";
  if (!r.ok || !type.startsWith("image/")) { pages.delete(fileId); throw new Error("La source n'a pas envoyé cette page."); }
  return { data: Buffer.from(await r.arrayBuffer()), type };
}
