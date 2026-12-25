// Un livre et son audio dont on connaît l'instant exact de chaque phrase.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import { zip } from "./fixtures.mjs";
const run = promisify(execFile);
const ff = (...a) => run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...a]);

export const CHAPTERS = [
  ["Le départ", `Madeleine ferma la porte de la boulangerie à six heures du matin. La rue était encore vide, et une pluie fine tombait sur les pavés. Elle portait une valise verte que son frère lui avait donnée l'année précédente. Personne ne savait qu'elle quittait le village ce jour-là. Au bout du chemin, un vieux camion bleu l'attendait avec le moteur allumé. Le conducteur s'appelait Antoine et il ne parlait presque jamais. Ils traversèrent la forêt pendant que le soleil montait derrière les collines. À midi, ils mangèrent du pain et du fromage au bord d'une rivière. Madeleine regardait les poissons glisser entre les pierres. Elle pensa à la lettre qu'elle avait laissée sur la table de la cuisine. Antoine alluma sa pipe et demanda enfin où elle voulait aller. Elle répondit qu'elle cherchait une maison au bord de l'océan. Il hocha la tête comme si cette réponse lui suffisait. Le camion repartit dans un nuage de poussière jaune.`],
  ["La maison du phare", `La maison se trouvait tout en haut d'une falaise couverte d'herbe sèche. Ses volets rouges claquaient sous le vent du nord. Un gardien nommé Thomas vivait là depuis plus de trente ans. Il leur ouvrit avec une lampe à la main et un chien gris à ses pieds. Le salon sentait le café, le bois mouillé et le tabac froid. Des cartes marines couvraient chaque mur du sol jusqu'au plafond. Thomas raconta l'histoire d'un navire perdu pendant une tempête de janvier. Madeleine écoutait en tenant sa tasse brûlante entre ses doigts. Le nom du capitaine était aussi celui de son grand-père. Elle n'osa rien dire et baissa les yeux vers le tapis. Cette nuit-là, la lumière du phare tourna sans arrêt dans sa chambre. Le chien vint dormir contre la porte.`],
  ["Le carnet", `Le lendemain, elle découvrit un carnet noir caché sous une planche. Les pages étaient couvertes d'une écriture minuscule et penchée. On y parlait d'une île que les pêcheurs évitaient depuis toujours. Un dessin montrait trois rochers et une grotte marquée d'une croix. Madeleine copia la carte sur une feuille avec un crayon cassé. Thomas la surprit, mais il se contenta de sourire tristement. Mon père a passé sa vie à chercher cet endroit, murmura-t-il. Ils préparèrent la barque avant le lever du jour. La mer était calme et sombre comme de l'encre. Vers dix heures, les trois rochers apparurent dans la brume. Une chaîne rouillée pendait à l'entrée de la grotte. Madeleine tendit la main et sentit le métal glacé. Au fond du passage, quelqu'un avait gravé son propre prénom.`],
];
export const split = (t) => t.match(/[^.]+\./g).map((s) => s.trim());

