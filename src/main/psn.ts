// PlayStation : connexion chez Sony, puis jeux joués, temps de jeu et trophées. Porté de Gameboxd (PlayStationService.swift).
// Sony n'a pas d'API publique : ce sont les adresses de son app mobile, comme la bibliothèque psn-api
// (https://github.com/achievements-app/psn-api). Le mot de passe est tapé sur la page de Sony, l'app ne le voit jamais.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PsnState, Status, Trophies } from "../shared/types.ts";
import { isSealed, type Vault } from "./coffre.ts";

const CLIENT = "09515159-7237-4370-9b40-3806e67c0891";
const BASIC = "MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=";
export const SCHEME = "com.scee.psxandroid.scecompcall";
const SCOPE = "psn:mobile.v2.core psn:clientapp";

export interface Counts { bronze?: number; silver?: number; gold?: number; platinum?: number }
export interface TrophySet { npCommunicationId: string; trophyTitleName: string; trophyTitleIconUrl?: string; trophyTitlePlatform?: string; definedTrophies?: Counts; earnedTrophies?: Counts; progress?: number; lastUpdatedDateTime?: string }
export interface Played { titleId: string; name: string; localizedName?: string; imageUrl?: string; localizedImageUrl?: string; category?: string; concept?: { id?: number }; lastPlayedDateTime?: string; playDuration?: string }
export interface PsnGame { psnId: string; title: string; image?: string; minutes: number; lastPlayed?: string; trophyDate?: string; platform?: string; trophies?: Trophies }

