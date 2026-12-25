// Dessine build/icon.png (1024 px) : trois pochettes en Cover Flow. À relancer seulement pour changer l'icône.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(`<style>*{margin:0}body{background:transparent}</style><svg width="1024" height="1024" viewBox="0 0 1024 1024">
<rect x="100" y="100" width="824" height="824" rx="186" fill="#191b1f"/>
<path d="M208 330 L352 372 V652 L208 694Z" fill="#5b8def"/><path d="M816 330 L672 372 V652 L816 694Z" fill="#f2c14e"/>
<rect x="368" y="292" width="288" height="440" rx="14" fill="#ff7a66"/>
<path d="M462 428 L590 512 L462 596Z" fill="#191b1f" stroke="#191b1f" stroke-width="22" stroke-linejoin="round"/></svg>`);
await p.screenshot({ path: "build/icon.png", omitBackground: true });
await b.close();
