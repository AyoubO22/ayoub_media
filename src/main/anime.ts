import { execFile } from "node:child_process";
import { access, mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { spawn } from "node:child_process";

const exec = promisify(execFile);

async function aniCliPath(): Promise<string> {
  const command = process.platform === "win32" ? "where" : "which";
  const candidates = ["/opt/homebrew/bin/ani-cli", "/usr/local/bin/ani-cli", "/usr/bin/ani-cli"];
  try {
    const found = (await exec(command, ["ani-cli"])).stdout.trim().split(/\r?\n/).filter(Boolean);
    candidates.unshift(...found);
  } catch { /* L'application macOS n'hérite pas toujours du PATH du Terminal. */ }
  for (const candidate of [...new Set(candidates)]) {
    try { await access(candidate); return candidate; } catch { /* emplacement absent */ }
  }
  throw new Error("ani-cli n'est pas installé. Installe-le puis réessaie.");
}

/** Télécharge l'épisode demandé avec ani-cli pour le passer au lecteur intégré. */
export async function downloadWithAniCli(title: string, episode: number | undefined, cache: string) {
  const aniCli = await aniCliPath();
  const dir = await mkdtemp(path.join(cache, "ani-cli-"));
  const args = ["--download", "--select-nth", "1", ...(episode === undefined ? [] : ["--episode", String(episode)]), title];
  const pathEnv = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(path.delimiter);
  const child = spawn(aniCli, args, {
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...process.env,
      PATH: pathEnv,
      TERM: process.env.TERM || "xterm-256color",
      NO_COLOR: "1",
      ANI_CLI_NON_INTERACTIVE: "1",
      ANI_CLI_MODE: "sub",
      ANI_CLI_DOWNLOAD_DIR: dir,
    },
  });
  let error = "";
  child.stderr?.on("data", (d) => { error += String(d); });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) return resolve();
      if (/HTTP\s*429|status\s*429/i.test(error)) return reject(new Error("Miruro limite temporairement les demandes (HTTP 429). Attends une à deux minutes puis réessaie."));
      reject(new Error(error.replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g, "").trim() || `ani-cli s'est arrêté avec le code ${code}.`));
    });
  });
  const files = (await readdir(dir, { recursive: true })).filter((f) => /\.(mkv|mp4|m4v|webm|avi)$/i.test(f));
  if (!files.length) throw new Error("ani-cli n'a téléchargé aucune vidéo.");
  return path.join(dir, files[0]);
}

/** Résout l'épisode sans téléchargement. ani-cli imprime le lien choisi en mode debug. */
export async function streamWithAniCli(title: string, episode: number | undefined) {
  const aniCli = await aniCliPath();
  const args = ["--select-nth", "1", ...(episode === undefined ? [] : ["--episode", String(episode)]), title];
  const pathEnv = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(path.delimiter);
  const child = spawn(aniCli, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: pathEnv,
      TERM: process.env.TERM || "xterm-256color",
      NO_COLOR: "1",
      ANI_CLI_NON_INTERACTIVE: "1",
      ANI_CLI_PLAYER: "debug",
    },
  });
  let output = "", error = "";
  child.stdout?.on("data", (d) => { output += String(d); });
  child.stderr?.on("data", (d) => { error += String(d); });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) return resolve();
      if (/HTTP\s*429|status\s*429/i.test(error)) return reject(new Error("Miruro limite temporairement les demandes (HTTP 429). Attends une à deux minutes puis réessaie."));
      reject(new Error(error.replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g, "").trim() || `ani-cli s'est arrêté avec le code ${code}.`));
    });
  });
  const clean = output.replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g, "");
  const video = clean.match(/Selected link:\s*\n([^\s]+(?:\n[^\s]+)*)/i)?.[1]?.trim().split(/\s/)[0];
  const subtitle = clean.match(/Subtitles:\s*\n([^\s]+)/i)?.[1]?.trim();
  if (!video || !/^https?:\/\//i.test(video)) throw new Error("ani-cli n'a pas fourni de lien vidéo pour cet épisode.");
  // ani-cli v5 ajoute le référent et l'origine du serveur sur la ligne de lien.
  // Les navigateurs seuls ne peuvent pas lire ces URLs : la passerelle doit les renvoyer.
  const links = clean.match(/All links:\s*\n([\s\S]*?)\nSelected link:/i)?.[1] ?? "";
  const selected = links.split(/\r?\n/).find((line) => line.includes(video))?.split("|").slice(1) ?? [];
  const referer = selected[0]?.trim();
  const origin = selected[1]?.trim();
  const hls = selected[2]?.trim() === "1" || /\.m3u8(?:$|[?#])/i.test(video);
  const audio = selected[3]?.trim();
  return {
    video,
    hls,
    referer: referer && /^https?:\/\//i.test(referer) ? referer : undefined,
    origin: origin && /^https?:\/\//i.test(origin) ? origin : undefined,
    audio: audio && /^https?:\/\//i.test(audio) ? audio : undefined,
    subtitle: subtitle && /^https?:\/\//i.test(subtitle) ? subtitle : undefined,
  };
}
