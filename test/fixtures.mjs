// Fabrique un faux disque dur : vidéos de plusieurs formats, manga, PDF, EPUB, musique.
import { execFile } from "node:child_process";
import { mkdir, writeFile, cp, rm } from "node:fs/promises";
import { deflateRawSync, crc32 } from "node:zlib";
import path from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
const run = promisify(execFile);
const ff = (...a) => run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...a]);

export function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), d = Buffer.from(data), c = deflateRawSync(d), h = Buffer.alloc(30), e = Buffer.alloc(46), sum = crc32(d);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(sum, 14); h.writeUInt32LE(c.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(8, 10); e.writeUInt32LE(sum, 16); e.writeUInt32LE(c.length, 20); e.writeUInt32LE(d.length, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(at, 42);
    parts.push(h, n, c); central.push(e, n); at += 30 + n.length + c.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

function pdf(pages) {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let i = 0; i < pages; i++) {
    const s = `BT /F1 40 Tf 80 600 Td (Page ${i + 1} du livre) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 750] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  }
  let out = "%PDF-1.4\n"; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  return `${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
}

/** Un manga en PDF, comme ceux qu'on trouve : une image par page, avec une planche double. */
function mangaPdf(jpegs, wide) {
  const out = [], off = [];
  let at = 0;
  const put = (b) => { b = Buffer.from(b, "latin1"); out.push(b); at += b.length; };
  const obj = (body) => { off.push(at); put(`${off.length} 0 obj\n`); for (const b of body) typeof b === "string" ? put(b) : (out.push(b), at += b.length); put("\nendobj\n"); };
  put("%PDF-1.4\n");
  obj(["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj([`<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`]);
  jpegs.forEach((j, i) => {
    const w = i === wide ? 1200 : 600, s = `q ${w} 0 0 900 0 0 cm /I Do Q`;
    obj([`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} 900] /Resources << /XObject << /I ${4 + i * 3} 0 R >> >> /Contents ${5 + i * 3} 0 R >>`]);
    obj([`<< /Type /XObject /Subtype /Image /Width 600 /Height 900 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>\nstream\n`, j, "\nendstream"]);
    obj([`<< /Length ${s.length} >>\nstream\n${s}\nendstream`]);
  });
  const x = at;
  put(`xref\n0 ${off.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${off.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
  return Buffer.concat(out);
}

export async function makeDisk(root) {
  const d = (...p) => path.join(root, ...p);
  await rm(root, { recursive: true, force: true });
  for (const p of ["Films", "Séries/Nuit Blanche/Saison 1", "Anime", "Mangas/Kaze", "Livres", "Musique/Rivage"]) await mkdir(d(p), { recursive: true });
  // l'image affiche le temps écoulé en luminosité ; le son change de hauteur selon la piste
  const src = (s, size = "640x360") => ["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=24:duration=${s}`];
  const tone = (s, f) => ["-f", "lavfi", "-i", `sine=frequency=${f}:duration=${s}`];
  const srt = Array.from({ length: 60 }, (_, i) => { const t = (x) => `00:0${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")},000`; return `${i + 1}\n${t(i)} --> ${t(i + 1)}\nsous-titre numéro ${i}\n`; }).join("\n");
  await writeFile(d("subs.srt"), srt);
  await writeFile(d("chap.txt"), ";FFMETADATA1\n" + ["La côte", "La lampe", "Le retour"].map((t, i) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${i * 30000}\nEND=${(i + 1) * 30000}\ntitle=${t}\n`).join(""));
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  await Promise.all([
    ff(...src(60), ...tone(60, 440), ...x264, "-c:a", "aac", "-movflags", "+faststart", d("Films/La Traversée (2019).mp4")),
    // le cas pénible classique : HEVC 10 bits, AC3, deux langues, sous-titres internes
    ff(...src(60), ...tone(60, 300), ...tone(60, 900), "-i", d("subs.srt"), "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s",
      "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none", "-pix_fmt", "yuv420p10le", "-c:a", "ac3", "-c:s", "srt",
      "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=fre", "-metadata:s:s:0", "language=fre", "-metadata:s:s:0", "title=Complets", d("Films/Orage.Lointain.2021.MULTi.1080p.x265.mkv")),
    ...[1, 2].map((n) => ff(...src(30), ...tone(30, 440), ...x264, "-g", "120", "-c:a", "ac3", d(`Séries/Nuit Blanche/Saison 1/Nuit.Blanche.S01E0${n}.720p.mkv`))),
    ff(...src(20), ...tone(20, 440), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p10le", "-c:a", "aac", d("Anime/[Groupe] Hoshi - 03 [1080p].mkv")),
    ff(...tone(90, 220), "-f", "ffmetadata", "-i", d("chap.txt"), "-map", "0:a", "-map_chapters", "1", "-c:a", "aac", "-f", "mp4", d("Livres/Le Phare (1998).m4b")),
    ff(...tone(20, 330), "-c:a", "libmp3lame", d("Musique/Rivage/01 Marée.mp3")),
    ff("-f", "lavfi", "-i", "testsrc2=size=600x900:rate=1:duration=6", "-q:v", "4", d("Mangas/Kaze/p%02d.jpg")),
  ]);
  await rm(d("subs.srt")); await rm(d("chap.txt"));
  // un .srt voisin en Windows-1252, comme on en trouve partout
  await writeFile(d("Films/La Traversée (2019).fr.srt"), Buffer.from("1\n00:00:00,000 --> 00:00:59,000\nÉté à la forêt\n", "latin1"));
  await writeFile(d("Films/._La Traversée (2019).mp4"), "doublure exFAT");
  const { readFile } = await import("node:fs/promises");
  const pages = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => readFile(d(`Mangas/Kaze/p0${n}.jpg`))));
  await writeFile(d("Mangas/Sora T01.cbz"), zip(pages.map((p, i) => [`Sora/${i + 1}.jpg`, p])));
  await writeFile(d("Mangas/Sora T02.cbr"), zip(pages.map((p, i) => [`${i + 1}.jpg`, p]))); // un zip déguisé en .cbr
  await writeFile(d("Mangas/Mizu.pdf"), mangaPdf([...pages, ...pages, ...pages], 5));
  await rm(d("Mangas/Kaze"), { recursive: true });
  await mkdir(d("Mangas/Kaze/Chapitre 1"), { recursive: true });
  await Promise.all(pages.map((p, i) => writeFile(d(`Mangas/Kaze/Chapitre 1/${i + 1}.jpg`), p)));
  await writeFile(d("Livres/Le Phare (1998).pdf"), pdf(12));
  const chap = (n) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c</title><style>@page { margin: 0 } </style></head><body><h1>Chapitre ${n}</h1><script>parent.PWNED=1;document.body.innerHTML="script exécuté"</script>${`<p>${"Le vent se lève sur la lande et personne ne dort. ".repeat(12)}</p>`.repeat(8)}</body></html>`;
  await writeFile(d("Livres/lande.epub"), zip([
    ["mimetype", "application/epub+zip"], ["META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ["OEBPS/c.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>La Lande &amp; le Vent</dc:title><dc:creator>Inès Roy</dc:creator><dc:identifier id="i">9782070612758</dc:identifier><dc:language>fr</dc:language></metadata><manifest><item id="n" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cv" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>${[1, 2, 3].map((n) => `<item id="c${n}" href="c${n}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${[1, 2, 3].map((n) => `<itemref idref="c${n}"/>`).join("")}</spine></package>`],
    ["OEBPS/nav.xhtml", `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${[1, 2, 3].map((n) => `<li><a href="c${n}.xhtml">Chapitre ${n}</a></li>`).join("")}</ol></nav></body></html>`],
    ["OEBPS/cover.jpg", pages[2]], ...[1, 2, 3].map((n) => [`OEBPS/c${n}.xhtml`, chap(n)]),
  ]));
}
if (process.argv[1]?.endsWith("fixtures.mjs")) await makeDisk(process.argv[2]);

/** Un long livre : 60 chapitres très inégaux, une grande image, une page « 100vh », des liens. */
export async function makeLongBook(out) {
  const files = [], add = (n, t) => files.push([n, t]), N = 60;
  add("mimetype", "application/epub+zip");
  add("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/livre.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const ids = Array.from({ length: N }, (_, i) => i + 1), page = (t, b) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title><link rel="stylesheet" href="../s.css"/></head><body>${b}</body></html>`;
  add("OPS/livre.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">long</dc:identifier><dc:title>Le Long Cours</dc:title><dc:language>fr</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="s" href="s.css" media-type="text/css"/><item id="im" href="im.svg" media-type="image/svg+xml"/>${ids.map((i) => `<item id="c${i}" href="t/c${i}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${ids.map((i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`);
  add("OPS/s.css", "html,body{height:100%;margin:0} .plein{height:100vh;background:#dde} p{margin:0 0 1em}");
  add("OPS/im.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1800"><rect width="900" height="1800" fill="#7a9"/></svg>');
  add("OPS/nav.xhtml", `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>n</title></head><body><nav epub:type="toc"><ol>${ids.map((i) => `<li><a href="t/c${i}.xhtml">Étape ${i}</a></li>`).join("")}</ol></nav></body></html>`);
  for (const i of ids) {
    const n = i % 9 === 0 ? 0 : i % 7 === 0 ? 90 : 3 + ((i * 5) % 14);
    add(`OPS/t/c${i}.xhtml`, page(`Étape ${i}`, `<h1>Étape ${i}</h1>${i === 5 ? '<img src="../im.svg" alt=""/>' : ""}${i === 11 ? '<div class="plein">Pleine page</div>' : ""}${i === 3 ? '<p><a href="c40.xhtml#note">Voir la note</a></p>' : ""}${Array.from({ length: n }, (_, k) => `<p>Étape ${i}, passage ${k + 1}. La mer était calme et le bateau avançait sans bruit vers la prochaine île, que personne n'avait encore décrite.</p>${i === 40 && k === 2 ? '<p id="note">La note du chapitre quarante.</p>' : ""}`).join("")}`));
  }
  await writeFile(out, zip(files));
}
