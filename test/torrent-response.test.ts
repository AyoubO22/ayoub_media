import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
// @ts-expect-error WebTorrent ne publie pas les types de son File interne.
import File from "webtorrent/lib/file.js";
import { torrentResponse } from "../src/main/torrent-response.ts";

const bytes = Buffer.from("0123456789");
const req = (range?: string, method = "GET") => new Request("app://local/torrent/test", { method, headers: range ? { range } : {} });
// Vrai File WebTorrent, avec des morceaux synthétiques en mémoire : ni pairs ni réseau.
function fixture() {
  const store = {
    chunkLength: 4, length: bytes.length,
    get(index: number, opts: { offset?: number; length: number }, cb: (error: Error | null, data: Buffer) => void) {
      const start = index * 4 + (opts.offset ?? 0);
      cb(null, bytes.subarray(start, start + opts.length));
    },
  };
  const file = new File({ pieceLength: 4, client: {}, store }, { name: "test.mp4", path: "test.mp4", length: bytes.length, offset: 0 });
  file.done = true;
  return file;
}
const fail = (error: unknown) => assert.fail(String(error));

test("torrent : le flux Web natif fonctionne là où le flux streamx échoue", async () => {
  const file = fixture();
  const streamx = file.createReadStream();
  assert.throws(() => Readable.toWeb(streamx));
  streamx.destroy();
  const res = torrentResponse(file, req(), "video/mp4", fail);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-length"), "10");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
});

test("torrent : plages inclusives, suffixe et premier octet", async () => {
  for (const [range, expected, header] of [
    ["bytes=2-5", "2345", "bytes 2-5/10"],
    ["bytes=6-", "6789", "bytes 6-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=0-0", "0", "bytes 0-0/10"],
  ]) {
    const res = torrentResponse(fixture(), req(range), "video/mp4", fail);
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), header);
    assert.equal(res.headers.get("content-length"), String(expected.length));
    assert.equal(await res.text(), expected);
  }
});

test("torrent : HEAD et plage impossible ne créent pas de flux", () => {
  const file = { length: 10, stream() { return assert.fail("pas de flux"); } };
  const head = torrentResponse(file, req("bytes=3-5", "HEAD"), "video/mp4", fail);
  assert.equal(head.status, 206);
  assert.equal(head.headers.get("content-length"), "3");
  assert.equal(head.body, null);
  const invalid = torrentResponse(file, req("bytes=10-11"), "video/mp4", fail);
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */10");
  const empty = torrentResponse({ ...file, length: 0 }, req(), "video/mp4", fail);
  assert.equal(empty.headers.get("content-length"), "0");
  assert.equal(empty.body, null);
});

test("torrent : erreur du flux remontée avec sa cause", async () => {
  const error = new Error("lecture du morceau échouée");
  let recorded: unknown;
  const file = { length: 10, stream: () => new ReadableStream<Uint8Array>({ pull(c) { c.error(error); } }) };
  const res = torrentResponse(file, req(), "video/mp4", (e) => { recorded = e; });
  await assert.rejects(() => res.arrayBuffer(), /lecture du morceau échouée/);
  assert.equal(recorded, error);
});

test("torrent : arrêt prématuré détecté, annulation normale propagée", async () => {
  let recorded: unknown;
  const short = { length: 4, stream: () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(Uint8Array.of(1)); c.close(); } }) };
  await assert.rejects(() => torrentResponse(short, req(), "video/mp4", (e) => { recorded = e; }).arrayBuffer(), /interrompu/);
  assert.ok(recorded instanceof Error);

  let cancelled = false;
  const live = { length: 10, stream: () => new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(Uint8Array.of(1)); }, cancel() { cancelled = true; } }) };
  const reader = torrentResponse(live, req(), "video/mp4", fail).body!.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(cancelled, true);
});
