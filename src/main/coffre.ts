// Les clés et les jetons ne sont jamais écrits en clair : ils sont chiffrés (AES-256-GCM) dans les fichiers de l'app,
// et la clé de chiffrement est dans le Trousseau du Mac. On passe par /usr/bin/security et pas par le safeStorage
// d'Electron : l'app n'a pas de signature Apple, et macOS redemanderait le mot de passe du Mac après chaque mise à jour.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";

const MARK = "chiffre:v1:";
export const isSealed = (v: unknown): v is string => typeof v === "string" && v.startsWith(MARK);

/** L'endroit où vit la clé de chiffrement. `read` rend null si elle n'existe pas encore, et lance une erreur si elle est refusée. */
export interface Keychain { read(): Promise<string | null>; write(key: string): Promise<void> }

function security(args: string[], input = ""): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    // le délai laisse le temps de taper son mot de passe si le Trousseau est verrouillé
    const p = spawn("/usr/bin/security", args, { stdio: ["pipe", "pipe", "ignore"], timeout: 60_000 });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, out: out.trim() }));
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}
const ABSENT = 44; // errSecItemNotFound
export const macKeychain = (service: string): Keychain => ({
  async read() {
    const r = await security(["find-generic-password", "-s", service, "-a", "chiffrement", "-w"]);
    if (r.code === ABSENT) return null;
    if (r.code !== 0) throw new Error("Le Trousseau a refusé l'accès.");
    return r.out;
  },
  // par l'entrée standard : en argument, la clé serait visible dans la liste des programmes
  async write(key) { await security(["-i"], `add-generic-password -s "${service}" -a chiffrement -w "${key}"\n`); },
});

export class Vault {
  private key: Buffer | null;
  private constructor(key: Buffer | null) { this.key = key; }
  /** Ouvre le coffre, et crée sa clé la première fois. Sans Trousseau, le coffre reste ouvert mais ne chiffre pas : rien n'est perdu. */
  static async open(chain: Keychain | null): Promise<Vault> {
    if (!chain) return new Vault(null);
    try {
      let k = await chain.read();
      if (k === null) { const fresh = randomBytes(32).toString("base64"); await chain.write(fresh); k = await chain.read(); if (k !== fresh) throw new Error("Le Trousseau n'a pas gardé la clé."); }
      const key = Buffer.from(k, "base64");
      if (key.length !== 32) throw new Error("La clé du Trousseau est abîmée.");
      return new Vault(key);
    } catch (e) { console.error("[coffre]", (e as Error).message); return new Vault(null); }
  }
  get safe() { return Boolean(this.key); }
  /** `name` lie la valeur à sa place : une clé chiffrée recopiée ailleurs ne s'ouvre pas. */
  seal(name: string, v: string): string {
    if (!this.key || !v || isSealed(v)) return v;
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.key, iv).setAAD(Buffer.from(name));
    const body = Buffer.concat([c.update(v, "utf8"), c.final()]);
    return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
  }
  /** Rend la valeur en clair, ou null si elle ne peut pas être ouverte. */
  unseal(name: string, v: string): string | null {
    if (!isSealed(v)) return v;
    if (!this.key) return null;
    try {
      const b = Buffer.from(v.slice(MARK.length), "base64"), d = createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12)).setAAD(Buffer.from(name)).setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    } catch { return null; }
  }
}

/** Les réglages à chiffrer : les clés, et l'adresse Torrentio, qui peut en contenir une. */
export const SECRETS = ["tmdbKey", "tvdbKey", "tvdbPin", "igdbId", "igdbSecret", "steamKey", "openSubtitlesKey", "torrentioManifestUrl", "updateKey"] as const;
type Bag = Partial<Record<(typeof SECRETS)[number], string>>;

/** Déchiffre les réglages lus. `stuck` garde tel quel ce qui n'a pas pu être ouvert ; `plain` dit s'il restait des clés en clair. */
export function unlock<T extends Bag>(vault: Vault, saved: T): { settings: T; stuck: Bag; plain: boolean } {
  const settings = { ...saved }, stuck: Bag = {};
  let plain = false;
  for (const k of SECRETS) {
    const v = saved[k];
    if (typeof v !== "string" || !v) continue;
    if (!isSealed(v)) { plain = true; continue; }
    const clear = vault.unseal(k, v);
    settings[k] = clear ?? "";
    if (clear === null) stuck[k] = v;
  }
  return { settings, stuck, plain };
}
/** Chiffre avant d'écrire. Une clé restée fermée est réécrite telle quelle, jamais perdue. */
export function lock<T extends Bag>(vault: Vault, settings: T, stuck: Bag): T {
  const out = { ...settings };
  for (const k of SECRETS) { const v = settings[k]; if (v) out[k] = vault.seal(k, v); else if (stuck[k]) out[k] = stuck[k]; }
  return out;
}
