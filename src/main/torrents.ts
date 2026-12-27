import type WebTorrent from "webtorrent";
import type { Torrent, TorrentFile } from "webtorrent";

const VIDEO = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts)$/i;

export interface TorrentSession {
  torrent: Torrent;
  file: TorrentFile;
}

/** Moteur torrent local : il ne garde que le torrent actif pour éviter de saturer le Mac. */
export class TorrentEngine {
  private readonly client: WebTorrent;
  private readonly sessions = new Map<string, TorrentSession>();

  constructor(Client: typeof WebTorrent) { this.client = new Client({ lsd: true, natUpnp: true, natPmp: true }); }

  async open(id: string, sources: string[] = [], fileIdx?: number, path?: string): Promise<TorrentSession> {
    // Torrentio prefixe ses trackers par « tracker: » dans le protocole Stremio.
    // Le préfixe décrit la source mais ne fait pas partie de l'URL magnet.
    const trackers = sources.map((s) => s.replace(/^tracker:/i, "")).filter((s) => /^(udp|https?|wss?):\/\//i.test(s));
    const encoded = [`magnet:?xt=urn:btih:${id}`, ...trackers.map((s) => `tr=${encodeURIComponent(s)}`)].join("&");
    const torrent = this.client.add(encoded, path ? { path } : undefined);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Le torrent met trop longtemps à fournir ses métadonnées.")), 45_000);
      const ready = () => { clearTimeout(timer); resolve(); };
      torrent.on("ready", ready);
      torrent.on("error", (e: Error) => { clearTimeout(timer); reject(e); });
      if (torrent.ready) ready();
    });
    const file = (fileIdx !== undefined && torrent.files[fileIdx]) || torrent.files.filter((f) => VIDEO.test(f.name)).sort((a, b) => b.length - a.length)[0];
    if (!file) {
      torrent.destroy();
      throw new Error("Aucun fichier vidéo trouvé dans ce torrent.");
    }
    file.select();
    return { torrent, file };
  }

  add(token: string, session: TorrentSession) { this.sessions.set(token, session); }
  get(token: string) { return this.sessions.get(token); }

  async close(token: string) {
    const session = this.sessions.get(token);
    if (!session) return;
    this.sessions.delete(token);
    await new Promise<void>((resolve) => session.torrent.destroy(() => resolve()));
  }

  async closeAll() {
    for (const token of this.sessions.keys()) await this.close(token);
    await new Promise<void>((resolve) => this.client.destroy(() => resolve()));
  }
}
