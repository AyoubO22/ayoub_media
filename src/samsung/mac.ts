// Parle au Mac : le trouver, s'y faire accepter, lui demander la bibliothèque et les vidéos.
import { TV_PORT, type TvLibrary, type TvOrder } from "../shared/tv.ts";

const read = (k: string) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
export const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (e) { /* mémoire pleine */ } };
export const kept = read;

/** `refused` : le Mac est là, mais cette télé n'y est pas acceptée. */
export interface Oops extends Error { refused?: boolean }
let host = read("mac");
/** La clé de cette télé, tirée au sort une fois pour toutes. Le Mac n'en garde que l'empreinte. */
const key = () => {
  let k = read("cle");
  if (!/^[a-f0-9]{64}$/.test(k)) {
    const b = crypto.getRandomValues(new Uint8Array(32));
    k = "";
    for (let i = 0; i < b.length; i++) k += (b[i] + 256).toString(16).slice(1);
    keep("cle", k);
  }
  return k;
};

function ask<T>(to: string, path: string, body: unknown, ms: number, own: boolean): Promise<T> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(body === undefined ? "GET" : "POST", `http://${to}${path}`);
    x.timeout = ms;
    if (own) x.setRequestHeader("x-cle", key());
    if (body !== undefined) x.setRequestHeader("content-type", "application/json");
    x.onload = () => {
      let d: { erreur?: string } = {};
      try { d = JSON.parse(x.responseText); } catch (e) { /* pas pour nous */ }
      if (x.status === 401) { const e: Oops = new Error(d.erreur || ""); e.refused = true; no(e); }
      else if (x.status !== 200) no(new Error(d.erreur || "Le Mac n'a pas compris la demande."));
      else ok(d as T);
    };
    x.onerror = x.ontimeout = () => no(new Error("Ton Mac ne répond pas. Vérifie qu'il est allumé et que Millemedia est ouverte."));
    x.send(body === undefined ? null : JSON.stringify(body));
  });
}
export const call = <T>(name: string, body?: unknown, ms?: number): Promise<T> => ask<T>(host, `/api/${name}`, body || {}, ms || 15000, true);
export const address = (path: string) => `http://${host}${path}`;
export const known = () => Boolean(host);

const isMac = (to: string, ms: number) => ask<{ app?: string }>(to, "/millemedia", undefined, ms, false).then((r) => { if (r.app !== "millemedia") throw new Error(""); host = to; keep("mac", to); return to; });
/** L'adresse tapée à la main. */
export const tryAddress = (text: string) => isMac(/:\d+$/.test(text.trim()) ? text.trim() : `${text.trim()}:${TV_PORT}`, 5000);

declare const webapis: { network: { getIp(): string } };
/** Cherche le Mac : d'abord là où il était, puis à toutes les adresses de la maison, par petits paquets. */
export function find(): Promise<string> {
  const scan = () => {
    let ip = "";
    try { ip = webapis.network.getIp(); } catch (e) { /* pas de réseau */ }
    const m = /^(\d+\.\d+\.\d+)\.(\d+)$/.exec(ip || "");
    if (!m) return Promise.reject(new Error("Cette télé n'est pas connectée à internet."));
    const mine = Number(m[2]), all: number[] = [];
    // les appareils d'une maison ont souvent des adresses voisines
    for (let d = 1; d < 255; d++) { if (mine + d < 255) all.push(mine + d); if (mine - d > 0) all.push(mine - d); }
    return new Promise<string>((ok, no) => {
      let i = 0, busy = 0, over = false;
      const next = () => {
        if (over) return;
        if (i >= all.length && !busy) { no(new Error("Aucun Mac trouvé sur ton réseau.")); return; }
        while (busy < 32 && i < all.length) {
          busy++;
          isMac(`${m[1]}.${all[i++]}:${TV_PORT}`, 1500).then((h) => { over = true; ok(h); }, () => { busy--; next(); });
        }
      };
      next();
    });
  };
  return host ? isMac(host, 2500).catch(scan) : scan();
}

/** Demande à être reliée, et attend la réponse donnée sur le Mac. */
export function link(name: string, code: string): Promise<boolean> {
  return new Promise((ok, no) => {
    let misses = 0;
    const again = () => {
      ask<{ etat: string }>(host, "/relier", { nom: name, code, cle: key() }, 5000, false).then((r) => {
        misses = 0;
        if (r.etat === "oui") ok(true); else if (r.etat === "non") ok(false); else setTimeout(again, 1200);
      }, (e) => { if (++misses > 4) no(e); else setTimeout(again, 1500); });
    };
    again();
  });
}

let ear: EventSource | null = null;
/** Les ordres du Mac. Rappelle `lost` quand la ligne est coupée pour de bon. */
export function listen(lib: TvLibrary, on: (o: TvOrder) => void, lost: () => void) {
  if (ear) ear.close();
  let misses = 0;
  const e = ear = new EventSource(address(`${lib.base}/ecoute/samsung`));
  e.onopen = () => { misses = 0; };
  e.onmessage = (m) => on(JSON.parse(m.data) as TvOrder);
  e.onerror = () => { if (ear === e && (e.readyState === 2 || ++misses > 2)) { e.close(); ear = null; lost(); } };
}
