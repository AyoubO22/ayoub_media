import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

await rm("out", { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node22", external: ["electron", "ffmpeg-static", "node-unrar-js", "webtorrent", "yauzl"], logLevel: "warning" };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "out/main/main.js", format: "esm" }),
  build({ ...common, entryPoints: ["src/main/voix.ts"], outfile: "out/main/voix.cjs", format: "cjs" }),
  build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "out/main/preload.cjs", format: "cjs" }),
  vite({ root: "src/renderer", base: "/", configFile: false, plugins: [react()], logLevel: "warn", build: { outDir: "../../out/renderer", emptyOutDir: true, chunkSizeWarningLimit: 3000, target: "chrome140" } }),
]);
// tables de caractères, polices et décodeurs dont pdf.js a besoin pour certains livres
for (const d of ["cmaps", "standard_fonts", "wasm", "iccs"]) await cp(`node_modules/pdfjs-dist/${d}`, `out/renderer/pdfjs/${d}`, { recursive: true });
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
// télécommande de la télé (AirPlay), pour la puce visée
if (process.platform === "darwin") {
  const app = "out/native/Tele.app/Contents", arch = (process.env.npm_config_arch || process.arch) === "x64" ? "x86_64" : "arm64";
  await mkdir(`${app}/MacOS`, { recursive: true });
  await cp("src/tele/Info.plist", `${app}/Info.plist`);
  execFileSync("/usr/bin/xcrun", ["--sdk", "macosx", "swiftc", "-O", "-target", `${arch}-apple-macos12.0`, "src/tele/main.swift", "-o", `${app}/MacOS/Tele`], { stdio: "inherit" });
}
console.log("Construit dans out/");
