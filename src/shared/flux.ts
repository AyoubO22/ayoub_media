// Ce qu'une ligne de flux dit, en clair : qualité, langues, format, taille. Seulement pour l'affichage.
import type { TorrentioStream } from "./types.ts";

/** `langs` est vide quand la source n'en dit rien. */
export interface FluxLine { quality: string; langs: string; note: string }
const FLAGS: Record<string, string> = { FR: "français", GB: "anglais", US: "anglais", ES: "espagnol", MX: "espagnol", IT: "italien", DE: "allemand", JP: "japonais", PT: "portugais", BR: "portugais", RU: "russe", UA: "ukrainien", PL: "polonais", NL: "néerlandais", CN: "chinois", TW: "chinois", KR: "coréen", IN: "hindi", TR: "turc", SA: "arabe", GR: "grec", SE: "suédois", NO: "norvégien", DK: "danois", FI: "finnois", CZ: "tchèque", HU: "hongrois", RO: "roumain", TH: "thaï", VN: "vietnamien" };
const QUALITY: [RegExp, string][] = [[/2160p|\b4k\b/i, "4K"], [/1440p/i, "1440p"], [/1080p/i, "1080p"], [/720p/i, "720p"], [/576p|480p|360p|dvd/i, "Basse qualité"]];
const FORMAT: [RegExp, string][] = [[/blu-?ray|bdrip|brrip|remux/i, "Blu-ray"], [/web-?(dl|rip)?\b/i, "Web"], [/\b(cam|hdcam|telesync|ts)\b/i, "Filmé en salle"], [/hdtv/i, "Télévision"]];
const RANGE: [RegExp, string][] = [[/\bdv\b|dolby.?vision/i, "Dolby Vision"], [/hdr/i, "HDR"]];
const first = (list: [RegExp, string][], text: string) => list.find(([re]) => re.test(text))?.[1];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function fluxLine(s: TorrentioStream): FluxLine {
  const text = `${s.name ?? ""} ${s.title ?? ""} ${s.behaviorHints?.filename ?? ""}`.replace(/[._]/g, " ");
  const langs = new Set<string>();
  if (/\b(vff?|vfq|vfi|truefrench|french)\b/i.test(text)) langs.add("français");
  for (const [flag] of text.matchAll(/[\u{1F1E6}-\u{1F1FF}]{2}/gu)) {
    const code = [...flag].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1a5)).join("");
    if (FLAGS[code]) langs.add(FLAGS[code]);
  }
  const subbed = /vost ?fr|subfrench/i.test(text);
  if (subbed) langs.delete("français");
  const people = Number(/👤\s*(\d+)/u.exec(s.title ?? "")?.[1] ?? NaN);
  const size = /([\d]+(?:[.,]\d+)?) ?([MGT])i?B\b/i.exec(`${s.title ?? ""}`);
  return {
    quality: first(QUALITY, `${s.name ?? ""}`) ?? first(QUALITY, text) ?? "Autres",
    langs: cap([...langs, subbed && "sous-titres français"].filter(Boolean).join(", ")) || (/\bmulti\b/i.test(text) ? "Plusieurs langues" : ""),
    note: [first(FORMAT, text), first(RANGE, text), size && `${Number(size[1].replace(",", ".")).toLocaleString("fr", { maximumFractionDigits: 1 })} ${{ M: "Mo", G: "Go", T: "To" }[size[2].toUpperCase()]}`, Number.isFinite(people) && `${people.toLocaleString("fr")} ${people > 1 ? "sources" : "source"}`].filter(Boolean).join(", "),
  };
}
