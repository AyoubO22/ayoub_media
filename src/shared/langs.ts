// Langues des pistes : les reconnaître, les nommer, et choisir celles à lancer. Sert au lecteur du Mac et à la télé.
import type { Track, VideoInfo } from "./types.ts";

const LANG: Record<string, string> = { fre: "fr", fra: "fr", fr: "fr", vf: "fr", vostfr: "fr", french: "fr", eng: "en", en: "en", english: "en", jpn: "ja", ja: "ja", jp: "ja", ara: "ar", ar: "ar", dut: "nl", nld: "nl", nl: "nl", ger: "de", deu: "de", de: "de", spa: "es", es: "es", ita: "it", it: "it" };
export const lang2 = (l: string) => LANG[l.toLowerCase()] ?? "";
export const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
export const names = new Intl.DisplayNames("fr", { type: "language" });
// les codes « bibliographiques » de certains .mkv, inconnus du système
const OLD: Record<string, string> = { chi: "zh", may: "ms", cze: "cs", gre: "el", per: "fa", rum: "ro", slo: "sk", ice: "is", alb: "sq", arm: "hy", geo: "ka", mac: "mk", bur: "my", baq: "eu", wel: "cy", tib: "bo", mao: "mi" };
const langName = (code: string) => { if (!code || code === "und") return ""; try { return names.of(lang2(code) || OLD[code.toLowerCase()] || code) ?? code; } catch { return code; } };
export const trackName = (t: Track, i: number) => {
  const n = langName(t.lang);
  return [n && n[0].toUpperCase() + n.slice(1), t.title.replace(/_/g, " ")].filter(Boolean).join(", ") || `Piste ${i + 1}`;
};
export const DUBBED = /(^|[^a-z])(vf|vff|vfq|vfi|truefrench|french)([^a-z]|$)/i;

/** Les pistes à lancer d'office, d'après les langues choisies dans les Réglages. `lack` : rien dans ma langue, on peut chercher en ligne. */
export function pickTracks(i: VideoInfo, path: string, audioLang: string, subLang: string): { audio: number; sub: string; lack: boolean } {
  const want = lang2(audioLang), wantSub = lang2(subLang);
  const audio = Math.max(0, want ? i.audio.findIndex((t) => lang2(t.lang) === want) : 0);
  let sub = "";
  // sous-titres utiles seulement si l'audio choisi est dans une autre langue
  if (wantSub && lang2(i.audio[audio]?.lang ?? "") !== wantSub) {
    const list = i.subs.filter((s) => s.text && lang2(s.lang) === wantSub);
    sub = (list.find((s) => !/forc/i.test(s.title)) ?? list[0])?.id ?? "";
  }
  const dubbed = wantSub === "fr" && DUBBED.test(path.split("/").at(-1)!) && !/vost/i.test(path);
  return { audio, sub, lack: Boolean(i.hasVideo && wantSub && !dubbed && !i.audio.some((t) => lang2(t.lang) === wantSub) && !i.subs.some((t) => t.text && lang2(t.lang) === wantSub)) };
}
