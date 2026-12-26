import test from "node:test";
import assert from "node:assert/strict";
import { setFetch } from "../src/main/http.ts";
import { episodeIn, rank, whereToWatch } from "../src/main/watch.ts";
import { brand } from "../src/shared/platforms.ts";
import type { Item, Settings } from "../src/shared/types.ts";

const item = (x: Partial<Item>) => ({ id: "a", kind: "anime", title: "Frieren", year: "2023", genres: [], tags: [], files: [], review: "", status: "encours", addedAt: "", updatedAt: "", source: { catalog: "anilist", id: "1" }, ...x }) as Item;
const keys = (k: Partial<Settings> = {}) => ({ tmdbKey: "", platforms: [], ...k }) as Settings;
const serve = (f: (u: string) => unknown) => setFetch((async (u: string) => new Response(JSON.stringify(f(String(u))))) as unknown as typeof fetch);
const media = { data: { Media: {
  externalLinks: [{ site: "Crunchyroll", url: "https://cr/serie", type: "STREAMING" }, { site: "Netflix", url: "https://nf/1", type: "STREAMING" }, { site: "Twitter", url: "https://x/1", type: "SOCIAL" }, { site: "Hulu", url: "https://h/1", type: "STREAMING", isDisabled: true }, { site: "Louche", url: "javascript:alert(1)", type: "STREAMING" }, { site: "YouTube", url: "https://yt/1", type: "STREAMING" }],
  streamingEpisodes: [{ title: "Episode 18 - Autre", url: "https://cr/18", site: "Crunchyroll" }, { title: "Episode 8 - Frieren", url: "https://cr/8", site: "Crunchyroll" }],
} } };

test("en ligne : l'épisode exact, le gratuit et mes plateformes d'abord", async () => {
  serve(() => media);
  const r = await whereToWatch(item({}), 8, keys(), "BE");
  assert.deepEqual(r.places.map((p) => [p.site, p.url, Boolean(p.free)]), [["YouTube", "https://yt/1", true], ["Crunchyroll", "https://cr/8", false], ["Netflix", "https://nf/1", false]]);
  assert.equal(r.all, "https://www.justwatch.com/be/recherche?q=Frieren");
  assert.equal((await whereToWatch(item({}), 8, keys({ platforms: ["Netflix"] }), "BE")).places[0].site, "Netflix");
  assert.equal((await whereToWatch(item({}), undefined, keys(), "BE")).places.find((p) => p.site === "Crunchyroll")!.url, "https://cr/serie");
  assert.deepEqual([episodeIn("Episode 12 - 8 jours"), episodeIn("Film")], [12, undefined]);
});
test("en ligne : les plateformes du pays avec TMDB, et une panne dite franchement", async () => {
  serve((u) => (u.includes("/watch/providers") ? { results: { BE: { link: "https://tmdb/be", flatrate: [{ provider_name: "Netflix" }, { provider_name: "Netflix Standard with Ads" }], rent: [{ provider_name: "Apple TV" }] }, FR: { link: "https://tmdb/fr", flatrate: [{ provider_name: "Canal+" }] } } } : {}));
  const film = item({ kind: "film", title: "Parasite", source: { catalog: "tmdb-movie", id: "7" } });
  assert.deepEqual((await whereToWatch(film, undefined, keys({ tmdbKey: "k" }), "BE")).places.map((p) => [p.site, Boolean(p.paid)]), [["Netflix", false], ["Apple TV", true]]);
  const none = (await whereToWatch(film, undefined, keys({ platforms: ["Netflix"] }), "BE")).places;
  assert.deepEqual(none, [{ site: "Netflix", url: "https://www.netflix.com/search?q=Parasite", via: "recherche", maybe: true }]);
  setFetch((async () => { throw new Error("hors ligne"); }) as unknown as typeof fetch);
  assert.equal((await whereToWatch(item({}), 1, keys(), "BE")).failed, true);
  assert.deepEqual(["Animation Digital Network", "Amazon Prime Video", "Disney Plus", "HBO Max"].map(brand), ["ADN", "Prime Video", "Disney+", "Max"].map(brand));
});

const wiki = (label: string, more: object = {}) => {
  const c = (v: string) => [{ rank: "normal", mainsnak: { datavalue: { value: v } } }];
  return { entities: { Q1: { labels: { en: { value: label } }, claims: { P4947: c("7"), P1874: c("81221938"), P9586: c("umc.x"), ...more } }, P1874: { claims: { P1630: c("https://www.netflix.com/title/$1") } }, P9586: { claims: { P1630: c("https://ailleurs.example/$1") } } } };
};
const providers = { results: { BE: { link: "https://tmdb/be", flatrate: [{ provider_name: "Netflix" }, { provider_name: "Apple TV" }, { provider_name: "Inconnue" }] } } };
const film = item({ kind: "film", title: "Parasite", source: { catalog: "tmdb-movie", id: "7" } });
const urls = async (w: object | null) => {
  serve((u) => { if (u.includes("/watch/providers")) return providers; if (!w) throw new Error("panne"); return u.includes("list=search") ? { query: { search: [{ title: "Q1" }] } } : w; });
  return (await whereToWatch(film, undefined, keys({ tmdbKey: "k" }), "BE")).places.map((p) => [p.site, p.url, p.via]);
};
test("en ligne : la page du film, sinon la recherche de la plateforme, jamais JustWatch", async () => {
  const apple = ["Apple TV", "https://tv.apple.com/search?term=Parasite", "recherche"], other = ["Inconnue", "https://tmdb/be", "liste"], find = ["Netflix", "https://www.netflix.com/search?q=Parasite", "recherche"];
  assert.deepEqual(await urls(wiki("Parasite")), [["Netflix", "https://www.netflix.com/title/81221938", undefined], apple, other]);
  assert.deepEqual(await urls(wiki("Un autre film")), [find, apple, other]); // mauvais titre
  assert.deepEqual(await urls(null), [find, apple, other]); // Wikidata en panne
});
test("en ligne : le lien direct d'AniList passe avant une recherche", () => {
  const r = rank([{ site: "Netflix", url: "r", via: "recherche" }, { site: "Netflix", url: "direct" }], []);
  assert.equal(r[0].url, "direct"); assert.equal(r.length, 1);
});
