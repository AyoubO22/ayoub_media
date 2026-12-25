import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";

await rm("out", { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node22", external: ["electron", "ffmpeg-static", "node-unrar-js", "yauzl"], logLevel: "warning" };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "out/main/main.js", format: "esm" }),
  build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "out/main/preload.cjs", format: "cjs" }),
  vite({ root: "src/renderer", base: "/", configFile: false, plugins: [react()], logLevel: "warn", build: { outDir: "../../out/renderer", emptyOutDir: true, chunkSizeWarningLimit: 3000, target: "chrome140" } }),
]);
// tables de caractères, polices et décodeurs dont pdf.js a besoin pour certains livres
for (const d of ["cmaps", "standard_fonts", "wasm", "iccs"]) await cp(`node_modules/pdfjs-dist/${d}`, `out/renderer/pdfjs/${d}`, { recursive: true });
console.log("Construit dans out/");
