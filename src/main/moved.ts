// Un dossier déplacé, ou recopié sur un autre disque : retrouver ses fichiers sous les dossiers connus.
import { existsSync } from "node:fs";
import path from "node:path";

// « Saison 1/01.mkv » se ressemble d'une série à l'autre : pas une preuve
const VAGUE = /^((saison|season|série|series|cd|dis[ck]|tome|vol(ume)?|part(ie)?|chapitre|chapter|s)[\s._-]*\d*|\d+)$/i;

/** Ancien chemin → nouveau, pour les fichiers disparus. Un disque débranché n'est pas un fichier déplacé. */
export function findMoved(paths: string[], roots: string[], exists: (p: string) => boolean = existsSync): Map<string, string> {
  const away = new Map<string, boolean>();
  const gone = [...new Set(paths)].filter((p) => {
    const volume = /^\/Volumes\/[^/]+/.exec(p)?.[0];
    if (volume) { if (!away.has(volume)) away.set(volume, !exists(volume)); if (away.get(volume)) return false; }
    return !exists(p);
  });
  const out = new Map<string, string>(), here = gone.length ? roots.filter(exists) : [];
  for (const p of gone) {
    const parts = p.split("/"), last = p.endsWith("/") ? parts.length - 2 : parts.length - 1;
    search: for (let i = 1; i <= last; i++) for (const root of here) {
      if (parts[i - 1] !== path.basename(root) && (i === last || VAGUE.test(parts[i]))) continue;
      const to = [root, ...parts.slice(i)].join("/");
      if (to !== p && exists(to)) { out.set(p, to); break search; }
    }
  }
  return out;
}
