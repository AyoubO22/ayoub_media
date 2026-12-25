import test from "node:test";
import assert from "node:assert/strict";
import { setFetch } from "../src/main/http.ts";
import { trailerOf } from "../src/main/trailer.ts";
import type { Item, Settings } from "../src/shared/types.ts";

const item = (x: Partial<Item>) => ({ id: "a", kind: "film", title: "Parasite", year: "2019", genres: [], tags: [], files: [], review: "", status: "envie", addedAt: "", updatedAt: "", ...x }) as Item;
const keys = (k: Partial<Settings> = {}) => ({ tmdbKey: "", ...k }) as Settings;
const serve = (f: (u: string) => unknown) => setFetch((async (u: string) => new Response(JSON.stringify(f(String(u))))) as unknown as typeof fetch);

test("bande-annonce : la française d'abord, sinon l'officielle, sinon une recherche", async () => {
  const v = (key: string, type: string, iso_639_1: string, official = true, site = "YouTube") => ({ key, type, iso_639_1, official, site });
  serve((u) => (u.includes("/search/movie") ? { results: [{ id: 7, title: "Parasite", release_date: "2019-05-30" }] } : u.includes("/movie/7/videos") ? { results: [v("coulisses", "Featurette", "fr"), v("en", "Trailer", "en"), v("vimeo", "Trailer", "fr", true, "Vimeo"), v("fr", "Trailer", "fr", false)] } : {}));
  assert.equal(await trailerOf(item({}), keys({ tmdbKey: "k" })), "https://www.youtube.com/watch?v=fr");
  assert.equal(await trailerOf(item({ source: { catalog: "tmdb-movie", id: "9" } }), keys({ tmdbKey: "k" })), "https://www.youtube.com/results?search_query=Parasite%202019%20bande-annonce");
  serve(() => { throw new Error("rien ne doit partir sans clé"); });
  assert.match(await trailerOf(item({}), keys()), /results\?search_query=Parasite/);
  serve(() => ({ data: { Media: { trailer: { id: "abc", site: "youtube" } } } }));
  assert.equal(await trailerOf(item({ kind: "anime", source: { catalog: "anilist", id: "1" } }), keys()), "https://www.youtube.com/watch?v=abc");
});
