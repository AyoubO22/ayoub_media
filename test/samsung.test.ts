import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { byteRange } from "../src/main/range.ts";
import { planFor, TvServer, type LinkedTv, type TvEnv } from "../src/main/samsung.ts";
import { TvFlux } from "../src/main/tvflux.ts";
import { pickTracks } from "../src/shared/langs.ts";
import type { VideoInfo } from "../src/shared/types.ts";

const info = (x: Partial<VideoInfo> = {}) => ({ duration: 60, hasVideo: true, copyVideo: true, direct: true, image: { codec: "h264", tenBit: false }, audio: [{ codec: "aac", lang: "jpn", title: "" }], subs: [], ...x }) as unknown as VideoInfo;

test("télé : morceau de fichier demandé", () => {
  assert.deepEqual(byteRange("bytes=2-5", 10), { start: 2, end: 5, part: true });
  assert.deepEqual(byteRange("bytes=8-", 10), { start: 8, end: 9, part: true });
  assert.deepEqual(byteRange("bytes=-3", 10), { start: 7, end: 9, part: true });
  assert.deepEqual(byteRange("bytes=0-99", 10), { start: 0, end: 9, part: true });
  assert.equal(byteRange("bytes=20-", 10), null);
  assert.deepEqual(byteRange(null, 10), { start: 0, end: 9, part: false });
});

test("télé : convertir le moins possible", () => {
  assert.equal(planFor("a.mkv", info(), 0, 0), 0);
  assert.equal(planFor("a.mkv", info({ audio: [{ codec: "dts", lang: "", title: "" }] as never }), 0, 0), 1);
  assert.equal(planFor("a.mkv", info({ copyVideo: false, image: { codec: "h264", tenBit: true } }), 0, 0), 2);
  assert.equal(planFor("a.mkv", info({ image: { codec: "hevc", tenBit: true } }), 0, 0), 0);
  assert.equal(planFor("a.mkv", info(), 0, 1), 1);
});

test("télé : pistes choisies d'après les réglages", () => {
  const subs = [{ id: "e2", lang: "fre", title: "Forcés", text: true }, { id: "e3", lang: "fre", title: "", text: true }] as never;
  assert.deepEqual(pickTracks(info({ subs }), "a.mkv", "", "fre"), { audio: 0, sub: "e3", lack: false });
  assert.deepEqual(pickTracks(info(), "a.mkv", "", "fre"), { audio: 0, sub: "", lack: true });
  assert.equal(pickTracks(info(), "a.VF.mkv", "", "fre").lack, false);
});

