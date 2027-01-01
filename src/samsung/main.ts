// L'app Millemedia de la télé : les mêmes écrans que sur le Mac, conduits avec les flèches, OK et Retour.
import { CHOICE, type TvFile, type TvItem, type TvLibrary, type TvOrder, type TvStream } from "../shared/tv.ts";
import { call, address, find, kept, known, link, listen, tryAddress, type Oops } from "./mac.ts";
import { empty, entry, focus, h, icon, layer, move, roll, shown, type Way } from "./dom.ts";
import { aim, clock, giveCues, hide, leave, playing, press, start, toggle, type Wanted } from "./player.ts";

declare const tizen: { tvinputdevice: { registerKey(k: string): void }; application: { getCurrentApplication(): { exit(): void } }; systeminfo: { getCapability(k: string): string } };
type View = "accueil" | "film" | "serie" | "anime";
const VIEWS: { id: View; label: string; one: string; many: string }[] = [
  { id: "accueil", label: "Accueil", one: "", many: "" }, { id: "film", label: "Films", one: "film", many: "films" },
  { id: "serie", label: "Séries", one: "série", many: "séries" }, { id: "anime", label: "Anime", one: "anime", many: "anime" },
];
const FILTERS: { [k: string]: string } = { tout: "Tout", voir: "À voir", cours: "En cours", favoris: "Favoris" };
const app = document.getElementById("app")!;
let lib: TvLibrary | null = null, view: View = "accueil", filter = "tout", openId = "", from = "", stale = false;

const item = (id: string): TvItem | null => { for (const i of lib!.items) if (i.id === id) return i; return null; };
const file = (i: TvItem): TvFile => { for (const f of i.files) if (f.id === i.next) return f; return i.files[0]; };
/** Rien sur le Mac pour ce titre : il se regarde en streaming. */
const online = (i: TvItem) => i.files[0].id === i.flux.id;
const begun = (f: TvFile) => Boolean(f.at && f.at > 5 && !f.done);

// ---------- pièces communes ----------
const btn = (cls: string, k: string, act: () => void, ...kids: Parameters<typeof h>[2][]) => h("button", { class: cls, "data-f": true, "data-k": k, tabindex: -1, onclick: act }, kids);
function cover(i: TvItem) {
  let n = 0;
  for (let c = 0; c < i.title.length; c++) n = (n * 31 + i.title.charCodeAt(c)) % 360;
  return h("span", { class: "cover", style: `background-color:hsl(${n},24%,34%)` }, i.cover
    ? h("img", { alt: "", "data-src": address(`${lib!.base}/pochette/${encodeURIComponent(i.cover)}`), onerror: (e: Event) => { const g = e.target as HTMLElement; if (g.parentNode) { g.parentNode.appendChild(h("span", { class: "cover-text" }, i.title)); g.parentNode.removeChild(g); } } })
    : h("span", { class: "cover-text" }, i.title));
}
const bar = (k: number) => h("span", { class: "bar" }, h("i", { style: `width:${Math.round(k * 100)}%` }));
function stars(r: number, size: number) {
  const row = () => { const l: HTMLElement[] = []; for (let n = 0; n < 5; n++) l.push(icon("etoile", size, true)); return l; };
  return h("span", { class: "stars" }, h("span", null, row()), h("span", { class: "on", style: `width:${r * 10}%` }, row()));
}
const card = (i: TvItem, zone: string) => btn("card", `${zone}:${i.id}`, () => show(i.id),
  h("span", { class: "card-art" }, cover(i), i.fav ? h("span", { class: "fav" }, icon("coeur", 22, true)) : null, i.part > 0 && i.part < 1 ? bar(i.part) : null),
  h("b", null, i.title), i.year || i.by ? h("small", null, i.year || i.by) : null, i.rating ? stars(i.rating, 20) : null);
const under = (i: TvItem) => { const f = file(i), t = []; if (i.files.length > 1 || (online(i) && f.label)) t.push(f.label); if (begun(f) && f.total) t.push(`encore ${Math.max(1, Math.round((f.total - f.at!) / 60))} min`); return t.join(", ") || i.year || ""; };

// ---------- écrans ----------
const pill = (v: (typeof VIEWS)[number]) => h("button", { "data-f": true, "data-k": `menu:${v.id}`, "data-first": v.id === view, tabindex: -1, "aria-current": v.id === view ? "page" : null, onclick: () => go(v.id) }, icon(v.id, 36), v.label);
function side() { const l: HTMLElement[] = []; for (const v of VIEWS) l.push(pill(v)); return h("nav", { class: "side", "data-zone": "menu" }, l); }

