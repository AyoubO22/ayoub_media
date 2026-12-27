import assert from "node:assert/strict";
import { test } from "node:test";
import { master, toVtt, videoCodec, type Stream } from "../src/main/tele.ts";
import { parseVtt } from "../src/renderer/readers/vtt.ts";

test("sous-titres : aucune ligne vide dans une réplique, sinon une Samsung n'affiche plus rien", () => {
  const vtt = toVtt([{ start: 3661.5, end: 3663, text: "CONTRÉES DU NORD\n \n\nMARÉCAGES <3 & co" }, { start: -4, end: -1, text: "passé" }, { start: 1, end: 2, text: " \n" }, { start: -1, end: 2, text: "début" }]);
  assert.equal(vtt, "WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n00:00:00.000 --> 00:00:02.000\ndébut\n\n01:01:01.500 --> 01:01:03.000\nCONTRÉES DU NORD\nMARÉCAGES &lt;3 &amp; co\n\n");
  for (const b of vtt.trim().split("\n\n").slice(1)) assert.match(b, /^\d\d:\d\d:\d\d\.\d{3} --> /);
  assert.equal(parseVtt(vtt).length, 2);
});

test("format vidéo lu dans l'en-tête", () => {
  assert.equal(videoCodec(Buffer.from([0, 0, 0, 0, ...Buffer.from("avcC"), 1, 0x64, 0, 0x28])), "avc1.640028");
  assert.equal(videoCodec(Buffer.from([...Buffer.from("hvcC"), 1, 2, 0x20, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 150])), "hvc1.2.4.L150.B0");
});

test("la Samsung reçoit une annonce simple, l'Apple TV la complète", () => {
  const s: Stream = { codec: "hvc1.2.4.L150.B0", width: 3840, height: 2080, fps: 23.976, range: "PQ", bandwidth: 45e6, subs: { name: 'Fr "forcé"', lang: "fr" }, surround: { codec: "ec-3", channels: 6 } };
  const tv = master(s, "Film", true), full = master(s, "Film", false);
  assert.match(tv, /BANDWIDTH=30000000,RESOLUTION=3840x2160/);
  assert.doesNotMatch(tv, /VIDEO-RANGE|ec-3|son\.m3u8/);
  assert.match(full, /RESOLUTION=3840x2080.*mp4a\.40\.2,ec-3".*VIDEO-RANGE=PQ/);
  assert.doesNotMatch(full, /Fr "forcé"/);
});
