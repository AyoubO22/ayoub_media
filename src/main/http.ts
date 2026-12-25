type Fetch = typeof fetch;
let doFetch: Fetch = (...a) => fetch(...a);
export const setFetch = (f: Fetch) => { doFetch = f; };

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
