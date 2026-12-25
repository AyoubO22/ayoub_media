type Fetch = typeof fetch;
let doFetch: Fetch = (...a) => fetch(...a);
export const setFetch = (f: Fetch) => { doFetch = f; };

/** Gros téléchargement : écrit au fur et à mesure, vérifié avant d'être gardé. */
export async function download(url: string, to: string, sha256: string, signal: AbortSignal, onPart: (part: number) => void) {
  const { createHash } = await import("node:crypto");
  const { mkdir, open, rename, rm } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  await mkdir(dirname(to), { recursive: true });
  const tmp = `${to}.part`;
  const out = await open(tmp, "w");
  try {
    const res = await doFetch(url, { signal });
    if (!res.ok || !res.body) throw new Error(`${new URL(url).hostname} a répondu ${res.status}.`);
    const total = Number(res.headers.get("content-length")) || 0;
    const hash = createHash("sha256");
    let got = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) { hash.update(chunk); await out.write(chunk); got += chunk.length; if (total) onPart(got / total); }
    await out.close();
    const sum = hash.digest("hex");
    if (sum !== sha256) console.error("[voix] empreinte inattendue", sum, got);
    if (sum !== sha256) throw new Error("Le téléchargement est abîmé. Réessaie.");
    await rename(tmp, to);
  } catch (e) {
    await out.close().catch(() => {});
    await rm(tmp, { force: true });
    if (signal.aborted) throw e;
    throw /répondu|abîmé/.test((e as Error).message) ? e : new Error(`Téléchargement interrompu (${new URL(url).hostname}). Vérifie ta connexion.`);
  }
}

export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  const host = new URL(url).hostname;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "AyoubMedia/0.1", ...(init.headers as object) } });
  } catch { throw new Error(`Pas de réponse de ${host}. Vérifie ta connexion.`); }
  if (res.status === 401 || res.status === 403) throw new Error(`${host} refuse l'accès : vérifie la clé dans les Réglages.`);
  if (res.status === 429) throw new Error(`${host} demande de patienter un peu.`);
  if (!res.ok) throw new Error(`${host} a répondu ${res.status}.`);
  return res;
}
export const getJson = async <T = any>(url: string, init?: RequestInit): Promise<T> => (await request(url, init)).json() as Promise<T>;

export async function getImage(url: string): Promise<Uint8Array> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Il faut une adresse qui commence par https://.");
  const b = new Uint8Array(await (await request(url)).arrayBuffer());
  if (b.length > 20_000_000) throw new Error("Image trop lourde.");
  return b;
}
