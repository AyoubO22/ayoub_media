import type { TorrentFile } from "webtorrent";

/** WebTorrent 3 expose déjà un ReadableStream Web ; createReadStream est un flux streamx, pas Node. */
export function torrentResponse(file: Pick<TorrentFile, "length" | "stream">, req: Request, contentType: string, onError: (error: unknown) => void): Response {
  const size = file.length;
  const headers: Record<string, string> = {
    "Content-Type": contentType, "Accept-Ranges": "bytes", "Cache-Control": "no-store",
  };
  const range = req.headers.get("range");
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0, end = size - 1;
  if (range) {
    const invalid = () => new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    if (!m || (!m[1] && !m[2]) || !size) return invalid();
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else start = Math.max(0, size - Number(m[2]));
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return invalid();
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  let remaining = size ? end - start + 1 : 0;
  headers["Content-Length"] = String(remaining);
  const status = range ? 206 : 200;
  if (req.method === "HEAD" || !remaining) return new Response(null, { status, headers });

  // Encadre le flux natif pour conserver la cause réelle des erreurs après l'envoi des en-têtes.
  const reader = file.stream({ start, end }).getReader();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (cancelled) return;
        if (done) throw new Error("Le flux torrent s’est interrompu avant la fin des données demandées.");
        // WebTorrent 3.0.21 traite end=0 comme une borne absente. Ne jamais dépasser la plage HTTP.
        const chunk = value.subarray(0, remaining);
        remaining -= chunk.byteLength;
        if (chunk.byteLength) controller.enqueue(chunk);
        if (!remaining) {
          controller.close();
          // Ne pas attendre la lecture d'autres morceaux si la plage est satisfaite.
          void reader.cancel().catch(() => {});
        }
      } catch (error) {
        if (cancelled) return;
        onError(error);
        controller.error(error);
        void reader.cancel().catch(() => {});
      }
    },
    cancel(reason) {
      cancelled = true;
      return reader.cancel(reason);
    },
  });
  return new Response(body as ReadableStream, { status, headers });
}
