// Dessine build/icon.png (1024 px) : six affiches, une par rubrique, forment le bouton lecture. À relancer seulement pour changer l'icône.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch({ channel: process.env.CANAL });
const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(`<style>*{margin:0}body{background:transparent}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs><linearGradient id="r" x2="0" y2="1"><stop stop-color="#e0323b"/><stop offset="1" stop-color="#b60e19"/></linearGradient></defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#r)"/>
<g transform="translate(293 230)"><rect x="0" y="0" width="142" height="172" rx="28" fill="#f8b9b4"/>
<rect x="0" y="196" width="142" height="172" rx="28" fill="#f8b9b4"/>
<rect x="0" y="392" width="142" height="172" rx="28" fill="#f8b9b4"/>
<rect x="166" y="98" width="142" height="172" rx="28" fill="#fcdcd8"/>
<rect x="166" y="294" width="142" height="172" rx="28" fill="#fcdcd8"/>
<rect x="332" y="196" width="142" height="172" rx="28" fill="#ffffff"/></g></svg>`);
await p.screenshot({ path: "build/icon.png", omitBackground: true });
await b.close();
