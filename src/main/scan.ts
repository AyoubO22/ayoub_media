// Parcourt un dossier (souvent un disque externe) et regroupe les fichiers par œuvre.
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { FoundGroup, Item, Kind, Root } from "../shared/types.ts";
import { AUDIO_EXT, IMAGE_EXT, VIDEO_EXT, extOf, norm } from "../shared/kinds.ts";
import { parseTitle, parseVideo, parseVolume } from "./names.ts";

const SKIP = /^(\.|\$|@eaDir$|System Volume Information$|node_modules$)|\.(app|photoslibrary|photolibrary|bundle)$/i;
const SAMPLE = /(^|[\s._-])(sample|trailer|bande[ ._-]annonce)([\s._-]|$)/i;
const COMIC = new Set(["cbz", "cbr"]);

export async function walk(root: string, onProgress: (n: number) => void = () => {}): Promise<string[]> {
  const out: string[] = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) {
      if (dir === root) throw e;
      continue; // dossier protégé : on passe
    }
    // les « ._x » sont des doublures créées par macOS sur les disques exFAT
    entries = entries.filter((e) => !SKIP.test(e.name));
    const files = entries.filter((e) => e.isFile());
    const images = files.filter((f) => IMAGE_EXT.has(extOf(f.name)));
    const media = files.filter((f) => !IMAGE_EXT.has(extOf(f.name)));
    const dirs = entries.filter((e) => e.isDirectory());
    // un dossier rempli d'images est un chapitre ou un tome
    if (dir !== root && images.length >= 5 && images.length > media.length * 5 && !dirs.length) out.push(`${dir}/`);
    for (const f of media) out.push(path.join(dir, f.name));
    for (const d of dirs) stack.push(path.join(dir, d.name));
    onProgress(out.length);
  }
  return out.sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
}

const pad = (n: number) => String(n).padStart(2, "0");

export function groupFiles(paths: string[], root: Root, items: Iterable<Item>): FoundGroup[] {
  const known = new Set<string>();
  const byTitle = new Map<string, string>();
  for (const it of items) {
    for (const f of it.files) known.add(f.path);
    for (const t of [it.title, it.originalTitle]) if (t) byTitle.set(`${it.kind}|${norm(t)}`, it.id);
  }
  const groups = new Map<string, FoundGroup>();
  const put = (kind: Kind, title: string, year: string | undefined, file: FoundGroup["files"][number], split = "") => {
    const key = `${kind}|${norm(title)}${split && `|${split}`}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, kind, title, year, files: [], existingId: byTitle.get(`${kind}|${norm(title)}`) }));
    g.year ??= year;
    g.files.push(file);
  };
  const forced = root.kind === "auto" ? null : root.kind;

  for (const raw of paths) {
    const isDir = raw.endsWith("/");
    const p = isDir ? raw.slice(0, -1) : raw;
    if (known.has(p)) continue;
    const ext = isDir ? "" : extOf(p);
    const name = path.basename(p);
    const rel = path.relative(root.path, p);
    const where = norm(path.dirname(rel) + " " + path.basename(root.path));

    if (VIDEO_EXT.has(ext)) {
      if (SAMPLE.test(name)) continue;
      const v = parseVideo(p);
      const kind: Kind = forced && ["film", "serie", "anime"].includes(forced) ? forced
        : /\b(animes?|japanim)\b/.test(where) || (v.fansub && v.episode !== undefined) ? "anime"
        : v.episode !== undefined ? "serie" : "film";
      const label = v.episode !== undefined ? (v.season !== undefined ? `S${pad(v.season)}E${pad(v.episode)}` : `Épisode ${v.episode}`) : name;
      // deux films homonymes d'années différentes restent séparés
      put(kind, v.title, v.year, { path: p, label, season: v.season, episode: v.episode }, kind === "film" ? v.year ?? "" : "");
    } else if (isDir || COMIC.has(ext) || (ext === "pdf" && (forced === "manga" || /\b(mangas?|scans?|bd|comics?)\b/.test(where)))) {
      const v = parseVolume(p, isDir);
      const label = v.volume === undefined ? name : `${v.chapter ? "Chapitre" : "Tome"} ${v.volume}`;
      put(forced === "livre" ? "livre" : "manga", v.title, v.year, { path: p, label, episode: v.volume });
    } else if (ext === "pdf" || ext === "epub") {
      const t = parseTitle(name.slice(0, -(ext.length + 1)));
      put(forced === "manga" ? "manga" : "livre", t.title, t.year, { path: p, label: ext.toUpperCase() });
    } else if (AUDIO_EXT.has(ext)) {
      // les audiolivres, pas la musique
      if (forced !== "livre" && !(ext === "m4b" || (!forced && /\b(livres?|audio ?livres?|audio ?books?|books?|romans?)\b/.test(where)))) continue;
      const album = parseTitle(path.basename(path.dirname(p)));
      const own = name.slice(0, -(ext.length + 1));
      const inFolder = path.dirname(rel) !== ".";
      put("livre", inFolder && ext !== "m4b" ? album.title : parseTitle(own).title, album.year, { path: p, label: own.replace(/_+/g, " ").trim() });
    }
  }
  return [...groups.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title, "fr"));
}
