// Mises à jour automatiques. Le système d'Apple (Squirrel) exige un compte développeur payant ;
// ici l'app prend la dernière release GitHub, publiée depuis main quand tous les essais ont réussi, la vérifie et se remplace en se fermant.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { UpdateState } from "../shared/types.ts";

const sh = promisify(execFile);
const REPO = "https://api.github.com/repos/ayoubo22/ayoub_media";
const APP = "Millemedia.app", ID = "com.ayoubo22.millemedia";
export interface Offer { n: number; version: string; url: string; sha256: string; size: number; /** une release donne le .dmg, une fabrication un .zip qui le contient */ dmg?: boolean }

/** Les versions sont « 2.1.N », N étant le numéro de fabrication sur GitHub : lui seul dit laquelle est la plus récente. */
export const buildNumber = (v: string) => Number(v.match(/^[1-9]\d*\.\d+\.(\d+)$/)?.[1] ?? 0);

class NoAccess extends Error {}
/** Un dépôt public se lit sans clé : une clé périmée ne doit pas bloquer les mises à jour. */
async function github(url: string, key: string, accept: string, redirect: RequestRedirect = "follow") {
  const go = (k: string) => fetch(url, { redirect, headers: { ...(k && { authorization: `Bearer ${k}` }), accept, "user-agent": "app-mac" }, signal: AbortSignal.timeout(30_000) });
  const r = await go(key);
  if (!key || r.status !== 401) return r;
  await r.body?.cancel();
  const free = await go("");
  if (free.status < 400) return free;
  await free.body?.cancel();
  return new Response(null, { status: 401 });
}
async function ask(url: string, key: string) {
  const r = await github(url, key, "application/vnd.github+json");
  if (r.status === 429 || (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0")) throw new Error("GitHub demande d'attendre un peu. Nouvel essai plus tard.");
  if (r.status === 401) throw new Error("GitHub refuse la clé : elle est fausse ou périmée. Crée-en une nouvelle.");
  if (r.status === 403 || r.status === 404) throw new NoAccess("La clé ne donne pas accès aux versions de l'app. Vérifie le dépôt choisi et le droit « Contents ».");
  if (!r.ok) throw new Error(`GitHub a répondu ${r.status}. Nouvel essai plus tard.`);
  return r.json() as Promise<any>;
}
const SHA = /^sha256:[0-9a-f]{64}$/;
/** La release la plus récente, si elle est plus récente que `mine`. Une ancienne clé, sans le droit de lire les releases, passe par les fabrications. */
export async function findUpdate(key: string, mine: number, arch: string, base = REPO): Promise<Offer | null> {
  let all: any[] = [];
  let hidden: NoAccess | null = null;
  try { all = await ask(`${base}/releases?per_page=20`, key); } catch (e) { if (!(e instanceof NoAccess)) throw e; hidden = e; }
  const name = `${arch === "arm64" ? "Millemedia-puce-Apple" : "Millemedia-Intel"}.dmg`;
  const list = all.filter((r) => !r.draft && !r.prerelease).map((r) => ({ version: String(r.tag_name).replace(/^v/, ""), assets: r.assets as any[] })).map((r) => ({ ...r, n: buildNumber(r.version) })).filter((r) => r.n).sort((a, b) => b.n - a.n);
  if (!list.length) { if (key) return fromRuns(key, mine, arch, base); if (hidden) throw hidden; return null; }
  for (const r of list) {
    if (r.n <= mine) break;
    const a = r.assets.find((x) => x.name === name && x.state === "uploaded" && SHA.test(x.digest ?? ""));
    if (a) return { n: r.n, version: r.version, url: `${base}/releases/assets/${a.id}`, sha256: a.digest.slice(7), size: a.size, dmg: true };
  }
  return null;
}
/** La plus récente fabrication réussie de main, si elle est plus récente que `mine`. */
async function fromRuns(key: string, mine: number, arch: string, base: string): Promise<Offer | null> {
  const name = arch === "arm64" ? "Millemedia-puce-Apple" : "Millemedia-Intel";
  const { workflow_runs: runs } = await ask(`${base}/actions/workflows/mac.yml/runs?branch=main&status=success&per_page=20`, key);
  // jamais une copie du dépôt faite par quelqu'un d'autre
  const own = runs.filter((r: any) => r.conclusion === "success" && r.run_number > mine && r.head_repository?.id === r.repository?.id).sort((a: any, b: any) => b.run_number - a.run_number);
  for (const r of own) {
    const { artifacts } = await ask(`${base}/actions/runs/${r.id}/artifacts?per_page=30`, key);
    const a = artifacts.find((x: any) => x.name === name && !x.expired && SHA.test(x.digest ?? ""));
    if (a) return { n: r.run_number, version: `2.1.${r.run_number}`, url: `${base}/actions/artifacts/${a.id}/zip`, sha256: a.digest.slice(7), size: a.size_in_bytes };
  }
  return null;
}
/** Télécharge et compare l'empreinte. GitHub renvoie vers un autre serveur, qui ne doit pas recevoir la clé. */
export async function download(o: Offer, key: string, file: string, progress: (part: number) => void) {
  const first = await github(o.url, key, o.dmg ? "application/octet-stream" : "*/*", "manual");
  await first.body?.cancel();
  const to = first.headers.get("location");
  if (!to) throw new Error(`Téléchargement refusé par GitHub (${first.status}).`);
  const r = await fetch(new URL(to, o.url), { signal: AbortSignal.timeout(30 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`Téléchargement interrompu (${r.status}).`);
  const hash = createHash("sha256");
  let got = 0;
  await pipeline(Readable.fromWeb(r.body as any), async function* (src) { for await (const c of src) { hash.update(c); got += c.length; progress(Math.min(1, got / o.size)); yield c; } }, createWriteStream(file));
  if (hash.digest("hex") !== o.sha256) throw new Error("Le fichier téléchargé est abîmé. Nouvel essai plus tard.");
}

/** Attend la fermeture de l'app, échange les deux versions, et remet l'ancienne si quelque chose coince. */
export const SWAP = `pid=$1; new=$2; app=$3; old=$4; fail=$5; again=$6
i=0; while kill -0 "$pid" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && exit 0; sleep 0.2; done
rm -rf "$old"
if mv "$app" "$old" 2>"$fail"; then
  if mv "$new" "$app" 2>"$fail"; then rm -f "$fail"; else rm -rf "$app"; mv "$old" "$app"; fi
fi
[ "$again" = 1 ] && open "$app"
exit 0`;

/** Electron prend app.asar pour un dossier et ne sait pas l'effacer : on passe par le système. Un reste ne bloque jamais une mise à jour. */
const wipe = (p: string) => sh("/bin/rm", ["-rf", p]).then(() => {}, (e) => console.error("[maj]", (e as Error).message));

export class Updater {
  state: UpdateState;
  private ready = "";
  private busy = false;
  private o: { dir: string; version: string; exe: string; packaged: boolean; key(): string; send(s: UpdateState): void; base?: string; /** dossiers où l'app peut être rangée */ homes?: string[] };
  constructor(o: Updater["o"]) { this.o = o; this.state = { current: o.version, step: "attente" }; }
  private set(s: Omit<UpdateState, "current">) { this.state = { current: this.o.version, ...s }; this.o.send(this.state); }
  private get bundle() { return path.resolve(this.o.exe, "../../.."); }
  private get homes() { return this.o.homes ?? ["/Applications", path.join(os.homedir(), "Applications")]; }
  /** macOS lance une app téléchargée depuis une copie cachée, en lecture seule, même si elle est bien rangée dans Applications. */
  private get misplaced() { return this.bundle.includes("/AppTranslocation/") || (this.o.homes ? !this.homes.some((h) => this.bundle.startsWith(`${h}/`)) : !/^\/(Applications|Users)\//.test(this.bundle)); }
  private get fail() { return path.join(this.o.dir, "echec.txt"); }

  /** Au lancement : reprendre une version déjà téléchargée, ranger le reste. */
  async start() {
    if (!this.o.packaged || process.platform !== "darwin") { this.set({ step: "impossible", message: "Les mises à jour marchent dans l'app installée sur Mac." }); return; }
    await mkdir(this.o.dir, { recursive: true });
    const failed = await readFile(this.fail, "utf8").catch(() => "");
    const mine = buildNumber(this.o.version);
    for (const n of await readdir(this.o.dir)) {
      if (buildNumber(n) > mine && existsSync(path.join(this.o.dir, n, APP))) { if (buildNumber(n) > buildNumber(this.ready)) this.ready = n; } else await wipe(path.join(this.o.dir, n));
    }
    if (this.ready) this.set({ step: "prete", version: this.ready, message: failed ? "macOS a empêché le remplacement. Autorise Millemedia dans Réglages Système → Confidentialité et sécurité → Gestion des apps, puis redémarre l'app." : undefined });
  }
  async check() {
    if (this.busy || this.state.step === "impossible") return this.state;
    const key = this.o.key();
    if (this.misplaced) { this.set({ step: "erreur", misplaced: true, message: "L'app tourne depuis une copie temporaire (l'image disque, ou une copie faite par macOS), où elle ne peut pas se mettre à jour." }); return this.state; }
    this.busy = true;
    let work = "";
    try {
      if (!this.ready) this.set({ step: "cherche" });
      const offer = await findUpdate(key, Math.max(buildNumber(this.o.version), buildNumber(this.ready)), process.arch, this.o.base);
      if (!offer) { if (!this.ready) this.set({ step: "ajour" }); return this.state; }
      work = await mkdtemp(path.join(this.o.dir, "encours-"));
      await mkdir(path.join(work, "zip"));
      const got = offer.dmg ? path.join(work, "zip", "version.dmg") : path.join(work, "version.zip");
      let shown = -1;
      await download(offer, key, got, (p) => { const pct = Math.floor(p * 100); if (pct !== shown) { shown = pct; this.set({ step: "telecharge", version: offer.version, pct }); } });
      if (!offer.dmg) await sh("/usr/bin/ditto", ["-x", "-k", got, path.join(work, "zip")]);
      const version = await this.unpack(work, offer.n), old = this.ready;
      await mkdir(path.join(this.o.dir, version), { recursive: true });
      await rename(path.join(work, APP), path.join(this.o.dir, version, APP));
      this.ready = version;
      if (old) await wipe(path.join(this.o.dir, old));
      this.set({ step: "prete", version });
    } catch (e) {
      if (e instanceof NoAccess && !key) { this.set(this.ready ? { step: "prete", version: this.ready } : { step: "cle" }); return this.state; } // dépôt privé
      const offline = e instanceof TypeError || (e as Error).name === "TimeoutError";
      const message = offline ? "GitHub ne répond pas. Nouvel essai plus tard." : (e as Error).message;
      console.error("[maj]", message);
      this.set(this.ready ? { step: "prete", version: this.ready } : { step: "erreur", message });
    } finally {
      this.busy = false;
      if (work) await wipe(work);
    }
    return this.state;
  }
  /** Lève l'isolement de l'app rangée dans Applications (en l'y copiant si besoin), puis la rouvre de là. À suivre d'une fermeture. */
  async settle() {
    if (!this.misplaced) return;
    const info = (app: string, k: string) => sh("/usr/bin/plutil", ["-extract", k, "raw", path.join(app, "Contents/Info.plist")]).then((r) => r.stdout.trim(), () => "");
    let home = "";
    for (const h of this.homes) if (!home && (await info(path.join(h, APP), "CFBundleIdentifier")) === ID) home = path.join(h, APP);
    if (home && buildNumber(await info(home, "CFBundleShortVersionString")) < buildNumber(this.o.version)) throw new Error("Une version plus ancienne est dans Applications. Glisse celle-ci à sa place et choisis « Remplacer ».");
    if (!home) {
      home = path.join(this.homes[0], APP);
      if (existsSync(home)) throw new Error("Une autre app porte déjà ce nom dans Applications.");
      await sh("/usr/bin/ditto", [this.bundle, home]);
    }
    try { await sh("/usr/bin/xattr", ["-dr", "com.apple.quarantine", home]); } catch (e) { console.error("[maj]", (e as Error).message); throw new Error("macOS a refusé. Autorise Millemedia dans Réglages Système → Confidentialité et sécurité → Gestion des apps, puis réessaie."); }
    spawn("/bin/sh", ["-c", 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; open "$2"', "maj", String(process.pid), home], { detached: true, stdio: "ignore" }).unref();
  }
  /** Sort l'app de son image disque, la vérifie, et rend son numéro de version. */
  private async unpack(work: string, n: number): Promise<string> {
    const dmg = (await readdir(path.join(work, "zip"))).find((n) => n.endsWith(".dmg"));
    if (!dmg) throw new Error("Cette version ne contient pas l'app.");
    const mount = path.join(work, "disque"), app = path.join(work, APP);
    await mkdir(mount);
    await sh("/usr/bin/hdiutil", ["attach", path.join(work, "zip", dmg), "-nobrowse", "-readonly", "-mountpoint", mount]);
    try { await sh("/usr/bin/ditto", [path.join(mount, APP), app]); } finally { await sh("/usr/bin/hdiutil", ["detach", mount, "-force"]).catch((e) => console.error("[maj]", (e as Error).message)); }
    await sh("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
    const read = async (k: string) => (await sh("/usr/bin/plutil", ["-extract", k, "raw", path.join(app, "Contents/Info.plist")])).stdout.trim();
    const version = await read("CFBundleShortVersionString");
    if ((await read("CFBundleIdentifier")) !== ID || buildNumber(version) !== n) throw new Error("Cette version n'est pas celle attendue, elle n'a pas été installée.");
    return version;
  }
  /** À appeler quand l'app se ferme ; `again` la rouvre ensuite. */
  install(again: boolean) {
    if (!this.ready) return;
    spawn("/bin/sh", ["-c", SWAP, "maj", String(process.pid), path.join(this.o.dir, this.ready, APP), this.bundle, path.join(this.o.dir, "ancienne.app"), this.fail, again ? "1" : "0"], { detached: true, stdio: "ignore" }).unref();
    this.ready = "";
  }
}
