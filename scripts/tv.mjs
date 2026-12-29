// Fabrique l'app des télés Samsung : dist-tv/app (la page) et dist-tv/Millemedia.wgt (à signer avec le certificat de la télé).
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const out = "dist-tv/app";
await rm("dist-tv", { recursive: true, force: true });
await mkdir(out, { recursive: true });
// Chromium 56 : le navigateur des Samsung de 2018. Ce qu'il ne comprend pas est converti, ou fait échouer la fabrication.
const common = { target: "chrome56", charset: "utf8", logLevel: "warning" };
await build({ ...common, entryPoints: ["src/samsung/main.ts"], outfile: `${out}/main.js`, bundle: true, format: "iife", minify: true });
await build({ ...common, stdin: { contents: (await readFile("src/renderer/palettes.css", "utf8")) + (await readFile("src/samsung/style.css", "utf8")), loader: "css" }, outfile: `${out}/style.css` });

const { version } = JSON.parse(await readFile("package.json", "utf8"));
await cp("src/samsung/index.html", `${out}/index.html`);
await writeFile(`${out}/config.xml`, (await readFile("src/samsung/config.xml", "utf8")).replace("VERSION", version));
await cp("build/icon.png", `${out}/icon.png`);
execFileSync("zip", ["-q", "-X", "-r", "../Millemedia.wgt", "."], { cwd: out });
console.log("dist-tv/Millemedia.wgt est prêt, il reste à le signer pour ta télé.");
