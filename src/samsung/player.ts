// Le lecteur : la télé décode le fichier du Mac avec son propre lecteur, l'image passe derrière la page.
import type { TvCue, TvItem, TvLibrary, TvOpen, TvState } from "../shared/tv.ts";
import { address, call, keep, kept } from "./mac.ts";
import { empty, entry, focus, h, icon } from "./dom.ts";

interface AvTrack { index: number; type: string }
interface Av {
  open(url: string): void; close(): void; prepareAsync(ok: () => void, no: (e: unknown) => void): void; play(): void; pause(): void; stop(): void;
  seekTo(ms: number, ok: () => void, no: (e: unknown) => void): void; getState(): string; getCurrentTime(): number; getDuration(): number;
  setListener(l: { [k: string]: (...a: never[]) => void }): void; setDisplayRect(x: number, y: number, w: number, h: number): void; setDisplayMethod(m: string): void;
  getTotalTrackInfo(): AvTrack[]; setSelectTrack(type: string, index: number): void; setSilentSubtitle(on: boolean): void; suspend(): void; restore(url: string, ms: number): void;
}
declare const webapis: { avplay: Av; appcommon: { setScreenSaver(s: unknown): void; AppCommonScreenSaverState: { SCREEN_SAVER_ON: unknown; SCREEN_SAVER_OFF: unknown } } };
const av = () => webapis.avplay;
const quiet = (f: () => void) => { try { f(); } catch (e) { /* l'état du lecteur ne le permet pas */ } };
const why = (e: unknown) => String((e as { name?: string }).name || e);

const two = (n: number) => (n < 10 ? `0${n}` : String(n));
export const clock = (t: number) => {
  const s = Math.max(0, Math.floor(t || 0)), m = Math.floor((s % 3600) / 60);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};
const SIZES: { [k: string]: string } = { petit: "Petits", normal: "Normaux", grand: "Grands", geant: "Très grands" };
export interface Wanted { at?: number; audio?: number; cues?: TvCue[]; name?: string }
interface Play { item: TvItem; file: string; o: TvOpen | null; at: number; total: number; paused: boolean; ready: boolean; since: number; aim: number | null; moving: boolean; cues: TvCue[]; sub: string; extra: { id: string; name: string }[]; given: string; turn: number; cut?: boolean }

let p: Play | null = null, turn = 0, lib: TvLibrary, done: (last: TvState) => void = () => {};
let idle = 0, tick = 0, told = 0, aimed = 0, menu = "", shownCue = "";
const ui: { [k: string]: HTMLElement } = {};
export const playing = () => Boolean(p);

const now = () => { if (!p) return 0; if (p.aim !== null) return p.aim; return p.paused || !p.ready ? p.at : Math.min(p.at + (Date.now() - p.since) / 1000, p.at + 1.2); };
const state = (end?: boolean, error?: string): TvState => ({ item: p!.item.id, file: p!.file, at: Math.round(now() * 10) / 10, total: p!.total, paused: p!.paused, end, error });
const tell = (s: TvState) => { told = Date.now(); call("etat", s, 5000).catch(() => {}); };
const awake = (on: boolean) => quiet(() => { const c = webapis.appcommon, s = c.AppCommonScreenSaverState; c.setScreenSaver(on ? s.SCREEN_SAVER_OFF : s.SCREEN_SAVER_ON); });
const label = (i: TvItem, id: string) => {
  const ani = /^flux~ani~(\d+)$/.exec(id);
  if (ani && id !== i.flux.id) return `Épisode ${ani[1]}`;
  if (id.indexOf("flux~") === 0) return i.flux.label;
  for (const f of i.files) if (f.id === id) return i.files.length > 1 ? f.label : ""; return ""; };
const after = (i: TvItem, id: string) => {
  const ani = /^flux~ani~(\d+)$/.exec(id);
  if (ani) return +ani[1] < i.flux.last ? `flux~ani~${+ani[1] + 1}` : "";
  for (let n = 0; n < i.files.length - 1; n++) if (i.files[n].id === id) return i.files[n + 1].id; return ""; };

