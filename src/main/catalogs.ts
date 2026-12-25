// Recherche dans les catalogues publics. Sans clé : AniList, Open Library, TVmaze, Wikipédia, Steam, Apple Music, Deezer, MusicBrainz.
// Avec une clé gratuite : TMDB (films, séries en français) et IGDB (tous les jeux).
import type { CatalogResult, Kind, Settings } from "../shared/types.ts";
import { norm } from "../shared/kinds.ts";
import { getJson } from "./http.ts";

type Keys = Pick<Settings, "tmdbKey" | "igdbId" | "igdbSecret">;
const strip = (s?: string | null) => (s ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();
const yearOf = (s?: string | null) => (s ?? "").match(/\d{4}/)?.[0];

// ---------- TMDB ----------
function tmdbUrl(p: string, key: string, params: Record<string, string> = {}): [string, RequestInit] {
  const v4 = key.length > 40;
  const q = new URLSearchParams({ language: "fr-FR", ...params, ...(v4 ? {} : { api_key: key }) });
  return [`https://api.themoviedb.org/3/${p}?${q}`, v4 ? { headers: { Authorization: `Bearer ${key}` } } : {}];
}
async function tmdbSearch(kind: "movie" | "tv", q: string, key: string): Promise<CatalogResult[]> {
  const data = await getJson(...tmdbUrl(`search/${kind}`, key, { query: q, include_adult: "false" }));
  return (data.results ?? []).slice(0, 20).map((m: any) => ({
    catalog: `tmdb-${kind}`, id: String(m.id), title: m.title ?? m.name, originalTitle: m.original_title ?? m.original_name,
    year: yearOf(m.release_date ?? m.first_air_date), image: m.poster_path ? `https://image.tmdb.org/t/p/w780${m.poster_path}` : undefined,
    synopsis: m.overview, url: `https://www.themoviedb.org/${kind}/${m.id}`,
  }));
}
async function tmdbDetails(r: CatalogResult, key: string): Promise<CatalogResult> {
  const kind = r.catalog === "tmdb-tv" ? "tv" : "movie";
  const d = await getJson(...tmdbUrl(`${kind}/${r.id}`, key, { append_to_response: "credits" }));
  const people = kind === "tv" ? d.created_by : d.credits?.crew?.filter((c: any) => c.job === "Director");
  return { ...r, genres: (d.genres ?? []).map((g: any) => g.name), creator: (people ?? []).map((p: any) => p.name).join(", ") || undefined, total: d.number_of_episodes };
}

export const tmdbImdb = async (id: string, key: string): Promise<string | undefined> => (await getJson(...tmdbUrl(`tv/${id}/external_ids`, key))).imdb_id || undefined;

// ---------- sans clé ----------
async function tvmaze(q: string): Promise<CatalogResult[]> {
  const data = await getJson<any[]>(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
  return data.map(({ show: s }) => ({
    catalog: "tvmaze", id: String(s.id), title: s.name, creator: s.network?.name ?? s.webChannel?.name, year: yearOf(s.premiered),
    image: s.image?.original ?? s.image?.medium, genres: s.genres, synopsis: strip(s.summary), url: s.url,
  }));
}
async function wikipedia(q: string, what: "film" | "video game"): Promise<CatalogResult[]> {
  const params = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", generator: "search", gsrsearch: `${q} ${what}`, gsrlimit: "20",
    prop: "pageimages|description|extracts|info", inprop: "url", piprop: "original", pilicense: "any", pilimit: "20", exintro: "1", explaintext: "1", exlimit: "20",
  });
  const data = await getJson(`https://en.wikipedia.org/w/api.php?${params}`);
  return (data.query?.pages ?? []).sort((a: any, b: any) => a.index - b.index)
    .filter((p: any) => (what === "film" ? /\bfilm\b/i : /\bvideo game\b/i).test(p.description ?? "") && !/\b(series|list|franchise|soundtrack|character|developer|publisher|company)\b/i.test(p.description))
    .map((p: any): CatalogResult => ({
      catalog: "wikipedia", id: String(p.pageid), title: p.title.replace(/\s*\([^)]*(film|video game)\)$/i, ""), year: yearOf(p.description),
      creator: p.description.match(/\b(?:directed )?by (.+)$/i)?.[1], image: p.original?.source, synopsis: p.extract, url: p.fullurl,
    }));
}
const ANILIST = `query($q:String,$t:MediaType){Page(perPage:20){media(search:$q,type:$t,isAdult:false){id siteUrl format episodes volumes chapters description(asHtml:false) genres
 startDate{year} title{romaji english native} coverImage{extraLarge} studios(isMain:true){nodes{name}} staff(perPage:4,sort:RELEVANCE){edges{role node{name{full}}}}}}}`;
