export type Kind = "film" | "serie" | "anime" | "manga" | "livre" | "jeu";
export type Status = "envie" | "encours" | "termine" | "pause" | "abandonne";

export interface FilePosition {
  /** secondes, page ou pourcentage selon le lecteur */
  value: number;
  total: number;
  /** repère précis (CFI) pour les EPUB */
  loc?: string;
  done?: boolean;
  at: string;
}

export interface MediaFile {
  id: string;
  path: string;
  label: string;
  season?: number;
  episode?: number;
  position?: FilePosition;
}

export interface Item {
  id: string;
  kind: Kind;
  title: string;
  originalTitle?: string;
  creator?: string;
  year?: string;
  genres: string[];
  synopsis?: string;
  cover?: string;
  status: Status;
  /** 1 à 10, affiché en demi-étoiles sur 5 */
  rating?: number;
  favorite?: boolean;
  tags: string[];
  startedAt?: string;
  finishedAt?: string;
  /** épisodes, tomes, pages ou heures selon le type */
  progress?: number;
  total?: number;
  /** nombre de fois vu, lu ou fini */
  times?: number;
  platform?: string;
  isbn?: string;
  steamId?: string;
  /** le jeu chez PlayStation */
  psnId?: string;
  trophies?: Trophies;
  source?: { catalog: string; id: string; url?: string };
  files: MediaFile[];
  /** lecture en ligne d'un manga : la source choisie et où j'en suis */
  scan?: Scan;
  /** streaming regardé sur la télé : l'épisode et l'endroit atteint */
  flux?: { s?: number; n?: number; position: FilePosition };
  /** secondes passées par jour : { "2026-12-25": 1800 } */
  readTime?: Record<string, number>;
  listenTime?: Record<string, number>;
  addedAt: string;
  updatedAt: string;
  /** corps du fichier markdown */
  review: string;
}

export interface ScanFound { source: string; manga: number; title: string; count: number }
export interface Scan extends Omit<ScanFound, "count"> { /** chemin du chapitre */ chapter?: string; label?: string; position?: FilePosition }

export interface CatalogResult {
  catalog: string;
  id: string;
  title: string;
  originalTitle?: string;
  creator?: string;
  year?: string;
  image?: string;
  /** autres adresses de pochette, si la première ne répond pas */
  images?: string[];
  genres?: string[];
  synopsis?: string;
  total?: number;
  isbn?: string;
  url?: string;
  steamId?: string;
}

export interface ZlibBook { id: string; title: string; creator?: string; year?: string; language?: string; size?: number; isbn?: string }

export interface Root {
  path: string;
  /** type imposé, ou "auto" */
  kind: Kind | "auto";
  online?: boolean;
}

export interface Settings {
  libraryDir: string;
  roots: Root[];
  theme: "auto" | "dark" | "light";
  tmdbKey: string;
  tvdbKey: string;
  tvdbPin: string;
  igdbId: string;
  igdbSecret: string;
  steamKey: string;
  steamUser: string;
  openSubtitlesKey: string;
  audioLang: string;
  subLang: string;
  /** plateformes en ligne auxquelles j'ai accès */
  platforms: string[];
  /** pays des catalogues en ligne ; vide : celui du Mac */
  country: string;
  /** manifest Torrentio configuré ; vide : manifest public */
  torrentioManifestUrl: string;
  /** clé GitHub en lecture seule, pour les mises à jour */
  updateKey: string;
  /** l'app Samsung peut chercher ce Mac */
  tvOn: boolean;
  /** télés acceptées ; `key` est une empreinte */
  tvs: { id: string; name: string; key: string }[];
}
export interface Place { site: string; url: string; free?: boolean; paid?: boolean; /** le lien n'est pas la page du titre : la recherche de la plateforme, ou la liste de TMDB */ via?: "recherche" | "liste"; /** disponibilité inconnue */ maybe?: boolean; /** le lien mène droit à cet épisode */ episode?: number }
export interface Online { places: Place[]; all: string; country: string; failed: boolean }
export interface TorrentioStream {
  name?: string;
  title?: string;
  url?: string;
  infoHash?: string;
  fileIdx?: number;
  sources?: string[];
  behaviorHints?: { bingeGroup?: string; filename?: string };
}
export interface Trophies { earned: number; total: number; platinum?: boolean; story?: boolean }
export interface PsnState {
  connected: boolean; busy: boolean; error?: string; name?: string; level?: number; games?: number; last?: string;
  trophies?: { bronze?: number; silver?: number; gold?: number; platinum?: number };
}
export interface UpdateState {
  current: string;
  step: "attente" | "cle" | "cherche" | "ajour" | "telecharge" | "prete" | "erreur" | "impossible";
  version?: string;
  pct?: number;
  message?: string;
  /** l'app ne tourne pas depuis Applications : elle peut s'y rouvrir elle-même */
  misplaced?: boolean;
}

export interface FoundFile { path: string; label: string; season?: number; episode?: number }
export interface FoundGroup {
  key: string;
  kind: Kind;
  title: string;
  year?: string;
  files: FoundFile[];
  /** fiche déjà présente à laquelle rattacher ces fichiers */
  existingId?: string;
}

export interface Track { index: number; lang: string; title: string; codec: string; isDefault: boolean }
export interface SubTrack extends Track { id: string; text: boolean }
export interface VideoInfo {
  duration: number;
  audio: Track[];
  subs: SubTrack[];
  hasVideo: boolean;
  /** lisible tel quel par le lecteur, sans ffmpeg */
  direct: boolean;
  /** l'image peut être copiée sans réencodage */
  copyVideo: boolean;
  image?: { codec: string; tenBit: boolean };
}

export interface Chapter { start: number; title: string }
export interface AudioPart { id: string; duration: number; direct: boolean; chapters: Chapter[] }

export type ReaderType = "video" | "audio" | "pdf" | "epub" | "comic" | "external";
