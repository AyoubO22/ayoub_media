import test from "node:test";
import assert from "node:assert/strict";
import { fluxLine } from "../src/shared/flux.ts";

test("un flux se lit en clair : qualité, langues, format, taille, sources", () => {
  assert.deepEqual(fluxLine({ name: "Torrentio\n4k DV | HDR10+", title: "Verre.et.Sable.2023.MULTI.VFF.2160p.UHD.BluRay.x265\n👤 214 💾 61.4 GB ⚙️ Essai\nMulti Audio / 🇬🇧 / 🇫🇷" }),
    { quality: "4K", langs: "Français, anglais", note: "Blu-ray, Dolby Vision, 61,4 Go, 214 sources" });
  assert.deepEqual(fluxLine({ name: "Torrentio\n1080p", title: "Verre et Sable 2023 1080p WEB-DL x264\n👤 1 💾 700.5 MB" }),
    { quality: "1080p", langs: "", note: "Web, 700,5 Mo, 1 source" });
});
test("la VOSTFR n'est pas prise pour une version française", () => {
  assert.equal(fluxLine({ name: "720p", title: "Hoshi.S01E02.VOSTFR.720p.WEB" }).langs, "Sous-titres français");
  assert.equal(fluxLine({ name: "720p", title: "Hoshi.S01E02.MULTI.720p" }).langs, "Plusieurs langues");
});
test("une ligne presque vide reste lisible", () => {
  assert.deepEqual(fluxLine({ url: "x" }), { quality: "Autres", langs: "", note: "" });
});
