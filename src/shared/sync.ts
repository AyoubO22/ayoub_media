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