const count = (c?: Counts) => (c?.bronze ?? 0) + (c?.silver ?? 0) + (c?.gold ?? 0) + (c?.platinum ?? 0);
/** « PT228H56M33S » en minutes ; Sony envoie aussi des jours (« P1DT2H »). */
export function minutes(d?: string): number {
  const m = d?.match(/^P(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/);
  return m ? Math.floor(+(m[1] ?? 0) * 1440 + +(m[2] ?? 0) * 60 + +(m[3] ?? 0) + +(m[4] ?? 0) / 60) : 0;
}
/** Sony n'écrit pas un titre pareil d'une liste à l'autre : seuls lettres et chiffres comptent. */
export const titleKey = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const tidy = (t: string) => t.replace(/[™®©]/g, "").replace(/\s+/g, " ").trim();
const CONSOLES: Record<string, string> = { ps5_native_game: "PlayStation 5", ps4_game: "PlayStation 4", PS5: "PlayStation 5", PS4: "PlayStation 4", PS3: "PlayStation 3", PSVITA: "PlayStation Vita" };

/** Un trophée pour avoir fini l'histoire, d'après son nom et sa description en anglais : Sony ne les signale pas. */
export function isStory(name = "", detail = ""): boolean {
  const t = `${name} ${detail}`.toLowerCase().replaceAll("’", "'");
  return /(complete|completed|finish|finished|beat|clear|cleared|end|conclude|concluded) (the (game|story|main story|campaign|main campaign|main quest|main game|journey|adventure|final chapter|last chapter|final mission|last mission|final act)|story mode|campaign mode)/.test(t)
    || /(see|watch|roll|reach) the credits|credits roll|(see|reach) (the|an) ending|see the end of|main story complete|story completed|(terminer|terminez|finir|finissez) (l'histoire|le jeu|la campagne)|le générique/.test(t);
}
/** Une fiche par jeu : les versions PS4 et PS5 s'additionnent, les jeux PS3 et Vita viennent de leurs trophées. */
export function mergeGames(played: Played[], sets: TrophySet[], finished: Set<string>): PsnGame[] {
  const best = new Map<string, TrophySet>(), story = new Set<string>(), platinum = new Map<string, string>();
  for (const s of sets) {
    const k = titleKey(s.trophyTitleName);
    if (finished.has(s.npCommunicationId)) story.add(k);
    if (s.earnedTrophies?.platinum) platinum.set(k, s.lastUpdatedDateTime ?? "");
    if (!best.has(k) || count(best.get(k)!.earnedTrophies) < count(s.earnedTrophies)) best.set(k, s);
  }
  const trophies = (k: string): Trophies | undefined => {
    const s = best.get(k);
    if (!s) return undefined;
    // un DLC laisse sous 100 % un jeu déjà platiné
    return { earned: count(s.earnedTrophies), total: count(s.definedTrophies), ...(platinum.has(k) && { platinum: true }), ...((story.has(k) || s.progress === 100) && { story: true }) };
  };
  const date = (k: string) => platinum.get(k) || best.get(k)?.lastUpdatedDateTime;
  const groups = Map.groupBy(played.filter((p) => titleKey(p.localizedName ?? p.name)), (p) => titleKey(p.localizedName ?? p.name));
  const out: PsnGame[] = [];
  for (const [k, l] of groups) {
    const p = l[0], consoles = l.map((x) => CONSOLES[x.category ?? ""]).filter(Boolean);
    out.push({
      psnId: p.concept?.id ? `concept-${p.concept.id}` : p.titleId, title: tidy(p.localizedName ?? p.name), image: p.localizedImageUrl ?? p.imageUrl ?? best.get(k)?.trophyTitleIconUrl,
      minutes: l.reduce((s, x) => s + minutes(x.playDuration), 0), lastPlayed: l.map((x) => x.lastPlayedDateTime ?? "").sort().at(-1) || undefined, trophyDate: date(k),
      platform: consoles.includes("PlayStation 5") ? "PlayStation 5" : consoles[0], trophies: trophies(k),
    });
  }
  for (const [k, s] of best) if (!groups.has(k)) out.push({ psnId: s.npCommunicationId, title: tidy(s.trophyTitleName), image: s.trophyTitleIconUrl, minutes: 0, lastPlayed: s.lastUpdatedDateTime, trophyDate: date(k), platform: CONSOLES[s.trophyTitlePlatform?.split(",")[0] ?? ""], trophies: trophies(k) });
  return out;
}
/** Platine ou histoire finie : fini. Joué ce mois-ci : en cours. Sinon : en pause. */
export function statusOf(g: PsnGame, now: number): Status {
  if (g.trophies?.platinum || g.trophies?.story) return "termine";
  if (!g.minutes && !g.trophies?.earned && !g.lastPlayed) return "envie";
  return g.lastPlayed && now - Date.parse(g.lastPlayed) < 31 * 86_400_000 ? "encours" : "pause";
}

interface Saved { access: string; refresh: string; until: number; refreshUntil: number; name: string; level?: number; trophies?: Counts; games?: number; last?: string; known: string[]; story: Record<string, boolean> }
const lost = "Ta session PlayStation a expiré. Reconnecte-toi.";

export class Psn {
  busy = false;
  private saved: Saved | null = null;
  /** gardé après une déconnexion, sans aucun jeton : une fiche supprimée ne doit pas revenir à la reconnexion */
  private past: Pick<Saved, "known" | "story"> | null = null;
  private error = "";
  private file: string;
  private auth: string;
  private base: string;
  private changed: (s: PsnState) => void;
  private vault?: () => Vault;
  private refreshing: Promise<void> | null = null;
  /** `test` remplace les serveurs de Sony pendant les essais. */
  constructor(file: string, changed: (s: PsnState) => void, test?: string, vault?: () => Vault) {
    this.file = file; this.changed = changed; this.vault = vault;
    this.auth = test ? `${test}/oauth` : "https://ca.account.sony.com/api/authz/v3/oauth";
    this.base = test ? `${test}/api` : "https://m.np.playstation.com/api";
  }
  /** Ce que l'interface peut savoir : jamais les jetons. */
  get state(): PsnState {
    const s = this.saved;
    return { connected: Boolean(s), busy: this.busy, error: this.error || undefined, name: s?.name, level: s?.level, trophies: s?.trophies, games: s?.games, last: s?.last };
  }
  private tell() { this.changed(this.state); }
  async load() {
    const raw = await readFile(this.file, "utf8").catch(() => ""), vault = this.vault?.();
    const text = vault ? vault.unseal("playstation", raw) : raw;
    try { const d = JSON.parse(text ?? "null"); if (d?.refresh) this.saved = d; else this.past = d; } catch { this.saved = null; }
    if (text === null) this.error = "Le Trousseau du Mac n'a pas rendu ta connexion. Rouvre l'app, ou reconnecte-toi.";
    else if (this.saved && vault?.safe && !isSealed(raw)) await this.keep(); // écrite en clair par une ancienne version
    this.tell();
  }
  private async keep() {
    await mkdir(path.dirname(this.file), { recursive: true });
    const text = JSON.stringify(this.saved);
    await writeFile(`${this.file}.tmp`, this.vault?.().seal("playstation", text) ?? text, { mode: 0o600 });
    await rename(`${this.file}.tmp`, this.file);
  }
  get signInUrl() { return `${this.auth}/authorize?${new URLSearchParams({ access_type: "offline", client_id: CLIENT, redirect_uri: `${SCHEME}://redirect`, response_type: "code", scope: SCOPE })}`; }

  /** Un code NPSSO collé à la main, si la fenêtre de Sony ne marche pas. */
  async signInNpsso(input: string) {
    let v = input.trim();
    try { v = JSON.parse(v).npsso ?? v; } catch {}
    v = v.replace(/^"|"$/g, "");
    const no = "Sony refuse ce code. Reconnecte-toi sur playstation.com et copie le nouveau.";
    if (!/^[\w-]{32,}$/.test(v)) throw new Error(no);
    const r = await fetch(this.signInUrl, { redirect: "manual", headers: { cookie: `npsso=${v}` }, signal: AbortSignal.timeout(20_000) });
    await r.body?.cancel();
    const to = r.headers.get("location") ?? "";
    if (!to.startsWith(`${SCHEME}:`) || !new URL(to).searchParams.get("code")) throw new Error(no);
    await this.signIn(to);
  }
  /** L'adresse de retour de Sony contient un code, échangé contre des jetons. */
  async signIn(callback: string) {
    const code = new URL(callback).searchParams.get("code");
    if (!code) throw new Error("Sony n'a pas confirmé la connexion. Réessaie.");
    const old = this.saved ?? this.past;
    const t = await this.tokens({ code, redirect_uri: `${SCHEME}://redirect`, grant_type: "authorization_code", token_format: "jwt" });
    if (!t) throw new Error("Sony n'a pas confirmé la connexion. Réessaie.");
    this.saved = { name: "PlayStation", known: old?.known ?? [], story: old?.story ?? {}, ...t };
    this.error = "";
    await this.keep();
    this.tell();
  }
  async signOut() { if (this.saved) this.past = { known: this.saved.known, story: this.saved.story }; this.saved = null; this.error = ""; await writeFile(this.file, JSON.stringify(this.past), { mode: 0o600 }); this.tell(); }

  private async tokens(form: Record<string, string>) {
    const r = await fetch(`${this.auth}/token`, { method: "POST", headers: { authorization: `Basic ${BASIC}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(20_000) });
    if (r.status >= 500 || r.status === 429) throw new Error("Sony ne répond pas pour le moment. Réessaie plus tard.");
    if (!r.ok) return null;
    const d = await r.json() as any, now = Date.now();
    return { access: d.access_token as string, until: now + (d.expires_in - 60) * 1000, refresh: (d.refresh_token ?? form.refresh_token ?? "") as string, refreshUntil: now + (d.refresh_token_expires_in ?? 55 * 86_400) * 1000 };
  }
  private async renew() {
    const s = this.saved;
    if (!s?.refresh || s.refreshUntil < Date.now()) throw new Error(lost);
    const t = await this.tokens({ refresh_token: s.refresh, grant_type: "refresh_token", token_format: "jwt", scope: SCOPE });
    if (!t) throw new Error(lost);
    if (this.saved === s) { Object.assign(s, t); await this.keep(); }
  }
  private async get(p: string, q: Record<string, string> = {}, lang = "fr-FR"): Promise<any> {
    for (let again = false; ; again = true) {
      if (!this.saved) throw new Error(lost);
      if (again || this.saved.until < Date.now()) await (this.refreshing ??= this.renew().finally(() => { this.refreshing = null; }));
      const r = await fetch(`${this.base}${p}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`, { headers: { authorization: `Bearer ${this.saved?.access}`, accept: "application/json", "accept-language": lang }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return r.json();
      await r.body?.cancel();
      if (r.status === 401 && !again) continue; // jeton révoqué avant l'heure
      throw new Error(r.status === 401 ? lost : r.status === 429 ? "Trop de demandes à Sony. Réessaie dans quelques minutes." : `Sony a répondu ${r.status}. Réessaie plus tard.`);
    }
  }
  /** Les jeux finis sans platine : deux demandes par jeu la première fois, puis seulement après un nouveau trophée. */
  private async finished(sets: TrophySet[]) {
    const memo = this.saved!.story, key = (s: TrophySet) => `${s.npCommunicationId}-${count(s.earnedTrophies)}`;
    const todo = sets.filter((s) => count(s.earnedTrophies) && (s.progress ?? 0) < 100 && !s.earnedTrophies?.platinum && !(key(s) in memo));
    for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(async (s) => {
      const p = `/npCommunicationIds/${encodeURIComponent(s.npCommunicationId)}/trophyGroups/all/trophies`, q = { npServiceName: s.trophyTitlePlatform?.includes("PS5") ? "trophy2" : "trophy" };
      try {
        const [all, mine] = await Promise.all([this.get(`/trophy/v1${p}`, q, "en-US"), this.get(`/trophy/v1/users/me${p}`, q)]);
        const story = new Set((all.trophies ?? []).filter((t: any) => isStory(t.trophyName, t.trophyDetail)).map((t: any) => t.trophyId));
        memo[key(s)] = (mine.trophies ?? []).some((t: any) => t.earned && story.has(t.trophyId));
      } catch (e) { console.error("[psn]", (e as Error).message); } // pas de réponse : on redemandera
    }));
    return new Set(sets.filter((s) => memo[key(s)]).map((s) => s.npCommunicationId));
  }
  /** Lit tout le compte et confie les jeux à `store`, avec ceux déjà proposés avant (une fiche supprimée ne revient pas). */
  async sync<T>(store: (games: PsnGame[], known: Set<string>) => Promise<T>): Promise<T | null> {
    const me = this.saved;
    if (!me || this.busy) return null;
    this.busy = true; this.error = ""; this.tell();
    try {
      const sum = await this.get("/trophy/v1/users/me/trophySummary");
      const who = await this.get(`/userProfile/v1/internal/users/${encodeURIComponent(sum.accountId)}/profiles`).catch(() => null);
      const played: Played[] = [];
      for (let at = 0, n = 0; n < 25; n++) {
        const d = await this.get("/gamelist/v2/users/me/titles", { categories: "ps4_game,ps5_native_game", limit: "200", offset: String(at) });
        played.push(...(d.titles ?? []));
        if (!(d.nextOffset > at) || !d.titles?.length) break;
        at = d.nextOffset;
      }
      const sets: TrophySet[] = [];
      for (let n = 0; n < 10; n++) {
        const d = await this.get("/trophy/v1/users/me/trophyTitles", { limit: "800", offset: String(sets.length) });
        sets.push(...(d.trophyTitles ?? []));
        if (!d.trophyTitles?.length || sets.length >= (d.totalItemCount ?? 0)) break;
      }
      const games = mergeGames(played, sets, await this.finished(sets));
      if (this.saved !== me) return null; // déconnecté pendant la lecture
      const r = await store(games, new Set(me.known));
      Object.assign(me, { name: who?.onlineId ?? me.name, level: Number(sum.trophyLevel) || undefined, trophies: sum.earnedTrophies, games: games.length, last: new Date().toISOString(), known: [...new Set([...me.known, ...games.map((g) => g.psnId)])] });
      if (this.saved === me) await this.keep();
      return r;
    } catch (e) {
      const err = e as Error;
      this.error = err.name === "TimeoutError" || err instanceof TypeError ? "Pas de réponse de Sony. Vérifie ta connexion." : err.message;
      throw new Error(this.error);
    } finally { this.busy = false; this.tell(); }
  }
}
