// The bridge to the app around the page (App/Page.swift). In a plain browser there is none: everything that needs it
// is simply left out.

const port = globalThis.webkit?.messageHandlers?.folio;
const PIECE = 3 * 256 * 1024; // bytes a message carries (a multiple of 3, so that the base64 pieces join up)

export const native = !!port;

/** Ask the app for something; rejects with its own words when it can't. */
export const call = (cmd, args = {}) => port.postMessage({ cmd, ...args });

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Write a file, piece by piece; it only appears at `path` once all of it is there. area: 'cloud' or 'work'. */
export async function write(area, path, blob) {
  const id = await call('writeBegin', { area, path });
  try {
    for (let at = 0; at < blob.size; at += PIECE) {
      const bytes = new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());
      await call('writePiece', { id, data: base64(bytes) });
    }
    await call('writeEnd', { id });
  } catch (err) {
    await call('writeCancel', { id }).catch(() => {});
    throw err;
  }
}

/** A file the app has, as a Blob. area: 'cloud', 'work' or 'inbox'. */
export async function read(area, path, type = 'application/octet-stream') {
  if (area === 'cloud') await call('download', { path }); // (it may still be in iCloud only)
  const url = new URL(`/_${area}/${path.split('/').map(encodeURIComponent).join('/')}`, location.href);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return new Blob([await res.arrayBuffer()], { type });
}
