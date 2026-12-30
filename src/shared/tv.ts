// Ce que le Mac et l'app Samsung se disent. Rien que des données : la télé est trop vieille pour partager plus.
import type { Kind, Status } from "./types.ts";

/** Fixe, pour que la télé retrouve le Mac toute seule. */
export const TV_PORT = 48620;

export interface TvFile { id: string; label: string; season?: number; at?: number; total?: number; done?: boolean }
/** Le streaming se demande comme un fichier : `flux~ani~5` (ani-cli, épisode 5), `flux~jeton~…` (un flux choisi), ou CHOICE, à choisir d'abord dans la liste Torrentio. */
export const CHOICE = "flux~choix";
/** `last` : dernier épisode sorti, 0 s'il est inconnu. */
export interface TvFlux extends TvFile { last: number }
/** Une ligne de la liste Torrentio. */
export interface TvStream { id: string; quality: string; langs: string; note: string }
export interface TvItem {
  id: string; kind: Kind; title: string; by?: string; year?: string; text?: string; cover?: string; status: Status; fav?: boolean; rating?: number;
  added: string; used: string; part: number; files: TvFile[];
  /** le fichier à ouvrir quand on clique sur « Reprendre » */
  next: string;
  /** le prochain épisode en streaming, ou le film ; aussi dans `files` quand la fiche n'a aucun fichier */
  flux: TvFlux;
}
export interface TvLook { palette: string; theme: "dark" | "light" }
/** `base` : début secret des adresses d'images et de vidéos ; il change à chaque ouverture de l'app. */
export interface TvLibrary { base: string; look: TvLook; items: TvItem[] }

export interface TvAsk { item: string; file: string; /** secondes ; sans lui, on reprend où c'était */ at?: number; audio?: number; /** 0 : le fichier tel quel, 1 : son converti, 2 : image et son convertis */ effort?: number }
export interface TvOpen {
  url: string; effort: number; at: number; duration: number;
  audio: { name: string; /** lisible par la télé sans conversion */ plain: boolean }[]; audioOn: number;
  subs: { id: string; name: string }[]; subOn: string;
  /** rien dans ma langue : la télé peut demander au Mac de chercher en ligne, `auto` sans qu'on le demande */
  search?: "auto" | "ask";
}
export interface TvCue { start: number; end: number; text: string }
export interface TvState { item: string; file: string; at: number; total: number; paused: boolean; end?: boolean; error?: string }

export type TvOrder =
  | { a: "lire"; item: string; file: string; at: number; audio?: number; cues: TvCue[]; name: string }
  | { a: "titres"; cues: TvCue[]; name: string }
  | { a: "play" | "pause" | "stop" | "relire" }
  | { a: "aller"; at: number };
/** Une télé qui demande à être reliée : le même code s'affiche des deux côtés. */
export interface TvCall { name: string; code: string }
export interface TvStatus { on: boolean; address: string; live: number; call: TvCall | null; error: string; tvs: { id: string; name: string }[] }
