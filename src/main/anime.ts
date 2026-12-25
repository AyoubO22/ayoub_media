import { execFile } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { spawn } from "node:child_process";

const exec = promisify(execFile);

/** Télécharge l'épisode demandé avec ani-cli pour le passer au lecteur intégré. */
export async function downloadWithAniCli(title: string, episode: number | undefined, cache: string) {
  const command = process.platform === "win32" ? "where" : "which";
  try { await exec(command, ["ani-cli"]); } catch { throw new Error("ani-cli n'est pas installé. Installe-le puis réessaie."); }
  const dir = await mkdtemp(path.join(cache, "ani-cli-"));
  const args = ["--download", "--select-nth", "1", ...(episode === undefined ? [] : ["--episode", String(episode)]), title];
  const child = spawn("ani-cli", args, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ANI_CLI_MODE: "sub", ANI_CLI_DOWNLOAD_DIR: dir } });
  let error = "";
  child.stderr?.on("data", (d) => { error += String(d); });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(error.trim() || `ani-cli s'est arrêté avec le code ${code}.`)));
  });
  const files = (await readdir(dir, { recursive: true })).filter((f) => /\.(mkv|mp4|m4v|webm|avi)$/i.test(f));
  if (!files.length) throw new Error("ani-cli n'a téléchargé aucune vidéo.");
  return path.join(dir, files[0]);
}
