// Lire en écoutant : ce que se disent l'analyse, l'app et le lecteur d'EPUB.

/** Un passage du texte et le moment où il est dit. */
export interface Seg {
  /** numéro de la phrase dans la section, ou identifiant de l'élément pour un EPUB déjà synchronisé */
  i?: number; id?: string;
  /** partie audio */
  a: string; s: number; e: number;
}
export interface SyncData {
  audio: string[];
  /** par numéro de section de l'EPUB */
  sections: Record<number, Seg[]>;
  /** nombre de phrases par section : sert à vérifier que le texte affiché est celui qui a été analysé */
  counts?: Record<number, number>;
  complete: boolean;
}
export interface SyncState {
  /** sans : pas d'audio ; integre : synchronisation fournie par l'EPUB */
  state: "sans" | "integre" | "absent" | "pause" | "encours" | "pret";
  /** déjà utilisable, au moins pour le début du livre */
  usable: boolean;
  /** part analysée, de 0 à 1 */
  part: number;
  phase?: "modele" | "analyse";
  /** minutes restantes estimées */
  left?: number;
  /** le modèle vocal est à télécharger */
  model?: boolean;
  error?: string;
}
export interface BookText { lang: string; sections: { index: number; sentences: string[] }[] }
/** [texte, instant en millisecondes] */
export type Token = [string, number];

export const CHUNK = 300; // secondes analysées d'un bloc

const COMMON: Record<string, string> = {
  fr: "le la les des une est et dans que qui pour pas sur avec je il elle vous nous mais", en: "the and of to in is that it was he his with for you my as not but they have", nl: "de het een en van ik dat niet zijn op te met hij voor maar ze er aan was wat",
  es: "el los las una y que en no por con para se su del como pero más yo lo está", de: "der die das und ist nicht ich ein eine zu mit den sie er es auf dem war von sich", it: "il gli una e che di non per con sono la mi ma come del della è lo si nel", pt: "o os as uma e que não de em para com se um do da mas como eu ele ela",
};
/** La langue du texte lui-même : celle déclarée par l'EPUB est parfois fausse ou absente. */
export function langOf(book: BookText): string {
  const said = /^[a-z]{2}(?![a-z])/i.exec(book.lang)?.[0].toLowerCase() ?? "auto";
  const all = book.sections.flatMap((s) => s.sentences), from = Math.floor(all.length / 3);
  const words = all.slice(from, from + 600).join(" ").toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 200) return said;
  const [a, b] = Object.entries(COMMON).map(([l, w]) => { const set = new Set(w.split(" ")); return { l, n: words.filter((x) => set.has(x)).length / words.length }; }).sort((x, y) => y.n - x.n);
  return a.n > 0.12 && a.n > b.n * 1.3 ? a.l : said;
}
/** L'audio dit-il ce livre ? Moins d'un dixième du temps reconnu : autre langue ou autre texte. */
export const stranger = (d: SyncData, seconds: number) => seconds >= 900 && Object.values(d.sections).flat().reduce((n, s) => n + s.e - s.s, 0) < seconds / 10;
export const STRANGER = "Le livre et l'audio ne disent pas la même chose, donc rien ne peut être surligné. Le plus souvent, ils ne sont pas dans la même langue.";
/** Un bloc d'audio écouté dans une autre langue que celle déclarée est rangé à part. */
export const chunkName = (n: number, lang: string, said: string) => (lang === (said.slice(0, 2).toLowerCase() || "auto") ? `${n}.json` : `${n}-${lang}.json`);
