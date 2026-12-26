import { execFile as execFileCb } from "node:child_process";
import { access, mkdir, realpath } from "node:fs/promises";
import { promisify } from "node:util";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ZlibBook } from "../shared/types.ts";

const execFile = promisify(execFileCb);
const ZLIB_URL = "https://github.com/heartleo/zlib#quick-start";
const paths = () => ["/opt/homebrew/bin/zlib", "/usr/local/bin/zlib", ...(process.env.PATH ?? "").split(path.delimiter).map((p) => path.join(p, "zlib"))];

async function binary() {
  for (const p of paths()) try { await access(p); return p; } catch { /* try next */ }
  throw new Error(`Installe zlib-cli et connecte-toi avec « zlib login » pour chercher des livres. Guide : ${ZLIB_URL}`);
}
async function command(args: string[]) {
  try { return await execFile(await binary(), args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }); }
  catch (e) {
    const err = e as NodeJS.ErrnoException & { code?: string | number; stderr?: string };
    if (String(err.code) === "3") throw new Error("zlib n'est pas connecté. Lance « zlib login » dans Terminal puis réessaie.");
    if (typeof err.code === "string" && ["ENOENT", "EACCES"].includes(err.code)) throw new Error(`Impossible de lancer zlib. Installe zlib-cli : ${ZLIB_URL}`);
    const detail = (err.stderr || err.message || "Erreur zlib.").trim().split("\n").slice(-3).join(" ");
    throw new Error(detail.slice(0, 500));
  }
}

/** Recherche uniquement les EPUB, dans le CLI officiel déjà connecté localement. */
export async function searchZlib(query: string, language = "french"): Promise<ZlibBook[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const args = ["search", q, "--ext", "epub", "--json", "--count", "30"];
  if (language) args.push("--language", language);
  const { stdout } = await command(args);
  let data: unknown;
  try { data = JSON.parse(stdout); } catch { throw new Error("zlib a renvoyé une réponse de recherche illisible."); }
  const books = (data as { books?: unknown })?.books;
  if (!Array.isArray(books)) throw new Error("zlib n'a pas renvoyé de liste de livres.");
  return books.flatMap((raw): ZlibBook[] => {
    if (!raw || typeof raw !== "object") return [];
    const b = raw as Record<string, unknown>;
    const id = typeof b.id === "string" ? b.id : "";
    const title = typeof b.title === "string" ? b.title : typeof b.name === "string" ? b.name : "";
    if (!/^[\w.-]+:[\w.-]+$/.test(id) || !title) return [];
    const creator = Array.isArray(b.authors) ? b.authors.filter((x): x is string => typeof x === "string").join(", ") : typeof b.author === "string" ? b.author : undefined;
    const isbn = typeof b.isbn === "string" ? b.isbn.replace(/[^\dX]/gi, "") : undefined;
    return [{ id, title, creator, year: typeof b.year === "string" || typeof b.year === "number" ? String(b.year) : undefined, language: typeof b.language === "string" ? b.language : undefined, size: typeof b.size === "number" ? b.size : undefined, isbn }];
  });
}

/** Downloads a selected EPUB into a private, uniquely named library subfolder. */
export async function downloadZlib(id: string, libraryDir: string) {
  if (!/^[\w.-]+:[\w.-]+$/.test(id)) throw new Error("Référence de livre zlib invalide.");
  const dir = path.join(libraryDir, "Z-Library", randomUUID());
  await mkdir(dir, { recursive: true });
  const { stdout } = await command(["download", id, "--dir", dir, "--json"]);
  let data: { path?: unknown };
  try { data = JSON.parse(stdout); } catch { throw new Error("zlib n'a pas confirmé le téléchargement de l'EPUB."); }
  if (typeof data.path !== "string") throw new Error("zlib n'a pas renvoyé le chemin du fichier téléchargé.");
  const file = await realpath(data.path), root = await realpath(dir);
  if (!file.startsWith(`${root}${path.sep}`) || path.extname(file).toLowerCase() !== ".epub") throw new Error("zlib a renvoyé un fichier EPUB hors du dossier de téléchargement.");
  return file;
}