function home() {
  const all = lib!.items, on: TvItem[] = [], ready: TvItem[] = [], stream: TvItem[] = [], fav: TvItem[] = [];
  for (const i of all) { if (begun(file(i)) || (i.status === "encours" && i.used)) on.push(i); else if (i.status !== "termine" && i.status !== "abandonne") (online(i) ? stream : ready).push(i); if (i.fav) fav.push(i); }
  on.sort((a, b) => (a.used < b.used ? 1 : -1));
  const recent = all.slice().sort((a, b) => (a.added < b.added ? 1 : -1)), first = on[0], now = new Date();
  const strip = (title: string, l: TvItem[], k: string) => {
    if (!l.length) return null;
    const cards: HTMLElement[] = [];
    for (const i of l.slice(0, 20)) cards.push(card(i, k));
    return h("section", { "data-zone": k }, h("h2", null, title), roll("x", { class: "strip" }, cards));
  };
  const lines: HTMLElement[] = [];
  for (const i of on.slice(1, 9)) lines.push(btn("line", `ligne:${i.id}`, () => show(i.id), h("span", { class: "tile" }, cover(i)), h("span", { class: "txt" }, h("b", null, i.title), h("small", null, under(i)), bar(i.part))));
  return h("div", { class: "duo" },
    h("div", { class: "pane left", "data-zone": "gauche" }, roll("y", null,
      h("div", { class: "head" }, h("h1", null, h("span", null, now.toLocaleDateString("fr", { weekday: "long" })), h("br", null), now.toLocaleDateString("fr", { day: "numeric", month: "long" })),
        h("p", null, on.length ? `${on.length} en cours` : "Rien en cours")),
      lines.length ? h("section", null, h("h2", null, "En cours"), lines) : null)),
    h("div", { class: "pane right" }, roll("y", null,
      first ? h("section", { class: "resume", "data-zone": "reprise" }, first.cover ? h("img", { class: "resume-bg", alt: "", src: address(`${lib!.base}/pochette/${encodeURIComponent(first.cover)}/flou`) }) : null, h("span", { class: "resume-voile" }), h("span", { class: "resume-art" }, cover(first)),
        h("div", { class: "resume-txt" }, h("h2", null, first.title), h("p", null, under(first)), bar(first.part),
          h("div", { class: "row" }, h("button", { class: "primary", "data-f": true, "data-first": true, "data-k": "reprendre", tabindex: -1, onclick: () => watch(first, first.next, {}) }, icon("lire", 30, true), begun(file(first)) ? "Reprendre" : "Regarder"), btn("", `fiche:${first.id}`, () => show(first.id), "Voir la fiche")))) : null,
      strip("Prêts à regarder", ready, "prets"), strip("En streaming", stream, "flux"), strip("Ajoutés récemment", recent, "recents"), strip("Favoris", fav, "favoris"),
      all.length ? null : h("div", { class: "empty" }, h("h1", null, "Rien à regarder"), h("p", null, "Ajoute des films, des séries et des anime sur ton Mac : ils arriveront ici.")))));
}

function shelf() {
  let v = VIEWS[0];
  for (const x of VIEWS) if (x.id === view) v = x;
  const l: TvItem[] = [];
  for (const i of lib!.items) if (i.kind === view && (filter === "tout" || (filter === "favoris" ? i.fav : filter === "voir" ? i.status === "envie" : i.status === "encours"))) l.push(i);
  l.sort((a, b) => a.title.localeCompare(b.title, "fr"));
  const tabs: HTMLElement[] = [], cards: HTMLElement[] = [];
  for (const k in FILTERS) tabs.push(h("button", { "data-f": true, "data-first": k === filter, "data-k": `filtre:${k}`, tabindex: -1, "aria-pressed": k === filter ? "true" : "false", onclick: () => { filter = k; render(`filtre:${k}`); } }, FILTERS[k]));
  for (const i of l) cards.push(card(i, "grille"));
  return h("div", { class: "pane page" }, roll("y", null,
    h("div", { class: "head" }, h("h1", null, `${l.length} `, h("span", null, l.length > 1 ? v.many : v.one)), h("div", { class: "tabs", "data-zone": "filtres" }, tabs)),
    cards.length ? h("div", { class: "grid", "data-zone": "grille" }, cards) : h("p", { class: "none" }, filter === "tout" ? "Rien ici. Ajoute des titres sur ton Mac." : "Rien dans cette liste.")));
}

