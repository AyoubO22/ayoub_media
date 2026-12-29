// L'app s'appelait « Ayoub Media ». Au premier lancement sous son nouveau nom, elle reprend son dossier : réglages, clés, reprises, pochettes en cache.
import { existsSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmdirSync, rmSync } from "node:fs";
import path from "node:path";

export const OLD_NAME = "Ayoub Media";
const LOCKS = /^Singleton/; // verrous de l'app en marche

/** Chromium pose un lien « machine-numéro » tant que l'app tourne. */
function running(dir: string): boolean {
  try { process.kill(Number(readlinkSync(path.join(dir, "SingletonLock")).match(/-(\d+)$/)?.[1] ?? NaN), 0); return true; } catch { return false; }
}
/** « ouverte » : l'ancienne app tourne encore, il faut la quitter d'abord. Interrompue, la reprise continue au lancement suivant. */
export function takeOver(from: string, to: string): "rien" | "reprise" | "ouverte" {
  const settings = "settings.json";
  if (!existsSync(path.join(from, settings)) || existsSync(path.join(to, settings))) return "rien";
  if (running(from)) return "ouverte";
  mkdirSync(to, { recursive: true });
  // les réglages en dernier : ce sont eux qui disent que tout est passé
  const names = readdirSync(from).filter((n) => !LOCKS.test(n) && n !== settings);
  for (const n of [...names, settings]) {
    rmSync(path.join(to, n), { recursive: true, force: true }); // posé par ce tout premier lancement, jamais utilisé
    renameSync(path.join(from, n), path.join(to, n));
  }
  try { rmdirSync(from); } catch { /* il reste un vieux verrou : sans importance */ }
  return "reprise";
}
