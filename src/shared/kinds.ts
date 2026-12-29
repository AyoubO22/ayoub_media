import type { Item, Kind, ReaderType, Status } from "./types.ts";

export interface KindInfo {
  id: Kind; plural: string; one: string; creator: string; unit: string; aspect: number;
  verbs: { envie: string; encours: string; termine: string };
}

export const KINDS: KindInfo[] = [
  { id: "film", plural: "Films", one: "film", creator: "Réalisation", unit: "", aspect: 2 / 3, verbs: { envie: "À voir", encours: "En cours", termine: "Vu" } },
  { id: "serie", plural: "Séries", one: "série", creator: "Création", unit: "épisodes", aspect: 2 / 3, verbs: { envie: "À voir", encours: "En cours", termine: "Vue" } },
  { id: "anime", plural: "Anime", one: "anime", creator: "Studio", unit: "épisodes", aspect: 2 / 3, verbs: { envie: "À voir", encours: "En cours", termine: "Vu" } },
  { id: "manga", plural: "Mangas", one: "manga", creator: "Auteur", unit: "tomes", aspect: 2 / 3, verbs: { envie: "À lire", encours: "En cours", termine: "Lu" } },
  { id: "livre", plural: "Livres", one: "livre", creator: "Auteur", unit: "pages", aspect: 2 / 3, verbs: { envie: "À lire", encours: "En cours", termine: "Lu" } },
  { id: "jeu", plural: "Jeux vidéo", one: "jeu", creator: "Studio", unit: "heures", aspect: 2 / 3, verbs: { envie: "À jouer", encours: "En cours", termine: "Fini" } },
];
export const kindInfo = (k: Kind) => KINDS.find((x) => x.id === k)!;
export const STATUSES: Status[] = ["envie", "encours", "termine", "pause", "abandonne"];
export function statusLabel(kind: Kind, s: Status): string {
  if (s === "pause") return "En pause";
  if (s === "abandonne") return "Abandonné";
  return kindInfo(kind).verbs[s];
}

export const VIDEO_EXT = new Set(["mkv", "mp4", "m4v", "avi", "mov", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg", "ogv"]);
export const AUDIO_EXT = new Set(["mp3", "m4a", "m4b", "flac", "ogg", "opus", "wav", "aac"]);
export const COMIC_EXT = new Set(["cbz", "cbr", "zip", "rar"]);
export const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"]);
export const extOf = (p: string) => (p.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();

export function readerFor(path: string): ReaderType {
  const e = extOf(path);
  if (VIDEO_EXT.has(e)) return "video";
  if (AUDIO_EXT.has(e)) return "audio";
  if (e === "pdf") return "pdf";
  if (e === "epub") return "epub";
  if (COMIC_EXT.has(e)) return "comic";
  // un dossier d'images n'a pas d'extension
  // (« Chapitre 12.5 » en est un aussi)
  return e === "" || /^\d+$/.test(e) ? "comic" : "external";
}

/** Le fichier à ouvrir quand on clique sur « Reprendre ». */
export function nextFile(item: Item) {
  const begun = item.files.filter((f) => f.position && !f.position.done)
    .sort((a, b) => b.position!.at.localeCompare(a.position!.at))[0];
  if (begun) return begun;
  const lastDone = item.files.reduce((m, f, i) => (f.position?.done ? i : m), -1);
  return item.files.slice(lastDone + 1).find((f) => !f.position?.done) ?? item.files[0];
}

const share = (f?: Item["files"][number]) => (!f?.position ? 0 : f.position.done ? 1 : f.position.total ? Math.min(1, f.position.value / f.position.total) : 0);
/** Avancement d'un livre : l'ebook et l'audiolivre sont deux façons de lire le même texte. */
export function bookProgress(item: Item) {
  const audio = item.files.filter((f) => readerFor(f.path) === "audio");
  const text = item.files.filter((f) => readerFor(f.path) !== "audio");
  const mean = (l: Item["files"]) => (l.length ? l.reduce((s, f) => s + share(f), 0) / l.length : 0);
  // plusieurs formats du même texte (pdf et epub) : le plus avancé compte
  return { read: Math.max(0, ...text.map(share)), listened: mean(audio) };
}
/** Part déjà vue ou lue, de 0 à 1. */
export function progressOf(item: Item): number {
  if (item.kind === "livre" && item.files.some((f) => f.position)) { const b = bookProgress(item); return Math.max(b.read, b.listened); }
  if (item.total && item.progress && item.kind !== "jeu") return Math.min(1, item.progress / item.total);
  const f = item.files.length === 1 ? item.files[0].position : undefined;
  if (f?.total) return f.done ? 1 : Math.min(1, f.value / f.total);
  return item.files.length > 1 ? item.files.filter((x) => x.position?.done).length / item.files.length : 0;
}
export const totalTime = (m?: Record<string, number>) => Object.values(m ?? {}).reduce((a, b) => a + b, 0);

export const norm = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
