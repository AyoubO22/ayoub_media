import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { prepareFolio } from "./folio.mjs";

await rm("out", { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node22", external: ["electron", "ffmpeg-static", "node-unrar-js", "yauzl", "pdf-lib"], logLevel: "warning" };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "out/main/main.js", format: "esm" }),
  build({ ...common, entryPoints: ["src/main/voix.ts"], outfile: "out/main/voix.cjs", format: "cjs" }),
  build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "out/main/preload.cjs", format: "cjs" }),
  vite({ root: "src/renderer", base: "/", configFile: false, plugins: [react()], logLevel: "warn", build: { outDir: "../../out/renderer", emptyOutDir: true, chunkSizeWarningLimit: 3000, target: "chrome140" } }),
]);
// tables de caractères, polices et décodeurs dont pdf.js a besoin pour certains livres
for (const d of ["cmaps", "standard_fonts", "wasm", "iccs"]) await cp(`node_modules/pdfjs-dist/${d}`, `out/renderer/pdfjs/${d}`, { recursive: true });
await prepareFolio("out/renderer/folio");
// moteur vocal pour la puce visée ; npm n'installe que celui de la machine qui construit
const name = `@fugood/node-whisper-${process.platform}-${process.env.npm_config_arch || process.arch}`;
const version = JSON.parse(await readFile("package.json", "utf8")).optionalDependencies[name];
if (!version) console.warn(`Pas de moteur vocal pour cette machine (${name}) : « Lire et écouter » sera indisponible.`);
else {
  await mkdir("out/native", { recursive: true });
  let from = `node_modules/${name}/index.node`;
  if (!existsSync(from)) {
    const dir = "out/native/tmp";
    await mkdir(dir, { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k)));
    const file = execFileSync("npm", ["pack", `${name}@${version}`, "--silent", "--pack-destination", dir], { env, encoding: "utf8" }).trim().split("\n").pop();
    execFileSync("tar", ["xzf", `${dir}/${file}`, "-C", dir]);
    from = `${dir}/package/index.node`;
  }
  await cp(from, "out/native/whisper.node");
  await rm("out/native/tmp", { recursive: true, force: true });
}
console.log("Construit dans out/");
