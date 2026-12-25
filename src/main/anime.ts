import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { spawn } from "node:child_process";
import type { Item, MediaFile } from "../shared/types.ts";
import { openZip } from "./archive.ts";

const exec = promisify(execFile);
const API = "https://api.opensubtitles.com/api/v1";
const UA = "AyoubMedia/0.1";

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

async function osRequest(url: string, key: string, init: RequestInit = {}) {
  if (!key.trim()) throw new Error("Ajoute ta clé API OpenSubtitles dans les Réglages.");
  const res = await fetch(url, { ...init, headers: { Accept: "application/json", "Content-Type": "application/json", "Api-Key": key, "User-Agent": UA, ...(init.headers ?? {}) } });
  if (res.status === 401 || res.status === 403) throw new Error("OpenSubtitles refuse la clé API. Vérifie-la dans les Réglages.");
  if (res.status === 429) throw new Error("OpenSubtitles demande de patienter un peu.");
  if (!res.ok) throw new Error(`OpenSubtitles a répondu ${res.status}.`);
  return res;
}

/** Cherche puis met en cache le meilleur sous-titre français de l'épisode. */
export async function downloadFrenchSubtitle(file: string, item: Item, media: MediaFile, key: string, cache: string) {
  const q = new URLSearchParams({ query: item.title, languages: "fr", type: "tv" });
  if (item.year) q.set("year", item.year);
  if (media.season !== undefined) q.set("season_number", String(media.season));
  if (media.episode !== undefined) q.set("episode_number", String(media.episode));
  const found = await (await osRequest(`${API}/subtitles?${q}`, key)).json() as any;
  const hit = found.data?.[0];
  const fileId = hit?.attributes?.files?.[0]?.file_id;
  if (!fileId) throw new Error("Aucun sous-titre français trouvé sur OpenSubtitles.");
  const downloaded = await (await osRequest(`${API}/download`, key, { method: "POST", body: JSON.stringify({ file_id: fileId }) })).json() as any;
  if (!downloaded.link) throw new Error("OpenSubtitles n'a pas fourni de lien de téléchargement.");
  const raw = new Uint8Array(await (await fetch(downloaded.link)).arrayBuffer());
  const keyName = createHash("sha1").update(`${file}|${fileId}`).digest("hex");
  const ext = String(downloaded.file_name ?? "").toLowerCase().endsWith(".zip") ? "zip" : path.extname(downloaded.file_name ?? ".srt").slice(1) || "srt";
  await mkdir(path.join(cache, "opensubtitles"), { recursive: true });
  const archive = path.join(cache, "opensubtitles", `${keyName}.${ext}`);
  await writeFile(archive, raw);
  let subtitle = archive;
  if (ext === "zip") {
    const zip = await openZip(archive);
    const name = zip.names.find((n) => /\.(srt|ass|ssa|vtt)$/i.test(n));
    if (!name) { zip.close(); throw new Error("L'archive OpenSubtitles ne contient pas de sous-titre lisible."); }
    subtitle = path.join(cache, "opensubtitles", `${keyName}${path.extname(name).toLowerCase()}`);
    await writeFile(subtitle, await zip.read(name));
    zip.close();
  }
  return { id: `f${subtitle}`, title: "Français · OpenSubtitles" };
}