/** Lance un fichier. `end` est appelé quand on quitte le lecteur. */
export function start(root: HTMLElement, l: TvLibrary, item: TvItem, file: string, want: Wanted, end: (last: TvState) => void) {
  if (p) halt();
  lib = l;
  done = end;
  p = { item, file, o: null, at: want.at || 0, total: 0, paused: false, ready: false, since: 0, aim: null, moving: false, cues: want.cues || [], sub: "", extra: [], given: want.cues && want.cues.length ? want.name || "Depuis le Mac" : "", turn: ++turn };
  if (p.given) p.sub = "mac";
  draw(root);
  document.documentElement.className = document.body.className = "film";
  awake(true);
  if (!tick) tick = window.setInterval(beat, 100);
  load({ at: want.at, audio: want.audio }, 0);
}

function load(q: { at?: number; audio?: number }, effort: number) {
  const me = p!;
  me.ready = false;
  me.turn = ++turn;
  const mine = me.turn, live = () => p === me && me.turn === mine;
  busy(true);
  quiet(() => av().stop());
  quiet(() => av().close());
  const lost = (e: unknown) => {
    if (!live()) return;
    // une coupure du réseau : même fichier, une seconde chance
    if (me.o && /CONNECTION/.test(why(e)) && !me.cut) { me.cut = true; load({ at: now() || q.at, audio: me.o.audioOn }, me.o.effort); }
    // la télé refuse le fichier tel quel : le Mac le convertit, un peu, puis complètement
    else if (me.o && me.o.effort < 2) load({ at: now() || q.at, audio: me.o.audioOn }, me.o.effort + 1);
    else fail(`La télé n'arrive pas à lire cette vidéo (${why(e)}).`);
  };
  // ani-cli et les torrents mettent parfois une minute à répondre
  if (me.file.indexOf("flux~") === 0) note("Recherche de la vidéo…");
  call<TvOpen>("ouvrir", { item: me.item.id, file: me.file, at: q.at, audio: q.audio, effort }, 150000).then((o) => {
    if (!live()) return;
    note("");
    const first = !me.o;
    me.o = o;
    me.total = o.duration || me.total;
    me.at = o.at;
    if (first && !me.given) { pickSub(o.subOn); if (o.search === "auto") search(false); }
    try {
      const a = av();
      a.open(address(o.url));
      a.setListener({
        onbufferingstart: () => { if (live()) busy(true); },
        onbufferingcomplete: () => { if (live()) { me.since = Date.now(); busy(false); } },
        oncurrentplaytime: ((ms: number) => { if (live() && !me.moving) { me.at = ms / 1000; me.since = Date.now(); } }) as never,
        onstreamcompleted: () => { if (live()) finish(); },
        onerror: ((e: unknown) => { if (!live()) return; if (me.total && me.at > me.total * 0.97) finish(); else lost(e); }) as never,
      });
      a.setDisplayRect(0, 0, 1920, 1080);
      quiet(() => a.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX"));
      a.prepareAsync(() => {
        if (!live()) return;
        me.total = me.total || a.getDuration() / 1000;
        const go = () => {
          if (!live()) return;
          me.ready = true;
          me.since = Date.now();
          quiet(() => a.setSilentSubtitle(true)); // les sous-titres sont dessinés par l'app, comme sur le Mac
          if (!o.effort && o.audioOn) voice(o.audioOn);
          if (!me.paused) a.play();
          busy(false);
          tell(state());
          wake();
        };
        if (o.at > 1) a.seekTo(Math.round(o.at * 1000), go, go); else go();
      }, lost);
    } catch (e) { lost(e); }
  }, (e: Error) => { if (live()) fail(e.message); });
}
/** La n-ième piste son du fichier, dans l'ordre où la télé les compte. */
function voice(n: number) {
  quiet(() => { const l = av().getTotalTrackInfo(); let k = 0; for (const t of l) if (t.type === "AUDIO" && k++ === n) { av().setSelectTrack("AUDIO", t.index); return; } });
}
function halt() {
  quiet(() => av().stop());
  quiet(() => av().close());
}
/** Quitte le lecteur. */
export function leave(error?: string) {
  if (!p) return;
  const last = state(true, error);
  halt();
  tell(last);
  p = null;
  menu = "";
  clearInterval(tick);
  tick = 0;
  clearTimeout(idle);
  clearTimeout(aimed);
  awake(false);
  document.documentElement.className = document.body.className = "";
  if (ui.root && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
  done(last);
}
function finish() {
  p!.at = p!.total || p!.at;
  p!.aim = null;
  const next = after(p!.item, p!.file);
  if (!next) { leave(); return; }
  tell(state(true));
  skip(next);
}
function skip(file: string) { start(ui.root.parentNode as HTMLElement, lib, p!.item, file, {}, done); }
/** La télé passe sur une autre source, puis revient. */
export function hide(away: boolean) {
  if (!p || !p.o || !p.ready) return;
  const me = p;
  if (away) { tell(state()); quiet(() => av().suspend()); }
  else try { av().restore(address(me.o!.url), Math.round(me.at * 1000)); me.since = Date.now(); if (me.paused) av().pause(); } catch (e) { load({ at: me.at, audio: me.o!.audioOn }, me.o!.effort); }
}

// ---------- commandes ----------
export function toggle(on?: boolean) {
  if (!p || !p.ready) return;
  const pause = on === undefined ? !p.paused : !on;
  if (pause === p.paused) return;
  p.at = now();
  p.since = Date.now();
  p.paused = pause;
  quiet(() => (pause ? av().pause() : av().play()));
  awake(!pause);
  tell(state());
  wake();
}
export function aim(t: number) {
  if (!p || !p.o) return;
  p.aim = Math.max(0, Math.min(t, (p.total || t) - 2));
  clearTimeout(aimed);
  // on attend la fin des appuis : la télé n'accepte qu'un saut à la fois
  aimed = window.setTimeout(jump, 420);
  wake();
}
function jump() {
  const me = p;
  if (!me || me.aim === null) return;
  if (!me.ready || me.moving) { aimed = window.setTimeout(jump, 200); return; }
  const to = me.aim, mine = me.turn;
  me.moving = true;
  busy(true);
  const end = () => {
    if (p !== me || me.turn !== mine) return;
    me.moving = false;
    me.at = to;
    me.since = Date.now();
    if (me.aim === to) me.aim = null; else jump();
    // pause ou lecture demandée pendant le saut : la télé l'avait refusée
    if (!me.moving) quiet(() => (me.paused ? av().pause() : av().play()));
    busy(false);
    tell(state());
  };
  try { av().seekTo(Math.round(to * 1000), end, end); } catch (e) { end(); }
}
export const step = (d: number) => aim(now() + d);

// ---------- sous-titres ----------
export function giveCues(cues: TvCue[], name: string) {
  if (!p) return;
  p.cues = cues;
  p.given = cues.length ? name || "Depuis le Mac" : "";
  p.sub = p.given ? "mac" : "";
}
function pickSub(id: string) {
  const me = p!;
  if (me.sub === "mac" && id !== "mac") me.given = "";
  me.sub = id;
  me.cues = [];
  if (!id) return;
  // les sous-titres rangés dans un gros fichier mettent un moment à sortir
  note("Chargement des sous-titres…");
  call<TvCue[]>("titres", { item: me.item.id, file: me.file, sub: id }, 180000).then((c) => { if (p === me && me.sub === id) { me.cues = c; note(""); } }, (e: Error) => { if (p === me && me.sub === id) { me.sub = ""; note(e.message, 5000); } });
}
function search(asked: boolean) {
  const me = p!;
  if (asked) note("Recherche sur OpenSubtitles…");
  call<{ id: string; name: string } | null>("chercher", { item: me.item.id, file: me.file, asked }, 60000).then((r) => {
    if (p !== me) return;
    if (!r) { if (asked) note("Aucun sous-titre sûr pour cette vidéo.", 5000); return; }
    let had = false;
    for (const x of me.extra) if (x.id === r.id) had = true;
    if (!had) me.extra.push(r);
    // trouvés tout seuls : ils remplacent ceux d'ani-cli, pas un choix fait entre-temps
    if (asked || !me.sub || me.sub === "remote") pickSub(r.id);
  }, (e: Error) => { if (p === me && asked) note(e.message, 5000); });
}

// ---------- écran ----------
let noted = 0;
function note(text: string, ms?: number) {
  clearTimeout(noted);
  ui.note.textContent = text;
  ui.note.className = text ? "note on" : "note";
  if (ms) noted = window.setTimeout(() => note(""), ms);
}
function busy(on: boolean) { ui.root.classList.toggle("wait", on); }
function fail(text: string) {
  note("");
  busy(false);
  empty(ui.oops);
  ui.oops.appendChild(h("p", null, text));
  const b = h("button", { class: "primary", "data-f": true, "data-first": true, tabindex: -1, onclick: () => leave(text) }, "Fermer");
  ui.oops.appendChild(b);
  ui.oops.setAttribute("data-layer", "");
  ui.oops.style.display = "block";
  focus(b);
}
const key = (name: Parameters<typeof icon>[0], text: string, act: () => void, extra?: { [k: string]: unknown }) => h("button", Object.assign({ class: "key", "data-f": true, tabindex: -1, "aria-label": text, onclick: act }, extra), icon(name, 40, name === "lire" || name === "pause"));

function draw(root: HTMLElement) {
  const me = p!, next = after(me.item, me.file);
  if (ui.root && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
  shownCue = "";
  menu = "";
  ui.play = key("pause", "Pause", () => toggle(), { "data-first": true, class: "key play" });
  ui.cur = h("span", null, clock(me.at));
  ui.left = h("span", null, "");
  ui.fill = h("i", null);
  ui.knob = h("b", null);
  ui.menu = h("div", { class: "menu-list" });
  ui.subs = h("div", { class: `subs ${kept("taille") || "normal"}` });
  ui.note = h("p", { class: "note" });
  ui.oops = h("div", { class: "oops" });
  const small = label(me.item, me.file);
  ui.root = h("div", { class: "player", "data-layer": true },
    h("div", { class: "r-top" }, h("b", null, me.item.title), small ? h("small", null, small) : null),
    ui.subs, ui.note, h("div", { class: "spin" }),
    h("div", { class: "r-bot" },
      h("div", { class: "ctl" },
        h("div", { class: "side-l" }, next ? key("suivant", "Suivant", () => { tell(state(true)); skip(next); }) : null),
        h("div", { class: "mid" }, key("recule", "Reculer de 10 secondes", () => step(-10)), ui.play, key("avance", "Avancer de 10 secondes", () => step(10))),
        h("div", { class: "side-r" }, key("langue", "Langue", () => open("audio")), key("titres", "Sous-titres", () => open("sub")))),
      h("div", { class: "seek" }, ui.cur, h("div", { class: "track" }, ui.fill, ui.knob), ui.left),
      ui.menu),
    ui.oops);
  root.appendChild(ui.root);
  focus(ui.play);
  wake();
}
/** Montre les commandes un moment. */
export function wake() {
  if (!p) return;
  ui.root.classList.remove("idle");
  clearTimeout(idle);
  if (p.ready && !p.paused && !menu) idle = window.setTimeout(() => { if (p && !p.paused && !menu && p.aim === null) ui.root.classList.add("idle"); }, 4000);
}
const asleep = () => ui.root.classList.contains("idle");

function open(which: string) {
  const me = p!, o = me.o;
  if (!o) return;
  menu = which;
  empty(ui.menu);
  const row = (text: string, on: boolean, act: () => void, first?: boolean) => h("button", { "data-f": true, "data-first": first, tabindex: -1, "aria-pressed": on ? "true" : "false", onclick: act }, h("span", { class: "tick" }, on ? icon("coche", 28) : null), text);
  const rows: HTMLElement[] = [];
  if (which === "audio") {
    o.audio.forEach((t, n) => rows.push(row(t.name, n === o.audioOn, () => {
      close();
      if (n === o.audioOn) return;
      // déjà dans le fichier que lit la télé : on change sans rien rouvrir
      if (!o.effort && t.plain) { o.audioOn = n; voice(n); } else load({ at: now(), audio: n }, 0);
    }, n === o.audioOn)));
    if (!rows.length) rows.push(row("Pas de piste son", false, close, true));
  } else if (which === "size") {
    const at = kept("taille") || "normal";
    for (const k in SIZES) rows.push(row(SIZES[k], k === at, () => { keep("taille", k); ui.subs.className = `subs ${k}`; close(); }, k === at));
  } else {
    rows.push(row("Aucun", !me.sub, () => { close(); pickSub(""); note(""); }, !me.sub));
    if (me.given) rows.push(row(me.given, me.sub === "mac", close, me.sub === "mac"));
    for (const s of o.subs.concat(me.extra)) rows.push(row(s.name, s.id === me.sub, () => { close(); if (s.id !== me.sub) pickSub(s.id); }, s.id === me.sub));
    rows.push(h("hr", null));
    if (o.search) rows.push(row("Chercher sur OpenSubtitles", false, () => { close(); search(true); }));
    rows.push(row("Taille des sous-titres", false, () => open("size")));
  }
  ui.menu.appendChild(h("h3", null, which === "audio" ? "Langue" : which === "size" ? "Taille des sous-titres" : "Sous-titres"));
  const box = h("div", { class: "view y" }, h("div", { class: "roll" }, rows));
  ui.menu.appendChild(box);
  ui.menu.className = "menu-list on";
  ui.menu.setAttribute("data-layer", "");
  wake();
  focus(entry(ui.menu));
}
function close() {
  const was = menu;
  menu = "";
  ui.menu.className = "menu-list";
  ui.menu.removeAttribute("data-layer");
  const l = ui.root.querySelectorAll(".side-r .key");
  focus((was === "audio" ? l[0] : l[1]) as HTMLElement);
  wake();
}

/** Dix fois par seconde : l'heure, la barre et la réplique. Rien n'est redessiné sans changement. */
function beat() {
  if (!p) return;
  const t = now(), total = p.total;
  if (!asleep()) {
    const c = clock(t), l = total ? `-${clock(total - t)}` : "";
    if (ui.cur.textContent !== c) { ui.cur.textContent = c; ui.left.textContent = l; const k = total ? Math.min(1, t / total) : 0; ui.fill.style.transform = `scaleX(${k})`; ui.knob.style.left = `${k * 100}%`; }
    const want = p.paused ? "lire" : "pause";
    if (ui.play.getAttribute("data-i") !== want) { ui.play.setAttribute("data-i", want); ui.play.setAttribute("aria-label", p.paused ? "Lecture" : "Pause"); empty(ui.play); ui.play.appendChild(icon(want, 48, true)); }
  }
  let text = "";
  if (p.aim === null) for (const c of p.cues) { if (c.start > t) break; if (c.end > t) text += (text ? "\u0000" : "") + c.text; }
  if (text !== shownCue) {
    shownCue = text;
    empty(ui.subs);
    if (text) for (const line of text.split("\u0000")) ui.subs.appendChild(h("p", null, line));
  }
  if (Date.now() - told > 2500 && p.ready && !p.moving && !document.hidden) tell(state());
}

/** Une touche dans le lecteur. Rend vrai si elle est prise en charge ici. */
export function press(k: string, move: () => boolean): boolean {
  if (!p) return false;
  if (k === "back") {
    if (menu === "size") open("sub"); else if (menu) close(); else if (ui.oops.style.display === "block") leave(); else if (!asleep() && !p.paused && p.ready) { ui.root.classList.add("idle"); } else leave();
    return true;
  }
  if (ui.oops.style.display === "block") return false;
  if (k === "playpause") { toggle(); return true; }
  if (k === "play") { toggle(true); return true; }
  if (k === "pause") { toggle(false); return true; }
  if (k === "stop") { leave(); return true; }
  if (k === "forward") { step(30); return true; }
  if (k === "rewind") { step(-30); return true; }
  if (k === "next") { const n = after(p.item, p.file); if (n) { tell(state(true)); skip(n); } return true; }
  if (menu) { wake(); if (k !== "ok") move(); return k !== "ok"; }
  // commandes cachées : gauche et droite avancent dans le film, le reste les fait revenir
  const hidden = asleep();
  wake();
  if (hidden) {
    focus(ui.play);
    if (k === "left") step(-10); else if (k === "right") step(10); else if (k === "ok") toggle();
    return true;
  }
  if (k === "up") { ui.root.classList.add("idle"); return true; }
  if (k !== "ok") { move(); return true; }
  return false;
}
