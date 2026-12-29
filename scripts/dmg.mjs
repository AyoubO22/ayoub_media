// Dessine le fond de la fenêtre d'installation (build/background.png et @2x). À relancer seulement pour le changer.
// Les places de l'app et du dossier Applications sont dans package.json, « build.dmg.contents ».
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const L = 680, H = 440;
const affiche = (x, y, k, fill) => `<rect x="${x}" y="${y}" width="${142 * k}" height="${172 * k}" rx="${28 * k}" fill="${fill}"/>`;
// le mur d'affiches : même format et même décalage que dans l'icône
const mur = [];
for (let c = 0; c < 9; c++) for (let l = -1; l < 5; l++) mur.push(affiche(-27 + c * 83, l * 98 + (c % 2) * 49 - 20, 0.5, ["#f8c3bd", "#fbd6d1", "#f5b0a8"][(c * 2 + l + 3) % 3]));
// la flèche : les six affiches du logo
const fleche = [[0, 0, "#f5a8a0"], [0, 196, "#f5a8a0"], [0, 392, "#f5a8a0"], [166, 98, "#e65a55"], [166, 294, "#e65a55"], [332, 196, "#c81e29"]];
const mot = "M0 -100h21v100h-21ZM0 -58.75A41.25 41.25 0 0 1 82.5 -58.75H61.5A20.25 20.25 0 0 0 21 -58.75ZM61.5 -59.75h21v59.75h-21ZM61.5 -58.75A41.25 41.25 0 0 1 144 -58.75H123A20.25 20.25 0 0 0 82.5 -58.75ZM123 -59.75h21v59.75h-21Z M165 -100h21v100h-21ZM161.5 -134A14 14 0 1 1 189.5 -134A14 14 0 1 1 161.5 -134Z M207 -150h21v150h-21Z M249 -150h21v150h-21Z M387 -50H366A29 29 0 1 0 354.85 -27.15L367.78 -10.60A50 50 0 1 1 387 -50ZM299 -59.5H386.09A50 50 0 0 1 386.09 -40.5H299Z M404 -100h21v100h-21ZM404 -58.75A41.25 41.25 0 0 1 486.5 -58.75H465.5A20.25 20.25 0 0 0 425 -58.75ZM465.5 -59.75h21v59.75h-21ZM465.5 -58.75A41.25 41.25 0 0 1 548 -58.75H527A20.25 20.25 0 0 0 486.5 -58.75ZM527 -59.75h21v59.75h-21Z M665 -50H644A29 29 0 1 0 632.85 -27.15L645.78 -10.60A50 50 0 1 1 665 -50ZM577 -59.5H664.09A50 50 0 0 1 664.09 -40.5H577Z M679 -50A50 50 0 1 1 779 -50A50 50 0 1 1 679 -50ZM700 -50A29 29 0 1 0 758 -50A29 29 0 1 0 700 -50ZM758 -150h21v150h-21Z M800 -100h21v100h-21ZM796.5 -134A14 14 0 1 1 824.5 -134A14 14 0 1 1 796.5 -134Z M838 -50A50 50 0 1 1 938 -50A50 50 0 1 1 838 -50ZM859 -50A29 29 0 1 0 917 -50A29 29 0 1 0 859 -50ZM917 -100h21v100h-21Z";
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" viewBox="0 0 ${L} ${H}">
<defs><linearGradient id="f" x2="0" y2="1"><stop stop-color="#fffaf8"/><stop offset="1" stop-color="#fdebe8"/></linearGradient>
<radialGradient id="v" gradientUnits="userSpaceOnUse" cx="340" cy="195" r="400" gradientTransform="matrix(1 0 0 .8 0 39)"><stop offset=".62" stop-color="#000"/><stop offset="1" stop-color="#fff"/></radialGradient>
<mask id="m"><rect width="${L}" height="${H}" fill="url(#v)"/></mask></defs>
<rect width="${L}" height="${H}" fill="url(#f)"/><g mask="url(#m)">${mur.join("")}</g>
<path transform="translate(236.2 74) scale(.2213)" fill="#141414" d="${mot}"/>
<text x="340" y="106" text-anchor="middle" font-family="system-ui" font-size="15" font-weight="500" fill="#6b4a47">Glisse l’app dans Applications</text>
<g transform="translate(307 191) scale(.139)">${fleche.map(([x, y, c]) => affiche(x, y, 1, c)).join("")}</g></svg>`;
const b = await chromium.launch({ channel: process.env.CANAL });
for (const n of [1, 2]) {
  const p = await b.newPage({ viewport: { width: L, height: H }, deviceScaleFactor: n });
  await p.setContent(`<style>*{margin:0}svg{display:block}</style>${svg}`);
  await p.screenshot({ path: `build/background${n === 2 ? "@2x" : ""}.png` });
}
await b.close();