test("télé : la liste annonce tout le film", () => {
  const l = new TvFlux(["-i", "x"], "/x", { duration: 25, audio: 0, copy: true }).list();
  assert.equal(l.match(/#EXTINF/g)!.length, 3);
  assert.match(l, /#EXTINF:1\.000,\n2\.ts\n#EXT-X-ENDLIST/);
});

test("télé : rien pour un inconnu, un site web ou une télé refusée", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tv-")), file = path.join(dir, "a.mp4"), linked: LinkedTv[] = [];
  await writeFile(file, "0123456789");
  const env = {
    linked: () => linked, link: async (t: LinkedTv) => { linked.push(t); }, changed() {}, library: () => ({ look: { palette: "rouge", theme: "dark" as const }, items: [] }),
    source: async (_: string, id: string) => {
      if (id === "lent") await new Promise<void>((ok) => { free = ok; });
      if (id !== "flux~jeton~1") return { name: file, file, input: [], info: info() };
      return { name: "Film.mkv", input: [], info: info(), reply: async (_m: string, range?: string) => { asked.push(range ?? ""); return new Response("345", { status: 206, headers: { "content-range": "bytes 3-5/10", "content-length": "3", "x-secret": "non" } }); } };
    }, streams: async (id: string) => [{ id: "flux~jeton~1", quality: "1080p", langs: id, note: "" }], resume: () => 12, langs: () => ({ audio: "", sub: "fre", online: false }), state() {}, tmp: dir,
  } as unknown as TvEnv;
  let free = () => {};
  const asked: string[] = [], s = new TvServer(env);
  await s.start(0);
  const port = (s as unknown as { server: http.Server }).server.address() as { port: number };
  const go = (p: string, o: { headers?: Record<string, string>; body?: unknown } = {}) => new Promise<{ code: number; text: string; h: http.IncomingHttpHeaders }>((ok, no) => {
    const q = http.request({ port: port.port, host: "127.0.0.1", path: p, method: o.body ? "POST" : "GET", headers: o.headers }, (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => ok({ code: r.statusCode!, text: t, h: r.headers })); });
    q.on("error", no); q.end(o.body ? JSON.stringify(o.body) : undefined);
  });
  try {
    const cle = "a1".repeat(32), me = { "x-cle": cle };
    assert.equal((await go("/millemedia")).code, 200);
    assert.equal((await go("/millemedia", { headers: { origin: "https://exemple.com" } })).code, 403, "un site web");
    assert.equal((await go("/millemedia", { headers: { host: "exemple.com" } })).code, 403, "un nom détourné vers le Mac");
    assert.equal((await go("/api/bibliotheque")).code, 401);
    assert.equal((await go("/api/bibliotheque", { headers: me })).code, 401);
    // refusée sur le Mac
    assert.match((await go("/relier", { body: { nom: "Salon", code: "1234", cle } })).text, /attente/);
    assert.deepEqual(s.call, { name: "Salon", code: "1234" });
    assert.match((await go("/relier", { body: { nom: "Autre", code: "9999", cle: "b2".repeat(32) } })).text, /attente/);
    assert.equal(s.call!.code, "1234", "une seconde demande ne remplace pas la première");
    await s.accept(false);
    assert.match((await go("/relier", { body: { nom: "Salon", code: "1234", cle } })).text, /non/);
    assert.equal((await go("/api/bibliotheque", { headers: me })).code, 401);
    // une autre, acceptée
    const k2 = "c3".repeat(32), ok = { "x-cle": k2 };
    await go("/relier", { body: { nom: "Salon", code: "4321", cle: k2 } });
    await s.accept(true);
    assert.ok(!JSON.stringify(linked).includes(k2), "seule l'empreinte est gardée");
    assert.equal((await go("/api/bibliotheque", { headers: ok })).code, 200);
    const o = JSON.parse((await go("/api/ouvrir", { headers: ok, body: { item: "x", file: "y" } })).text);
    assert.equal(o.at, 12);
    const r = await go(o.url, { headers: { range: "bytes=2-4" } });
    assert.deepEqual([r.code, r.text, r.h["content-range"]], [206, "234", "bytes 2-4/10"]);
    assert.equal((await go(o.url.replace(/^\/\w+/, "/devine"))).code, 401);
    // un flux passe par le Mac, morceau par morceau
    assert.equal(JSON.parse((await go("/api/flux", { headers: ok, body: { item: "x" } })).text)[0].langs, "x");
    const f = JSON.parse((await go("/api/ouvrir", { headers: ok, body: { item: "x", file: "flux~jeton~1" } })).text), g = await go(f.url, { headers: { range: "bytes=3-5" } });
    assert.match(f.url, /film\.mkv$/);
    assert.deepEqual([g.code, g.text, g.h["content-range"], g.h["x-secret"], asked], [206, "345", "bytes 3-5/10", undefined, ["bytes=3-5"]]);
    // la fin d'un ancien épisode ne ferme pas le nouveau, et une recherche abandonnée ne s'ouvre pas
    await go("/api/etat", { headers: ok, body: { item: "x", file: "y", end: true } });
    assert.equal((await go(f.url)).code, 206);
    const late = go("/api/ouvrir", { headers: ok, body: { item: "x", file: "lent" } });
    await new Promise((r) => setTimeout(r, 50));
    await go("/api/etat", { headers: ok, body: { item: "x", file: "lent", end: true } });
    free();
    assert.equal((await late).code, 400);
    await go("/api/ouvrir", { headers: ok, body: { item: "x", file: "y" } });
    await s.forgot();
    assert.equal((await go(o.url)).code, 401, "l'ancienne adresse ne marche plus");
  } finally { await s.stop(); await rm(dir, { recursive: true, force: true }); }
});
