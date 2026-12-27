import { execFile, spawn, type ChildProcess } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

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

type Stream = Awaited<ReturnType<typeof resolve>>;
const pending = new Map<string, Promise<Stream>>();
const running = new Set<ChildProcess>();

/** Arrête ani-cli et tout ce qu'il a lancé (menu, curl…) : chaque lancement a son propre groupe. */
function stop(child: ChildProcess) {
  try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
}
export function stopAniCli() { for (const child of running) stop(child); }

/** Résout l'épisode sans téléchargement. Une demande identique déjà en cours est partagée, pas relancée. */
export function streamWithAniCli(title: string, episode: number, timeout = 60_000): Promise<Stream> {
  const key = JSON.stringify([title, episode]);
  const current = pending.get(key);
  if (current) return current;
  const job = resolve(title, episode, timeout).finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

/** ani-cli imprime le lien choisi en mode debug. Sans épisode, il ouvrirait un menu invisible et attendrait sans fin. */
async function resolve(title: string, episode: number, timeout: number) {
  const aniCli = await aniCliPath();
  const args = ["--select-nth", "1", "--episode", String(episode), title];
  const pathEnv = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(path.delimiter);
  const child = spawn(aniCli, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: pathEnv,
      TERM: process.env.TERM || "xterm-256color",
      NO_COLOR: "1",
      ANI_CLI_PLAYER: "debug",
    },
  });
  running.add(child);
  let output = "", error = "", late = false;
  child.stdout?.on("data", (d) => { output += String(d); });
  child.stderr?.on("data", (d) => { error += String(d); });
  const timer = setTimeout(() => { late = true; stop(child); }, timeout);
  await new Promise<void>((done, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (late) return reject(new Error("ani-cli ne répond pas. Réessaie dans un instant."));
      if (code === 0) return done();
      if (/HTTP\s*429|status\s*429/i.test(error)) return reject(new Error("Miruro limite temporairement les demandes (HTTP 429). Attends une à deux minutes puis réessaie."));
      reject(new Error(error.replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g, "").trim() || `ani-cli s'est arrêté avec le code ${code}.`));
    });
  }).finally(() => { clearTimeout(timer); running.delete(child); });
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