function sheet(i: TvItem) {
  const f = file(i), many = i.files.length > 1, seasons: { [k: string]: boolean } = {};
  let count = 0;
  for (const x of i.files) { const s = String(x.season || ""); if (!seasons[s]) { seasons[s] = true; count++; } }
  const rows: HTMLElement[] = [];
  let last: string | null = null;
  if (many) for (const x of i.files) {
    const s = String(x.season || "");
    if (count > 1 && s !== last) rows.push(h("h3", null, s ? `Saison ${s}` : "Autres"));
    last = s;
    rows.push(h("button", { class: "ep", "data-f": true, "data-first": x.id === i.next, "data-k": `ep:${x.id}`, tabindex: -1, onclick: () => watch(i, x.id, {}) },
      x.done ? h("span", { class: "ok" }, icon("coche", 28)) : h("span", { class: "dot" }), h("span", { class: "txt" }, h("b", null, x.label), begun(x) && x.total ? bar(x.at! / x.total) : null), begun(x) && x.total ? h("small", null, `encore ${Math.max(1, Math.round((x.total - x.at!) / 60))} min`) : null));
  }
  const what = begun(f) ? "Reprendre" : "Regarder";
  return h("aside", { class: "panel" }, roll("y", null,
    h("div", { class: "hero" }, h("div", { class: "hero-art" }, cover(i)), h("div", { class: "hero-txt" }, h("h1", null, i.title), h("p", null, [i.by, i.year].filter(Boolean).join(", ")), i.rating ? stars(i.rating, 32) : null)),
    h("div", { class: "acts", "data-zone": "actions" },
      h("button", { class: "primary", "data-f": true, "data-first": true, "data-k": "regarder", tabindex: -1, onclick: () => watch(i, f.id, {}) }, icon("lire", 30, true), h("span", null, many || (online(i) && f.label) ? `${what} ${f.label}` : begun(f) ? `Reprendre à ${clock(f.at!)}` : online(i) ? `${what} en streaming` : what)),
      begun(f) ? btn("", "debut", () => watch(i, f.id, { at: 0 }), "Depuis le début") : null,
      online(i) ? null : btn("", "flux", () => watch(i, i.flux.id, {}), h("span", null, `Streaming ${i.flux.label}`))),
    i.text ? h("section", null, h("h2", null, "Résumé"), h("p", { class: "synopsis" }, i.text)) : null,
    many ? h("section", { "data-zone": "episodes" }, h("h2", null, "Épisodes"), rows) : null));
}

const byKey = (k: string): HTMLElement | null => { const l = app.querySelectorAll("[data-k]"); for (let n = 0; n < l.length; n++) if (l[n].getAttribute("data-k") === k) return l[n] as HTMLElement; return null; };
/** Redessine tout, et remet le choix où il était. */
function render(want?: string) {
  if (!lib) return;
  const a = document.activeElement, k = want || (a && a.getAttribute("data-k")) || "";
  document.documentElement.setAttribute("data-palette", lib.look.palette);
  document.documentElement.setAttribute("data-cf-theme", lib.look.theme);
  const i = openId ? item(openId) : null;
  if (!i) openId = "";
  empty(app);
  const main = view === "accueil" ? home() : shelf();
  app.appendChild(h("div", { class: "app" }, side(), h("main", null, main), i ? sheet(i) : null));
  focus(byKey(k) || (i ? entry(app.querySelector(".panel")!) : entry(main) || entry(app)));
  shown();
}
function go(v: View) { openId = ""; if (v !== view) filter = "tout"; view = v; render(`menu:${v}`); const m = app.querySelector("main"); if (m) { const e = entry(m.querySelector(".grid") || m); if (e) focus(e); } }
function show(id: string) { const a = document.activeElement; if (!openId) from = (a && a.getAttribute("data-k")) || ""; openId = id; render("regarder"); }
function shut() { openId = ""; render(from); }