async function anilist(q: string, type: "ANIME" | "MANGA"): Promise<CatalogResult[]> {
  const data = await getJson("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query: ANILIST, variables: { q, t: type } }),
  });
  return (data.data?.Page?.media ?? []).filter((m: any) => m.format !== "NOVEL").map((m: any): CatalogResult => ({
    catalog: "anilist", id: String(m.id), title: m.title.english ?? m.title.romaji, originalTitle: m.title.romaji, year: m.startDate?.year ? String(m.startDate.year) : undefined,
    creator: type === "ANIME" ? m.studios?.nodes?.[0]?.name : [...new Set((m.staff?.edges ?? []).filter((e: any) => /story|art/i.test(e.role)).map((e: any) => e.node.name.full))].join(", "),
    image: m.coverImage?.extraLarge, genres: m.genres, synopsis: strip(m.description), total: (type === "ANIME" ? m.episodes : m.volumes) ?? undefined, url: m.siteUrl,
  }));
}
async function jikan(q: string, type: "anime" | "manga"): Promise<CatalogResult[]> {
  const data = await getJson(`https://api.jikan.moe/v4/${type}?limit=20&sfw=true&q=${encodeURIComponent(q)}`);
  return (data.data ?? []).map((m: any) => ({
    catalog: "myanimelist", id: String(m.mal_id), title: m.title_english ?? m.title, originalTitle: m.title, year: yearOf(m.aired?.from ?? m.published?.from),
    creator: (m.studios ?? m.authors ?? []).map((x: any) => x.name).join(", "), image: m.images?.jpg?.large_image_url,
    genres: (m.genres ?? []).map((g: any) => g.name), synopsis: m.synopsis, total: m.episodes ?? m.volumes ?? undefined, url: m.url,
  }));
}
async function openLibrary(q: string): Promise<CatalogResult[]> {
  const fields = "key,title,author_name,first_publish_year,cover_i,isbn,number_of_pages_median,editions,editions.title,editions.cover_i,editions.isbn,editions.number_of_pages";
  const data = await getJson(`https://openlibrary.org/search.json?${new URLSearchParams({ q, fields, limit: "20", lang: "fr" })}`);
  return (data.docs ?? []).map((d: any): CatalogResult => {
    const ed = d.editions?.docs?.[0] ?? {};
    const isbns: string[] = ed.isbn?.length ? ed.isbn : d.isbn ?? [];
    const cover = ed.cover_i ?? d.cover_i;
    return {
      catalog: "openlibrary", id: d.key, title: ed.title ?? d.title, originalTitle: d.title, creator: (d.author_name ?? []).slice(0, 3).join(", "),
      year: d.first_publish_year ? String(d.first_publish_year) : undefined, image: cover > 0 ? `https://covers.openlibrary.org/b/id/${cover}-L.jpg` : undefined,
      isbn: isbns.find((x) => x.length === 13) ?? isbns[0], total: ed.number_of_pages ?? d.number_of_pages_median, url: `https://openlibrary.org${d.key}`,
    };
  });
}
async function openLibraryDetails(r: CatalogResult): Promise<CatalogResult> {
  const d = await getJson(`https://openlibrary.org${r.id}.json`);
  const text = typeof d.description === "string" ? d.description : d.description?.value;
  return { ...r, synopsis: strip(text), genres: (d.subjects ?? []).slice(0, 5) };
}
async function googleBooks(q: string): Promise<CatalogResult[]> {
  const data = await getJson(`https://www.googleapis.com/books/v1/volumes?maxResults=20&q=${encodeURIComponent(q)}`);
  return (data.items ?? []).map(({ id, volumeInfo: v }: any) => ({
    catalog: "googlebooks", id, title: v.title, creator: v.authors?.join(", "), year: yearOf(v.publishedDate), total: v.pageCount,
    image: v.imageLinks?.thumbnail?.replace("http:", "https:").replace("&edge=curl", ""), genres: v.categories, synopsis: strip(v.description),
    isbn: v.industryIdentifiers?.find((i: any) => i.type === "ISBN_13")?.identifier, url: v.infoLink,
  }));
}
const STEAM_CDN = "https://shared.akamai.steamstatic.com/store_item_assets/";
export const steamCover = (id: string | number) => `${STEAM_CDN}steam/apps/${id}/library_600x900.jpg`;
/** Les jeux récents ont une adresse de pochette imprévisible : Steam la donne ici. */
async function steamArt(ids: string[]): Promise<Map<string, string[]>> {
  const input = { ids: ids.map((id) => ({ appid: Number(id) })), context: { language: "french", country_code: "FR", steam_realm: 1 }, data_request: { include_assets: true } };
  const data = await getJson(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify(input))}`);
  return new Map((data.response?.store_items ?? []).map((g: any) => {
    const a = g.assets ?? {};
    // la verticale d'abord, sinon le bandeau
    return [String(g.appid ?? g.id), [a.library_capsule_2x, a.library_capsule, a.hero_capsule, a.header].filter(Boolean).map((f: string) => STEAM_CDN + String(a.asset_url_format).replace("${FILENAME}", f))];
  }));
}
async function steam(q: string): Promise<CatalogResult[]> {
  const data = await getJson(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&cc=fr&l=french`);
  const games = (data.items ?? []).filter((i: any) => i.type === "app" && !/\b(soundtrack|ost|artbook|dlc|season pass|demo)\b/i.test(i.name));
  const art = games.length ? await steamArt(games.map((i: any) => String(i.id))).catch(() => new Map<string, string[]>()) : new Map<string, string[]>();
  return games.map((i: any) => {
    const [image, ...images] = [...(art.get(String(i.id)) ?? []), steamCover(i.id), `${STEAM_CDN}steam/apps/${i.id}/header.jpg`];
    return { catalog: "steam", id: String(i.id), steamId: String(i.id), title: i.name.replace(/[™®]/g, "").trim(), image, images, url: `https://store.steampowered.com/app/${i.id}/` };
  });
}
async function steamDetails(r: CatalogResult): Promise<CatalogResult> {
  const d = (await getJson(`https://store.steampowered.com/api/appdetails?appids=${r.id}&l=french`))[r.id]?.data;
  return d ? { ...r, creator: d.developers?.join(", "), year: yearOf(d.release_date?.date), genres: (d.genres ?? []).map((g: any) => g.description), synopsis: strip(d.short_description) } : r;
}
/** Steam, puis Wikipédia pour les jeux qui n'y sont pas (Nintendo, PlayStation, anciens). */
async function games(q: string): Promise<CatalogResult[]> {
  const [a, b] = await Promise.allSettled([steam(q), wikipedia(q, "video game")]);
  if (a.status === "rejected" && b.status === "rejected") throw a.reason;
  const first = a.status === "fulfilled" ? a.value : [];
  const known = new Set(first.map((r) => norm(r.title)));
  return [...first, ...(b.status === "fulfilled" ? b.value : []).filter((r) => !known.has(norm(r.title)))];
}
let twitch = { id: "", value: "", expires: 0 };
async function igdb(q: string, k: Keys): Promise<CatalogResult[]> {
  if (twitch.id !== k.igdbId || twitch.expires < Date.now() + 60_000) {
    const p = new URLSearchParams({ client_id: k.igdbId, client_secret: k.igdbSecret, grant_type: "client_credentials" });
    const t = await getJson("https://id.twitch.tv/oauth2/token", { method: "POST", body: p });
    twitch = { id: k.igdbId, value: t.access_token, expires: Date.now() + t.expires_in * 1000 };
  }
  const games = await getJson<any[]>("https://api.igdb.com/v4/games", {
    method: "POST", headers: { "Client-ID": k.igdbId, Authorization: `Bearer ${twitch.value}`, "Content-Type": "text/plain" },
    body: `search "${q.replace(/["\\]/g, "")}"; fields name,first_release_date,cover.image_id,summary,url,genres.name,involved_companies.developer,involved_companies.company.name; where version_parent = null; limit 20;`,
  });
  return games.map((g) => ({
    catalog: "igdb", id: String(g.id), title: g.name, year: g.first_release_date ? String(new Date(g.first_release_date * 1000).getUTCFullYear()) : undefined,
    creator: (g.involved_companies ?? []).filter((c: any) => c.developer).map((c: any) => c.company?.name).join(", "),
    image: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${g.cover.image_id}.jpg` : undefined,
    genres: (g.genres ?? []).map((x: any) => x.name), synopsis: g.summary, url: g.url,
  }));
}
// ---------- musique ----------
const appleArt = (u?: string) => u?.replace(/\d+x\d+(bb)?/, "1000x1000$1");
async function apple(q: string, entity: "album" | "song", country = "FR"): Promise<CatalogResult[]> {
  const data = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, media: "music", entity, limit: "40", country })}`);
  return (data.results ?? []).map((a: any): CatalogResult => entity === "album" ? {
    catalog: "apple", id: String(a.collectionId), title: a.collectionName.replace(/ - (Single|EP)$/, ""), creator: a.artistName, year: yearOf(a.releaseDate),
    format: a.collectionName.match(/ - (Single|EP)$/)?.[1] ?? "Album", image: appleArt(a.artworkUrl100), genres: a.primaryGenreName ? [a.primaryGenreName] : [], url: a.collectionViewUrl,
  } : {
    catalog: "apple", id: String(a.trackId), title: a.trackName, creator: a.artistName, year: yearOf(a.releaseDate), format: "Titre", preview: a.previewUrl,
    image: appleArt(a.artworkUrl100), genres: a.primaryGenreName ? [a.primaryGenreName] : [], synopsis: a.collectionName ? `Titre de l'album « ${a.collectionName} ».` : "", url: a.trackViewUrl,
  });
}
async function deezer(q: string, what: "album" | "track"): Promise<CatalogResult[]> {
  const data = await getJson(`https://api.deezer.com/search/${what}?limit=40&q=${encodeURIComponent(q)}`);
  return (data.data ?? []).map((d: any): CatalogResult => ({
    catalog: "deezer", id: `${what}/${d.id}`, title: d.title, creator: d.artist?.name, url: d.link,
    format: what === "track" ? "Titre" : d.record_type === "single" ? "Single" : d.record_type === "ep" ? "EP" : "Album", image: (what === "track" ? d.album : d)?.cover_xl,
    ...(what === "track" ? { preview: d.preview || undefined, popularity: d.rank ? Math.min(1, d.rank / 1e6) : undefined, synopsis: d.album?.title ? `Titre de l'album « ${d.album.title} ».` : "" } : {}),
  }));
}
async function deezerDetails(r: CatalogResult): Promise<CatalogResult> {
  const d = await getJson(`https://api.deezer.com/${r.id}`);
  return { ...r, year: yearOf(d.release_date) ?? r.year, genres: (d.genres?.data ?? []).map((g: any) => g.name) };
}
/** Pour ce que les plateformes n'ont pas : raretés, autoproductions, vieux disques. */
async function musicbrainz(q: string): Promise<CatalogResult[]> {
  const data = await getJson(`https://musicbrainz.org/ws/2/release-group?fmt=json&limit=20&query=${encodeURIComponent(q.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, " "))}`);
  return (data["release-groups"] ?? []).filter((g: any) => g.score >= 60).map((g: any): CatalogResult => ({
    catalog: "musicbrainz", id: g.id, title: g.title, creator: (g["artist-credit"] ?? []).map((a: any) => a.name).join(", "), year: yearOf(g["first-release-date"]),
    format: g["primary-type"] ?? "Album", image: `https://coverartarchive.org/release-group/${g.id}/front-500`, url: `https://musicbrainz.org/release-group/${g.id}`,
  }));
}
/** Albums et titres de plusieurs catalogues, sans doublon, les plus proches de la demande d'abord. */
export function mergeMusic(lists: CatalogResult[][], q: string): CatalogResult[] {
  const words = norm(q).split(" ").filter(Boolean), whole = words.join(" ");
  const seen = new Map<string, { r: CatalogResult; score: number; pop: number }>();
  // à tour de rôle, pour que l'ordre de chaque catalogue compte autant
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) {
    const r = l[i];
    if (!r?.title) continue;
    const title = norm(r.title), artist = norm(r.creator ?? "");
    const key = `${r.format === "Titre"}|${title}|${artist.split(" ").slice(0, 2).join(" ")}`;
    const twin = seen.get(key);
    if (twin) { twin.pop = Math.max(twin.pop, r.popularity ?? 0); twin.r = { ...r, ...twin.r, preview: twin.r.preview ?? r.preview }; continue; }
    const hay = ` ${title} ${artist} `, plain = norm(r.title.replace(/\s*[([].*$/, ""));
    let score = words.filter((w) => hay.includes(` ${w}`)).length / words.length * 10;
    const asked = (t: string) => t.length > 0 && t.split(" ").every((w) => words.includes(w));
    // « cheb khaled aicha » : le titre et l'artiste tiennent chacun dans la demande, même si elle en dit plus
    if (asked(plain)) score += 2;
    if (asked(artist)) score += 2;
    // un titre à rallonge qui cite l'artiste est presque toujours une reprise
    score -= Math.min(4, plain.split(" ").filter((w) => !words.some((q) => w.startsWith(q))).length * 0.4);
    if (title === whole || plain === whole) score += 3;
    if (artist === whole) score += 3;
    if (whole === `${plain} ${artist}` || whole === `${artist} ${plain}`) score += 4;
    if (/\b(karaoke|tribute|made famous|cover version|in the style of|cover|covered|originally performed|8 bit|lullaby)\b/.test(hay) && !/karaoke|tribute|cover|8 bit|lullaby/.test(whole)) score -= 6;
    seen.set(key, { r, score: score - i * 0.03, pop: r.popularity ?? 0 });
  }
  return [...seen.values()].sort((a, b) => b.score + b.pop * 1.5 - a.score - a.pop * 1.5).slice(0, 80).map((x) => x.r);
}
async function music(q: string): Promise<CatalogResult[]> {
  const wave = async (...jobs: Promise<CatalogResult[]>[]) => {
    const all = await Promise.allSettled(jobs);
    return { lists: all.flatMap((x) => (x.status === "fulfilled" ? [x.value] : [])), error: all.every((x) => x.status === "rejected") ? (all[0] as PromiseRejectedResult).reason : null };
  };
  const one = await wave(apple(q, "album"), deezer(q, "album"), apple(q, "song"), deezer(q, "track"));
  let list = mergeMusic(one.lists, q);
  // rien de vraiment proche : on élargit
  const words = norm(q).split(" ");
  const good = list.filter((r) => { const hay = norm(`${r.title} ${r.creator}`); return words.every((w) => hay.includes(w)); });
  if (good.length < 4) {
    const two = await wave(apple(q, "album", "US"), musicbrainz(q));
    if (one.error && two.error) throw one.error;
    list = mergeMusic([...one.lists, ...two.lists], q);
  }
  return list;
}

/** Essaie chaque source dans l'ordre, jusqu'à en trouver une qui réponde quelque chose. */
async function firstOf(...tries: (() => Promise<CatalogResult[]>)[]): Promise<CatalogResult[]> {
  let error: unknown;
  let answered = false;
  for (const t of tries) {
    try {
      const r = await t();
      if (r.length) return r;
      answered = true;
    } catch (e) { error ??= e; }
  }
  if (!answered && error) throw error;
  return [];
}

export function search(kind: Kind, q: string, k: Keys): Promise<CatalogResult[]> {
  switch (kind) {
    case "film": return k.tmdbKey ? tmdbSearch("movie", q, k.tmdbKey) : wikipedia(q, "film");
    case "serie": return k.tmdbKey ? tmdbSearch("tv", q, k.tmdbKey) : tvmaze(q);
    case "anime": return firstOf(() => anilist(q, "ANIME"), () => jikan(q, "anime"));
    case "manga": return firstOf(() => anilist(q, "MANGA"), () => jikan(q, "manga"));
    case "livre": return firstOf(() => openLibrary(q), () => googleBooks(q));
    case "jeu": return k.igdbId && k.igdbSecret ? igdb(q, k) : games(q);
    case "musique": return music(q);
  }
}

/** Complète un résultat (réalisateur, genres…) ; en cas d'échec on garde ce qu'on a. */
export async function details(r: CatalogResult, k: Keys): Promise<CatalogResult> {
  try {
    if (r.catalog.startsWith("tmdb-") && k.tmdbKey) return await tmdbDetails(r, k.tmdbKey);
    if (r.catalog === "openlibrary") return await openLibraryDetails(r);
    if (r.catalog === "deezer") return await deezerDetails(r);
    if (r.catalog === "steam") return await steamDetails(r);
  } catch (e) { console.error("[catalogue]", (e as Error).message); }
  return r;
}

/** Le résultat qui correspond vraiment au titre cherché, ou rien : mieux vaut une fiche vide qu'une fausse. */
export function bestMatch(results: CatalogResult[], title: string, year?: string): CatalogResult | undefined {
  const want = norm(title);
  const same = results.filter((r) => [r.title, r.originalTitle].some((t) => {
    if (!t) return false;
    const n = norm(t);
    return n === want || (want.length >= 5 && n.length >= 5 && (n.startsWith(`${want} `) || want.startsWith(`${n} `)));
  })).sort((a, b) => Number(norm(b.title) === want || norm(b.originalTitle ?? "") === want) - Number(norm(a.title) === want || norm(a.originalTitle ?? "") === want));
  if (!year) return same[0];
  return same.find((r) => r.year && Math.abs(Number(r.year) - Number(year)) <= 1) ?? same.find((r) => !r.year);
}
