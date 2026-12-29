declare module "webtorrent" {
  export default class WebTorrent {
    constructor(options?: Record<string, unknown>);
    add(torrentId: string, options?: Record<string, unknown>, callback?: (torrent: Torrent) => void): Torrent;
    on(event: string, listener: (...args: any[]) => void): this;
    destroy(callback?: (error?: Error) => void): void;
  }
  export interface Torrent {
    ready: boolean;
    bitfield?: { buffer: Uint8Array };
    files: TorrentFile[];
    on(event: string, listener: (...args: any[]) => void): this;
    destroy(callback?: (error?: Error) => void): void;
  }
  export interface TorrentFile {
    name: string;
    length: number;
    path: string;
    createReadStream(options?: { start?: number; end?: number }): AsyncIterable<Uint8Array>;
    stream(options?: { start?: number; end?: number }): ReadableStream<Uint8Array>;
    select(): void;
    deselect(): void;
  }
}