/** La liste Torrentio, rangée par qualité comme sur le Mac. */
function choose(i: TvItem, want: Wanted) {
  const was = (document.activeElement && document.activeElement.getAttribute("data-k")) || "";
  let d: HTMLElement;
  const shutBox = () => { if (d.parentNode) d.parentNode.removeChild(d); };
  const stop = () => { shutBox(); focus(byKey(was) || entry(app)); };
  const close = (k: string) => btn(k, "rester", stop, "Fermer");
  const about = [i.title, i.flux.label].filter(Boolean).join(", ");
  d = dialog("Recherche des flux…", about, [close("primary")]);
  const mine = d, swap = (title: string, text: string, acts: HTMLElement[]) => { shutBox(); d = dialog(title, text, acts); };
  call<TvStream[]>("flux", { item: i.id }, 60000).then((l) => {
    if (!mine.parentNode) return;
    if (!l.length) { swap("Aucun flux disponible", about, [close("primary")]); return; }
    swap("Streaming", about, [close("")]);
    const rows: HTMLElement[] = [], by: { [q: string]: TvStream[] } = {}, order: string[] = [];
    for (const s of l) { if (!by[s.quality]) { by[s.quality] = []; order.push(s.quality); } by[s.quality].push(s); }
    for (const q of order) {
      rows.push(h("h3", null, q));
      for (const s of by[q]) rows.push(btn("ep", `choix:${s.id}`, () => { stop(); watch(i, s.id, want); }, h("span", { class: "txt" }, h("b", null, s.langs || "Langue non précisée"), s.note ? h("small", null, s.note) : null)));
    }
    const box = d.querySelector(".fenetre")!;
    box.classList.add("flux");
    box.insertBefore(roll("y", null, rows), box.querySelector("footer"));
    focus(rows[1]);
    shown();
  }, (e: Error) => { if (mine.parentNode) swap("Streaming impossible", e.message, [close("primary")]); });
}

function watch(i: TvItem, f: string, want: Wanted) {
  if (f === CHOICE) { choose(i, want); return; }
  const a = document.activeElement, back = playing() ? "" : (a && a.getAttribute("data-k")) || "";
  start(document.body, lib!, i, f, want, () => {
    render(back);
    reload();
  });
}

