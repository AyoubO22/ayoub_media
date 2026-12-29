// Calendrier des épisodes : TVmaze pour les séries, AniList pour les anime, sans clé. TheTVDB ajoute les titres français.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CatalogResult, Item, Settings } from "../shared/types.ts";
import { code, follow, hasEpisodes, out, watched, type Schedule, type Schedules } from "../shared/episodes.ts";
import { bestMatch, search, tmdbImdb } from "./catalogs.ts";
import { getJson } from "./http.ts";
import { inFrench, tvdbFrench } from "./tvdb.ts";

const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;
type Found = Omit<Schedule, "ref" | "checked">;

export function fromTvmaze(show: any): Found {
  return {
    ended: show.status === "Ended",
    eps: (show._embedded?.episodes ?? []).filter((e: any) => e.number).map((e: any) => {
      const t = Date.parse(e.airstamp || (e.airdate ? `${e.airdate}T20:00:00Z` : ""));
      return { s: e.season, n: e.number, name: e.name ?? "", t: Number.isNaN(t) ? null : t };
    }),
  };
}

/** AniList ne donne que la prochaine diffusion ; les dates passées s'en déduisent, à un épisode par semaine. */
export function fromAnilist(m: any, now = Date.now()): Found {
  const next = m.nextAiringEpisode, ended = m.status === "FINISHED" || m.status === "CANCELLED";
  const count = Math.max(m.episodes ?? 0, next?.episode ?? 0, ended ? 0 : (next?.episode ?? 1) - 1);
  const end = m.endDate?.year ? Date.UTC(m.endDate.year, (m.endDate.month ?? 12) - 1, m.endDate.day ?? 28) : 0;
  const eps = Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    let t: number | null = null;
    if (next) t = n === next.episode ? next.airingAt * 1000 : n < next.episode ? next.airingAt * 1000 - (next.episode - n) * WEEK : null;
    else if (ended) t = Math.min(now, end ? end - (count - n) * WEEK : 0);
    return { s: 1, n, name: "", t };
  });
  const seq = (m.relations?.edges ?? []).filter((e: any) => e.relationType === "SEQUEL" && ["TV", "TV_SHORT", "ONA", "MOVIE"].includes(e.node.format))
    .sort((a: any, b: any) => Number(b.node.format !== "MOVIE") - Number(a.node.format !== "MOVIE"))[0]?.node;
  return {
    ended, eps,
    sequel: seq && { id: String(seq.id), title: seq.title.english ?? seq.title.romaji, status: seq.status === "RELEASING" ? "encours" : seq.status === "NOT_YET_RELEASED" ? "annonce" : "fini", year: seq.startDate?.year ?? undefined },
  };
}

