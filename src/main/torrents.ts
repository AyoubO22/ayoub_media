import type WebTorrent from "webtorrent";
import type { Torrent, TorrentFile } from "webtorrent";

const VIDEO = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts)$/i;

export interface TorrentAsk { infoHash: string; sources?: string[]; fileIdx?: number }
export interface TorrentSession {
  torrent: Torrent;
  file: TorrentFile;
}

/** Moteur torrent local : il ne garde que le torrent actif pour éviter de saturer le Mac. */
export class TorrentEngine {
  private readonly client: WebTorrent;
  private readonly torrents = new Map<string, Torrent>();
  /** Morceaux déjà vérifiés : rouvrir un film de 6 Go ne le relit pas en entier. */
  private readonly have = new Map<string, Uint8Array>();
  /** jeton de lecture → ouverture en cours ou faite */
  private readonly jobs = new Map<string, { hash: string; session: Promise<TorrentSession> }>();
  private readonly wait: number;

  constructor(Client: typeof WebTorrent, options: Record<string, unknown> = { lsd: true, natUpnp: true, natPmp: true }, wait = 45_000) {
    this.wait = wait;
    this.client = new Client(options);
    // sans écouteur, une erreur du client ferait tomber toute l'app
    this.client.on("error", (e: Error) => console.error("[torrent]", e.message));
  }

  /** Les demandes d'un même jeton partagent l'ouverture. Un échec n'est pas retenu : la demande suivante réessaie. */
  open(token: string, ask: TorrentAsk, path?: string): Promise<TorrentSession> {
    const old = this.jobs.get(token);
    if (old) return old.session;
    const hash = ask.infoHash.toLowerCase();
    for (const h of [...this.torrents.keys()]) if (h !== hash) void this.drop(h);
    const session = this.start(hash, ask, path);
    const job = { hash, session };
    this.jobs.set(token, job);
    session.catch(() => { if (this.jobs.get(token) === job) this.jobs.delete(token); });
    return session;
  }

  private async start(hash: string, { sources = [], fileIdx }: TorrentAsk, path?: string): Promise<TorrentSession> {
    // un autre épisode du même torrent : webtorrent refuse de l'ajouter deux fois
    const torrent = this.torrents.get(hash) ?? this.add(hash, sources, path);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Le torrent met trop longtemps à fournir ses métadonnées.")), this.wait);
        const end = (e?: Error) => { clearTimeout(timer); if (e) reject(e); else resolve(); };
        torrent.on("error", end);
        torrent.on("close", () => end(new Error("Lecture arrêtée.")));
        torrent.on("ready", () => end());
        if (torrent.ready) end();
      });
      const file = (fileIdx !== undefined && torrent.files[fileIdx]) || torrent.files.filter((f) => VIDEO.test(f.name)).sort((a, b) => b.length - a.length)[0];
      if (!file) throw new Error("Aucun fichier vidéo trouvé dans ce torrent.");
      for (const f of torrent.files) if (f !== file) f.deselect();
      file.select();
      return { torrent, file };
    } catch (e) {
      if (this.torrents.get(hash) === torrent) await this.drop(hash);
      throw e;
    }
  }

  private add(hash: string, sources: string[], path?: string): Torrent {
    // Torrentio prefixe ses trackers par « tracker: » dans le protocole Stremio.
    // Le préfixe décrit la source mais ne fait pas partie de l'URL magnet.
    const trackers = sources.map((s) => s.replace(/^tracker:/i, "")).filter((s) => /^(udp|https?|wss?):\/\//i.test(s));
    const magnet = [`magnet:?xt=urn:btih:${hash}`, ...trackers.map((s) => `tr=${encodeURIComponent(s)}`)].join("&");
    // « deselect » : sinon webtorrent télécharge tout le torrent, toute la saison pour un seul épisode
    const torrent = this.client.add(magnet, { ...(path ? { path } : {}), deselect: true, bitfield: this.have.get(hash) });
    this.torrents.set(hash, torrent);
    // arrêté par nous ou par une erreur (disque plein) : la prochaine lecture repart d'un torrent neuf
    torrent.on("close", () => {
      if (this.torrents.get(hash) === torrent) this.torrents.delete(hash);
      for (const [token, job] of this.jobs) if (job.hash === hash) this.jobs.delete(token);
    });
    return torrent;
  }

  private drop(hash: string): Promise<void> {
    const torrent = this.torrents.get(hash);
    this.torrents.delete(hash);
    if (torrent?.ready && torrent.bitfield) this.have.set(hash, torrent.bitfield.buffer);
    for (const [token, job] of this.jobs) if (job.hash === hash) this.jobs.delete(token);
    return new Promise((resolve) => { if (torrent) torrent.destroy(() => resolve()); else resolve(); });
  }

  /** Dossiers en cours de lecture ; `null` tant qu'un torrent qui s'ouvre n'a pas donné ses noms. */
  get busy(): Set<string> | null { return [...this.torrents.values()].some((t) => !t.files?.length) ? null : new Set([...this.torrents.values()].flatMap((t) => t.files.map((f) => f.path.split(/[\\/]/)[0]))); }

  /** Lecteur fermé : plus rien ne se télécharge ; ce qui est déjà là reste dans le cache. */
  async stop() { await Promise.all([...this.torrents.keys()].map((h) => this.drop(h))); }

  async closeAll() {
    await this.stop();
    await new Promise<void>((resolve) => this.client.destroy(() => resolve()));
  }
}
