// Imports : Goodreads, Letterboxd, MyAnimeList, Steam et tout CSV.
// Lecture Goodreads / Letterboxd / CSV adaptée d'ownshelf (MIT, © 2026 Brock Benton), voir THIRD_PARTY.md.
import { gunzipSync } from "node:zlib";
import path from "node:path";
import type { Item, Kind, Status } from "../shared/types.ts";
import { openZip } from "./archive.ts";
import { steamCover } from "./catalogs.ts";
import { decodeText } from "./ffmpeg.ts";
import { getJson } from "./http.ts";

export type Entry = Partial<Item> & { title: string; kind: Kind; image?: string; /** vient de MyAnimeList */ my?: boolean };

export function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  // les tableurs français exportent avec des points-virgules
  const head = text.slice(0, text.search(/[\r\n]|$/));
  const sep = head.split(";").length > head.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
type Row = Record<string, string>;
function objects(text: string): Row[] {
  let rows = parseCsv(text);
  const list = /^Letterboxd list export/i.test(rows[0]?.[0] ?? "");
  if (list) rows = rows.slice(Math.max(0, rows.findIndex((r) => r[0] === "Position")));
  const head = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function isoDate(s = ""): string | undefined {
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m && +m[2] && +m[3]) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // jour/mois/année
  if (m && +m[2] <= 12) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return undefined;
}
const num = (s?: string) => { const n = Number((s ?? "").replace(",", ".")); return n > 0 ? n : undefined; };
const text = (s = "") => s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

const STATUS: [RegExp, Status][] = [
  [/^(read|lu|vue?|watched|finished|completed?|termin[ée]e?|fini|beaten|done|played|mastered|100%)$/i, "termine"],
  [/^(currently[- _]?(reading|playing|watching)|reading|playing|watching|in[- ]progress|en cours|started)$/i, "encours"],
  [/^(on[- ]?hold|paused|en pause)$/i, "pause"],
  [/^(abandoned|abandonn[ée]e?|did[- ]not[- ]finish|dnf|retired|dropped)$/i, "abandonne"],
];
const toStatus = (s = ""): Status => STATUS.find(([re]) => re.test(s.trim()))?.[1] ?? "envie";