// ---------- fenêtres ----------
function dialog(title: string, text: string, acts: HTMLElement[]) {
  const d = h("div", { class: "voile", "data-layer": true }, h("div", { class: "fenetre" }, h("h2", null, title), text ? h("p", null, text) : null, h("footer", null, acts)));
  app.appendChild(d);
  focus(entry(d));
  return d;
}
function quit() {
  const was = document.activeElement as HTMLElement;
  const d = dialog("Quitter Millemedia ?", "", [btn("primary", "", () => { try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* hors d'une télé */ } }, "Quitter"), btn("", "rester", () => { app.removeChild(d); focus(was); }, "Rester")]);
}

// ---------- liaison avec le Mac ----------
function screen(title: string, text: string, ...more: Parameters<typeof h>[2][]) {
  if (playing()) return;
  empty(app);
  app.appendChild(h("div", { class: "accueil", "data-layer": true }, h("img", { class: "logo", src: "icon.png", alt: "" }), h("h1", null, title), h("p", null, text), more));
  focus(entry(app));
}
const turning = () => h("div", { class: "spin" });
let round = 0, retry = 0;
function lost(e: Error) {
  screen("Mac introuvable", `${e.message} Sur le Mac : Réglages, Comptes, Télé Samsung.`, h("div", { class: "row" }, btn("primary", "encore", connect, "Réessayer"), btn("", "adresse", typed, "Taper l'adresse")));
}
function connect() {
  const mine = ++round;
  screen("Recherche de ton Mac", "Ouvre Millemedia sur le Mac, sur le même réseau que la télé.", turning());
  find().then(() => { if (mine === round) load(); }, (e: Error) => { if (mine === round) lost(e); });
}
function typed() {
  round++;
  const box = h("input", { "data-f": true, "data-first": true, "data-k": "champ", type: "text", placeholder: "192.168.1.20", value: kept("mac").split(":")[0], "aria-label": "Adresse du Mac" }) as HTMLInputElement, oops = h("p", { class: "error" });
  const send = () => { oops.textContent = "Connexion…"; tryAddress(box.value).then(load, (e: Error) => { oops.textContent = e.message || "Ce n'est pas l'adresse de Millemedia."; }); };
  screen("Adresse du Mac", "Elle est affichée sur le Mac : Réglages, Comptes, Télé Samsung.", box, h("div", { class: "row" }, btn("primary", "relier", send, "Se connecter"), btn("", "retour", connect, "Chercher tout seul")), oops);
}
function pair() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0], code = String(1000 + (n % 9000)), mine = ++round;
  let name = "Télé Samsung";
  try { name = tizen.systeminfo.getCapability("http://tizen.org/system/model_name") || name; } catch (e) { /* nom inconnu */ }
  screen("Relie ta télé", "Vérifie que ce code s'affiche sur ton Mac, puis accepte là-bas.", h("p", { class: "code-tv" }, code), turning());
  link(name, code).then((yes) => {
    if (mine !== round) return;
    if (yes) load(); else screen("Demande refusée", "La télé n'a pas été acceptée sur le Mac.", h("div", { class: "row" }, btn("primary", "encore", () => setTimeout(pair, 0), "Redemander")));
  }, (e: Error) => { if (mine === round) lost(e); });
}
function load() {
  call<TvLibrary>("bibliotheque").then((l) => { lib = l; listen(l, order, cut); render(); }, (e: Oops) => { if (e.refused) pair(); else lost(e); });
}
function reload() {
  if (playing()) { stale = true; return; }
  stale = false;
  call<TvLibrary>("bibliotheque").then((l) => {
    const moved = !lib || l.base !== lib.base;
    lib = l;
    if (moved) listen(l, order, cut);
    if (playing()) stale = true; else if (!layer().classList.contains("voile")) render();
  }, () => {});
}
/** La ligne est coupée : le Mac dort ou l'app s'est fermée. On retente sans rien demander, et sans toucher au film en cours. */
function cut() {
  const mine = ++round;
  clearTimeout(retry);
  const again = () => {
    if (mine !== round) return;
    screen("Ton Mac ne répond plus", "Réveille-le et rouvre Millemedia : la télé se reconnecte toute seule.", turning());
    find().then(() => call<TvLibrary>("bibliotheque")).then((l) => { if (mine !== round) return; lib = l; listen(l, order, cut); if (playing()) stale = true; else render(); },
      (e) => { if (mine !== round) return; if (e.refused && !playing()) pair(); else retry = window.setTimeout(again, 3000); });
  };
  retry = window.setTimeout(again, 1500);
}
function order(o: TvOrder) {
  if (o.a === "lire") { const i = item(o.item); if (i) { if (document.querySelector(".voile")) render(); watch(i, o.file, { at: o.at, audio: o.audio, cues: o.cues, name: o.name }); } else reload(); }
  else if (o.a === "relire") reload();
  else if (o.a === "titres") giveCues(o.cues, o.name);
  else if (o.a === "aller") aim(o.at);
  else if (o.a === "stop") leave();
  else toggle(o.a === "play");
}

// ---------- télécommande ----------
const KEYS: { [k: number]: string } = { 37: "left", 38: "up", 39: "right", 40: "down", 13: "ok", 27: "back", 10009: "back", 415: "play", 19: "pause", 10252: "playpause", 413: "stop", 417: "forward", 412: "rewind", 10233: "next" };
for (const k of ["MediaPlay", "MediaPause", "MediaPlayPause", "MediaStop", "MediaFastForward", "MediaRewind", "MediaTrackNext"]) try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* touche absente de cette télécommande */ }
document.addEventListener("keydown", (e) => {
  const field = document.activeElement as HTMLElement, typing = field && field.tagName === "INPUT";
  // le clavier de la télé se ferme : on passe au bouton
  if (typing && (e.keyCode === 65376 || e.keyCode === 65385 || e.keyCode === 13)) { e.preventDefault(); focus(byKey("relier")); return; }
  const k = KEYS[e.keyCode];
  if (!k) return;
  if (typing && (k === "left" || k === "right")) return;
  const way = k as Way, arrow = k === "left" || k === "right" || k === "up" || k === "down";
  if (k !== "ok") e.preventDefault();
  if (playing()) { if (press(k, () => move(way))) e.preventDefault(); else if (k === "ok") { e.preventDefault(); if (!e.repeat) field.click(); } return; }
  if (arrow) { move(way); return; }
  if (k === "ok") { e.preventDefault(); if (!e.repeat && field.hasAttribute("data-f")) field.click(); return; }
  if ((k === "play" || k === "playpause") && lib && openId) { const i = item(openId); if (i) watch(i, i.next, {}); return; }
  if (k !== "back") return;
  // Retour remonte d'un cran : fenêtre, fiche, menu, accueil, puis la sortie
  const box = document.querySelector(".voile");
  if (box) { const r = byKey("rester"); if (r) r.click(); }
  else if (!lib || document.querySelector(".accueil")) quit();
  else if (openId) shut();
  else if (!field.closest(".side")) focus(byKey(`menu:${view}`));
  else if (view !== "accueil") go("accueil");
  else quit();
});
document.addEventListener("visibilitychange", () => { hide(document.hidden); if (!document.hidden && lib && (stale || !playing())) reload(); });
window.addEventListener("beforeunload", () => leave());

if (known()) load0(); else connect();
function load0() { screen("Millemedia", "Connexion à ton Mac…", turning()); const mine = ++round; find().then(() => { if (mine === round) load(); }, (e: Error) => { if (mine === round) lost(e); }); }