const FIELDS = "id idMal status episodes endDate{year month day} nextAiringEpisode{episode airingAt} relations{edges{relationType node{id format status title{english romaji} startDate{year}}}}";
export async function anilistSchedules(ids: number[], by: "id" | "idMal"): Promise<Map<number, Found>> {
  const query = `query($ids:[Int]){Page(perPage:25){media(${by}_in:$ids,type:ANIME){${FIELDS}}}}`;
  const d = await getJson("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query, variables: { ids } }) });
  return new Map((d.data?.Page?.media ?? []).map((m: any) => [m[by], fromAnilist(m)]));
}
export async function tvmazeSchedule(id: string, k: Partial<Settings> = {}): Promise<Found> {
  const show = await getJson(`https://api.tvmaze.com/shows/${id}?embed=episodes`), found = fromTvmaze(show), tvdb = show.externals?.thetvdb;
  if (!k.tvdbKey) return found;
  if (!tvdb) return { ...found, fr: false };
  // sans TheTVDB on garde les titres de TVmaze, et on redemandera
  try { return { ...found, eps: inFrench(found.eps, await tvdbFrench(String(tvdb), k)), fr: true }; }
  catch (e) { console.error("[tvdb]", (e as Error).message); return found; }
}

/** Numéro TVmaze d'une fiche, quelle que soit son origine. */
async function tvmazeId(item: Item, settings: Settings): Promise<string | undefined> {
  if (item.source?.catalog === "tvmaze") return item.source.id;
  if (item.source?.catalog === "tvdb") { const s = await getJson(`https://api.tvmaze.com/lookup/shows?thetvdb=${item.source.id}`).catch(() => null); if (s?.id) return String(s.id); }
  if (item.source?.catalog === "tmdb-tv" && settings.tmdbKey) {
    const imdb = await tmdbImdb("tv", item.source.id, settings.tmdbKey);
    if (imdb) { const s = await getJson(`https://api.tvmaze.com/lookup/shows?imdb=${imdb}`).catch(() => null); if (s?.id) return String(s.id); }
  }
  for (const t of new Set([item.originalTitle, item.title])) {
    const hit = t && bestMatch(await search("serie", t, { tmdbKey: "", igdbId: "", igdbSecret: "" }), t, item.year);
    if (hit) return hit.id;
  }
}
const refOf = (i: Item) => (i.source ? `${i.source.catalog}:${i.source.id}` : i.title);

export class Releases {
  all: Schedules = {};
  private told = 0;
  private busy = false;
  private again = false;
  private forced = new Set<string>();
  private misses = new Map<string, number>();
  /** Une clé vient de changer : ce qui a échoué mérite un nouvel essai. */
  forget() { this.misses.clear(); }
  private o: { file: string; items(): Iterable<Item>; /** faux si la bibliothèque n'est pas lisible */ ready?(): boolean; settings(): Settings; send(s: Schedules): void; notify(title: string, body: string, item: string): void };
  constructor(o: Releases["o"]) { this.o = o; }

  async load() {
    try { const d = JSON.parse(await readFile(this.o.file, "utf8")); this.all = d.all ?? {}; this.told = d.told ?? 0; } catch { /* première fois */ }
  }
  private async save() {
    await mkdir(path.dirname(this.o.file), { recursive: true });
    await writeFile(`${this.o.file}.tmp`, JSON.stringify({ told: this.told, all: this.all }));
    await rename(`${this.o.file}.tmp`, this.o.file);
  }
  of(item: Item): Schedule | undefined { const s = this.all[item.id]; return s?.ref === refOf(item) && s.eps.length ? s : undefined; }

  /** Rafraîchit ce qui est ancien, sans insister auprès des catalogues. */
  async check(force?: string) {
    // disque débranché : aucune fiche visible, mais rien n'est supprimé
    if (this.o.ready && !this.o.ready()) return;
    if (force) { this.misses.delete(force); this.forced.add(force); }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do { this.again = false; const now = this.forced; this.forced = new Set(); await this.pass(now); } while (this.again);
    } finally { this.busy = false; }
  }
  private async pass(force: Set<string>) {
    const items = [...this.o.items()].filter((i) => hasEpisodes(i.kind));
    const ids = new Set(items.map((i) => i.id));
    for (const id of Object.keys(this.all)) if (!ids.has(id)) delete this.all[id];
    const due = items.filter((i) => {
      if (force.has(i.id)) return true;
      if (Date.now() - (this.misses.get(i.id) ?? 0) < 12 * HOUR) return false;
      const s = this.all[i.id];
      return !s || s.ref !== refOf(i) || (i.kind === "serie" && s.fr === undefined && Boolean(this.o.settings().tvdbKey)) || Date.now() - s.checked > (s.ended ? WEEK : 12 * HOUR);
    });
    const put = (i: Item, f: Found | undefined) => {
      // entre le dernier épisode et le mot « fini », AniList ne donne plus aucune date : garder celles qu'on avait
      const old = this.all[i.id];
      if (f && old?.ref === refOf(i) && old.eps.some((e) => e.t) && !f.eps.some((e) => e.t)) f = { ...f, eps: old.eps.map((e) => (e.t && e.t > Date.now() ? { ...e, t: null } : e)) }; // une sortie annulée n'est plus annoncée
      if (f?.eps.length || f?.sequel) this.all[i.id] = { ...f, ref: refOf(i), checked: Date.now() }; else this.misses.set(i.id, Date.now());
    };
    const miss = (i: Item, e: unknown) => { this.misses.set(i.id, Date.now() - 11 * HOUR); console.error("[épisodes]", i.title, (e as Error).message); };

    const known = (c: string) => due.filter((i) => i.kind === "anime" && i.source?.catalog === c);
    for (const [catalog, by] of [["anilist", "id"], ["myanimelist", "idMal"]] as const) {
      const list = known(catalog);
      for (let k = 0; k < list.length; k += 25) {
        const some = list.slice(k, k + 25);
        try { const got = await anilistSchedules(some.map((i) => Number(i.source!.id)), by); for (const i of some) put(i, got.get(Number(i.source!.id))); } catch (e) { for (const i of some) miss(i, e); }
        this.o.send(this.all);
        await new Promise((r) => setTimeout(r, 2100));
      }
    }
    for (const i of due.filter((x) => x.kind === "serie")) {
      try { const old = this.all[i.id], id = (!force.has(i.id) && old?.ref === refOf(i) && old.tvmaze) || await tvmazeId(i, this.o.settings()); const k = this.o.settings(); put(i, id ? { ...await tvmazeSchedule(id, k), tvmaze: id } : undefined); if (k.tvdbKey && this.all[i.id]?.fr === undefined) this.misses.set(i.id, Date.now()); } catch (e) { miss(i, e); }
      this.o.send(this.all);
      await new Promise((r) => setTimeout(r, 700));
    }
    if (due.length) { this.o.send(this.all); await this.save(); }
    await this.tell();
  }

  /** Annonce ce qui est sorti depuis la dernière fois, jamais l'arriéré du premier jour. */
  async tell(now = Date.now()) {
    const since = this.told;
    if (since) {
      const news = [...this.o.items()].flatMap((i) => {
        const s = watched(i.status) && i.status !== "pause" && this.of(i);
        if (!s) return [];
        const { seen } = follow(i, s, now);
        const eps = s.eps.filter((e, k) => k >= seen && out(e, now) && e.t! > since);
        return eps.length ? [{ i, s, eps }] : [];
      });
      if (news.length === 1) { const [{ i, s, eps }] = news; this.o.notify(i.title, eps.length > 1 ? `${eps.length} nouveaux épisodes` : `${code(eps[0], s)}${eps[0].name ? ` : ${eps[0].name}` : ""} est sorti`, i.id); }
      else if (news.length) this.o.notify("Nouveaux épisodes", news.map((x) => x.i.title).slice(0, 6).join(", ") + (news.length > 6 ? "…" : ""), "");
    }
    this.told = now;
    await this.save();
  }

  /** La suite d'un anime, prête à être ajoutée. */
  async sequel(item: Item): Promise<CatalogResult> {
    const q = this.of(item)?.sequel ?? this.all[item.id]?.sequel;
    const hit = q && (await search("anime", q.title, this.o.settings())).find((r) => r.id === q.id && r.catalog === "anilist");
    if (!hit) throw new Error("Cette suite est introuvable pour le moment. Cherche-la avec « Ajouter ».");
    return hit;
  }
}