function goodreads(rows: Row[]): Entry[] {
  return rows.map((r) => ({
    kind: "livre", title: r.Title.replace(/\s*\([^)]*#\d+(\.\d+)?\)\s*$/, ""), creator: r.Author,
    year: r["Original Publication Year"] || r["Year Published"] || undefined, isbn: (r.ISBN13 || r.ISBN || "").replace(/[="]/g, "") || undefined,
    total: num(r["Number of Pages"]), rating: num(r["My Rating"]) && Number(r["My Rating"]) * 2, status: toStatus(r["Exclusive Shelf"]),
    finishedAt: isoDate(r["Date Read"]), review: text(r["My Review"]),
  }));
}
function letterboxd(files: Map<string, Row[]>): Entry[] {
  const films = new Map<string, Entry>();
  const film = (r: Row, status: Status) => {
    const key = `${r.Name.toLowerCase()}|${r.Year}`;
    let f = films.get(key);
    if (!f) films.set(key, (f = { kind: "film", title: r.Name, year: r.Year || undefined, status }));
    if (status === "termine") f.status = status;
    return f;
  };
  for (const r of files.get("watchlist.csv") ?? []) film(r, "envie");
  for (const r of files.get("watched.csv") ?? []) film(r, "termine");
  for (const name of ["diary.csv", "reviews.csv"]) for (const r of files.get(name) ?? []) {
    const f = film(r, "termine");
    const d = isoDate(r["Watched Date"] || r.Date);
    if (d && d > (f.finishedAt ?? "")) f.finishedAt = d;
    if (num(r.Rating)) f.rating = num(r.Rating)! * 2;
    if (r.Review) f.review = text(r.Review);
    if (name === "diary.csv") f.times = (f.times ?? 0) + 1;
  }
  for (const r of files.get("ratings.csv") ?? []) film(r, "termine").rating = num(r.Rating) && num(r.Rating)! * 2;
  return [...films.values()];
}
function myAnimeList(xml: string): Entry[] {
  return [...xml.matchAll(/<(anime|manga)>([\s\S]*?)<\/\1>/g)].map(([, kind, body]) => {
    const g = (t: string) => body.match(new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`))?.[1].trim();
    const anime = kind === "anime";
    const s = g("my_status") ?? "", id = g(anime ? "series_animedb_id" : "manga_mangadb_id") ?? "";
    return {
      my: true, kind: anime ? "anime" : "manga", title: (g("series_title") ?? g("manga_title") ?? "") as string, rating: num(g("my_score")), status: toStatus(s),
      source: /^[1-9]\d*$/.test(id) ? { catalog: "myanimelist", id, url: `https://myanimelist.net/${kind}/${id}` } : undefined,
      times: num(g(anime ? "my_times_watched" : "my_times_read")), tags: (g("my_tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean),
      startedAt: isoDate(g("my_start_date")), finishedAt: isoDate(g("my_finish_date")), review: text(g("my_comments")),
      progress: num(g(anime ? "my_watched_episodes" : "my_read_volumes")), total: num(g(anime ? "series_episodes" : "manga_volumes")),
    } as Entry;
  });
}
const COLS: Record<string, string[]> = {
  title: ["title", "titre", "name", "nom", "game", "film", "movie", "book title", "game title"],
  creator: ["author", "authors", "auteur", "director", "réalisateur", "developer", "artist", "artiste", "studio", "creator"],
  year: ["year", "année", "annee", "release year", "release date", "date de sortie", "published"],
  rating: ["rating", "my rating", "note", "score", "star rating", "your rating"],
  status: ["status", "statut", "shelf", "read status", "play status", "played status"],
  started: ["started", "start date", "date started", "début", "commencé"],
  finished: ["finished", "completed", "date completed", "date finished", "date read", "last date read", "watched date", "date watched", "date rated", "fini le", "terminé", "vu le", "lu le"],
  review: ["review", "avis", "notes", "my review", "comment", "commentaire"],
  kind: ["type", "kind", "title type", "catégorie", "categorie"],
};
const KIND_WORDS: [RegExp, Kind][] = [
  [/anime/i, "anime"], [/manga/i, "manga"], [/film|movie/i, "film"], [/s[ée]rie|\btv/i, "serie"], [/livre|book/i, "livre"], [/jeu|game/i, "jeu"],
];
function generic(rows: Row[], fallback: Kind): Entry[] {
  const heads = Object.keys(rows[0] ?? {});
  const col = (k: string) => heads.find((h) => COLS[k].includes(h.toLowerCase()));
  const c = Object.fromEntries(Object.keys(COLS).map((k) => [k, col(k)]));
  if (!c.title) throw new Error("Aucune colonne « titre », « title » ou « name » dans ce fichier.");
  const max = Math.max(0, ...rows.map((r) => num(r[c.rating ?? ""]) ?? 0));
  const scale = max > 10 ? 0.1 : max > 5 ? 1 : 2; // sur 100, sur 10 ou sur 5
  return rows.filter((r) => !/album|musi/i.test(r[c.kind ?? ""] ?? "")).map((r) => {
    const rating = num(r[c.rating ?? ""]);
    const finishedAt = isoDate(r[c.finished ?? ""]);
    return {
      kind: KIND_WORDS.find(([re]) => re.test(r[c.kind ?? ""] ?? ""))?.[1] ?? fallback, title: r[c.title!], creator: r[c.creator ?? ""] || undefined,
      year: r[c.year ?? ""]?.match(/\d{4}/)?.[0], rating: rating && Math.max(1, Math.round(rating * scale)),
      status: r[c.status ?? ""] ? toStatus(r[c.status!]) : finishedAt || rating ? "termine" : "envie",
      startedAt: isoDate(r[c.started ?? ""]), finishedAt, review: text(r[c.review ?? ""]),
    };
  });
}

/** `fallback` : type des lignes d'un CSV qui ne le précise pas. */
export async function readImport(name: string, buf: Buffer, fallback: Kind): Promise<{ source: string; entries: Entry[] }> {
  const done = (source: string, entries: Entry[]) => {
    const good = entries.filter((e) => e.title);
    if (!good.length) throw new Error("Rien à importer dans ce fichier.");
    return { source, entries: good };
  };
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: 200_000_000 });
  if (buf.toString("latin1", 0, 4) === "PK\x03\x04") {
    const zip = await openZip(buf);
    const files = new Map<string, Row[]>();
    for (const n of zip.names) if (!/(^|\/)(deleted|orphaned|likes|lists)\//.test(n) && n.endsWith(".csv")) files.set(path.basename(n), objects((await zip.read(n)).toString()));
    if (!files.has("watched.csv") && !files.has("diary.csv")) throw new Error("Ce zip ne ressemble pas à un export Letterboxd.");
    return done("Letterboxd", letterboxd(files));
  }
  const s = decodeText(buf); // Excel enregistre souvent en Windows-1252
  if (/<myanimelist>/.test(s.slice(0, 5000))) return done("MyAnimeList", myAnimeList(s));
  const rows = objects(s);
  const heads = Object.keys(rows[0] ?? {});
  if (heads.includes("Exclusive Shelf")) return done("Goodreads", goodreads(rows));
  if (heads.includes("Letterboxd URI")) {
    const as = heads.includes("Review") ? "reviews.csv" : heads.includes("Watched Date") ? "diary.csv" : heads.includes("Rating") ? "ratings.csv" : /watchlist/i.test(name) ? "watchlist.csv" : "watched.csv";
    return done("Letterboxd", letterboxd(new Map([[as, rows]])));
  }
  return done("CSV", generic(rows, fallback));
}

// connexion OpenID de Steam : elle ne donne que le numéro du compte
// Steam refuse « localhost » (403). « .invalid » n'existe nulle part : l'adresse est lue au passage, jamais ouverte.
export const STEAM_BACK = "https://ayoub-media.invalid/steam";
const OPENID = "http://specs.openid.net/auth/2.0";
export const STEAM_SIGN_IN = `https://steamcommunity.com/openid/login?${new URLSearchParams({ "openid.ns": OPENID, "openid.mode": "checkid_setup", "openid.return_to": STEAM_BACK, "openid.realm": new URL("/", STEAM_BACK).href, "openid.identity": `${OPENID}/identifier_select`, "openid.claimed_id": `${OPENID}/identifier_select` })}`;
export function steamIdOf(back: string): string {
  const id = new URL(back).searchParams.get("openid.claimed_id")?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/)?.[1];
  if (!id) throw new Error("Steam n'a pas confirmé la connexion. Réessaie.");
  return id;
}

export async function steamLibrary(key: string, user: string): Promise<Entry[]> {
  if (!key || !user) throw new Error("Ajoute ta clé Steam et ton identifiant dans les Réglages.");
  let id = user.trim().match(/\d{17}/)?.[0];
  if (!id) {
    const vanity = user.trim().replace(/\/+$/, "").split("/").pop()!;
    id = (await getJson(`https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?${new URLSearchParams({ key, vanityurl: vanity })}`)).response?.steamid;
    if (!id) throw new Error(`Steam ne trouve pas « ${vanity} ». Le pseudo affiché ne suffit pas : clique sur « Se connecter avec Steam », ou colle l'adresse de ton profil.`);
  }
  const p = new URLSearchParams({ key, steamid: id, include_appinfo: "1", include_played_free_games: "1" });
  const games = (await getJson(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${p}`)).response?.games;
  if (!games?.length) throw new Error("Steam ne renvoie aucun jeu : dans Steam, ouvre Modifier le profil, Confidentialité, puis mets « Détails des jeux » sur Public.");
  return games.filter((g: any) => g.name).map((g: any): Entry => ({
    kind: "jeu", title: g.name.replace(/[™®]/g, "").trim(), steamId: String(g.appid), platform: "PC (Steam)", image: steamCover(g.appid),
    status: "envie", progress: g.playtime_forever ? Math.round(g.playtime_forever / 6) / 10 : undefined,
    source: { catalog: "steam", id: String(g.appid), url: `https://store.steampowered.com/app/${g.appid}/` },
  }));
}