const container = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const xhtml = (body) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${body}</body></html>`;
function epub(title, docs, extra = [], items = "", overlay = "") {
  const n = docs.map((_, i) => i + 1);
  return zip([["mimetype", "application/epub+zip"], ["META-INF/container.xml", container],
    ["OEBPS/c.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:identifier id="i">x</dc:identifier><dc:language>fr</dc:language></metadata><manifest><item id="n" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${n.map((i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"${overlay ? ` media-overlay="${overlay}${i}"` : ""}/>`).join("")}${items}</manifest><spine>${n.map((i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`],
    ["OEBPS/nav.xhtml", xhtml(`<nav epub:type="toc"><ol>${n.map((i) => `<li><a href="c${i}.xhtml">Chapitre ${i}</a></li>`).join("")}</ol></nav>`)],
    ...docs.map((d, i) => [`OEBPS/c${i + 1}.xhtml`, xhtml(d)]), ...extra]);
}

/** Écrit l'EPUB et deux fichiers audio ; rend les phrases avec leur partie et leur début réel. */
export async function makeAudiobook(dir) {
  await mkdir(dir, { recursive: true });
  const mac = process.platform === "darwin";
  // page de titre et mentions jamais lues, italiques au milieu des phrases : comme dans un vrai livre
  const para = (t) => { const s = split(t); const out = []; for (let i = 0; i < s.length; i += 4) out.push(`<p>${s.slice(i, i + 4).join("\n      ").replace(/(\S+) (\S+)/, "$1 <i>$2</i>")}</p>`); return out.join(""); };
  await writeFile(path.join(dir, "Le Carnet.epub"), epub("Le Carnet", ["<h1>Le Carnet</h1><p>Tous droits réservés. Aucune reproduction sans accord écrit.</p>", ...CHAPTERS.map(([h, t]) => `<h1>${h}</h1>${para(t)}`)]));
  const lines = CHAPTERS.map(([h, t]) => [`${h}.`, ...split(t)]);
  let voice = [];
  if (mac) {
    const { stdout } = await run("say", ["-v", "?"]);
    const name = stdout.split("\n").filter((l) => /\sfr_FR\s/.test(l)).map((l) => l.replace(/\s+fr_FR.*/, "").trim()).sort((a, b) => /Thomas/.test(b) - /Thomas/.test(a))[0];
    if (!name) throw new Error("Aucune voix française sur ce Mac.");
    voice = ["-v", name];
  }
  const truth = [];
  const RATE = 22050;
  // la seconde partie commence par un long silence : le bloc de 5 min se termine en pleine lecture
  for (const [p, texts, lead] of [[1, lines[0], 1], [2, [...lines[1], ...lines[2]], 220]]) {
    const pcm = [Buffer.alloc(lead * RATE * 2)];
    let t = lead;
    for (const [k, text] of texts.entries()) {
      let b;
      if (mac) {
        const wav = path.join(dir, `s${p}-${k}.wav`);
        await run("say", [...voice, "--file-format=WAVE", `--data-format=LEI16@${RATE}`, "-o", wav, text]);
        b = (await run(ffmpeg, ["-v", "error", "-i", wav, "-f", "s16le", "-ac", "1", "-ar", String(RATE), "pipe:1"], { encoding: "buffer", maxBuffer: 1e8 })).stdout;
        await rm(wav);
      } else b = Buffer.alloc(Math.round(text.length * 0.065 * RATE) * 2);
      truth.push({ part: p, start: t, end: t + b.length / 2 / RATE, text });
      const gap = Buffer.alloc(Math.round(0.35 * RATE) * 2);
      pcm.push(b, gap);
      t += (b.length + gap.length) / 2 / RATE;
    }
    const raw = path.join(dir, `p${p}.raw`);
    await writeFile(raw, Buffer.concat(pcm));
    await ff("-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", raw, "-c:a", p === 1 ? "libmp3lame" : "aac", path.join(dir, p === 1 ? "Le Carnet 1.mp3" : "Le Carnet 2.m4b"));
    await rm(raw);
  }
  return truth;
}

/** Sans modèle vocal (hors Mac), dépose ce que la reconnaissance aurait entendu, avec des erreurs. */
export async function fakeHearing(dir, dataDir, truth) {
  for (const [p, name] of [[1, "Le Carnet 1.mp3"], [2, "Le Carnet 2.m4b"]]) {
    const file = path.join(dir, name), s = await stat(file);
    const out = path.join(dataDir, "cache/voix", createHash("sha1").update(`${file}|${s.size}|${s.mtimeMs}`).digest("hex"));
    await mkdir(out, { recursive: true });
    const said = truth.filter((x) => x.part === p);
    for (let n = 0; n * 300 < said.at(-1).end; n++) {
      const tokens = [];
      for (const x of said) {
        const w = x.text.split(/(?= )|(?<=['-])/);
        w.forEach((word, k) => {
          const t = x.start + ((x.end - x.start) * k) / w.length - n * 300;
          if (t >= 0 && t < 300 && (k + x.text.length) % 7) tokens.push([(k + x.text.length) % 9 ? (k ? word : ` ${word}`) : " euh", Math.round(t * 1000)]);
        });
      }
      await writeFile(path.join(out, `${n}.json`), JSON.stringify(tokens));
    }
  }
}

/** EPUB 3 avec sa propre lecture synchronisée. */
export async function makeOverlay(file) {
  const mp3 = `${file}.mp3`;
  await ff("-f", "lavfi", "-i", "sine=frequency=260:duration=24", "-c:a", "libmp3lame", mp3);
  const doc = (c) => `<h1>Quai ${c}</h1>${[1, 2, 3, 4].map((i) => `<p><span id="f${i}">Phrase ${i} du quai ${c}.</span></p>`).join("")}`;
  const smil = (c) => `<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq>${[1, 2, 3, 4].map((i) => `<par id="p${i}"><text src="c${c}.xhtml#f${i}"/><audio src="audio/quai.mp3" clipBegin="0:00:${String((c - 1) * 12 + (i - 1) * 3).padStart(2, "0")}.000" clipEnd="${(c - 1) * 12 + i * 3}s"/></par>`).join("")}</seq></body></smil>`;
  const data = epub("Petit Quai", [1, 2].map(doc), [["OEBPS/s1.smil", smil(1)], ["OEBPS/s2.smil", smil(2)], ["OEBPS/audio/quai.mp3", await readFile(mp3)]],
    `<item id="s1" href="s1.smil" media-type="application/smil+xml"/><item id="s2" href="s2.smil" media-type="application/smil+xml"/><item id="a" href="audio/quai.mp3" media-type="audio/mpeg"/>`, "s");
  await rm(mp3);
  return writeFile(file, data);
}
