// Les dossiers de cache ne grossissent pas sans fin.
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";

/** Place réellement prise (les vidéos en streaming ont des trous) et date du dernier changement. */
async function weigh(p: string): Promise<{ size: number; at: number }> {
  const s = await lstat(p), out = { size: s.blocks * 512, at: s.mtimeMs };
  if (!s.isDirectory()) return out;
  for (const name of await readdir(p)) {
    const w = await weigh(path.join(p, name));
    out.size += w.size;
    out.at = Math.max(out.at, w.at);
  }
  return out;
}

/** Garde ce qui a servi en dernier, dans la limite de `max` octets, et efface le reste. `busy` : en cours de lecture, ou `null` si on ne sait pas encore quoi. */
export async function trim(dir: string, max: number, busy: () => Set<string> | null = () => new Set()) {
  const list: { name: string; size: number; at: number }[] = [];
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const w = await weigh(path.join(dir, name)).catch(() => null);
    if (w) list.push({ name, ...w });
  }
  let sum = 0;
  for (const { name, size } of list.sort((a, b) => b.at - a.at)) {
    const used = busy(); // relu à chaque fois : une lecture a pu commencer entre-temps
    if (!used) return;
    if (used.has(name) || sum + size <= max) { sum += size; continue; }
    await rm(path.join(dir, name), { recursive: true, force: true }).catch((e) => console.error("[cache]", (e as Error).message));
  }
}
