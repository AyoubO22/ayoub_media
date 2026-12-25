// Relie Folio à Ayoub Media : un livre à la fois, lu là où il est rangé, à la page connue de la bibliothèque.
import { pageOf, pagesAt, fromOf, spreadOf } from '../leaves.js';
import * as store from '../store.js';
import { MOTS, traduire } from './mots.js';

const q = new URLSearchParams(location.search);
const ref = q.get('ref');
const say = (type, more = {}) => parent.postMessage({ folio: type, ...more }, location.origin);

// store.js passe par ici (voir scripts/folio.mjs) : le fichier de l'utilisateur n'est jamais recopié
let blob = null;
globalThis.ayoub = {
  ref,
  file: () => (blob ||= fetch(q.get('src')).then(async (r) => {
    if (!r.ok) throw new Error(await r.text());
    return r.blob();
  }).catch((e) => { blob = null; throw e; })),
};
try {
  if (localStorage.getItem('folio.theme') === null) localStorage.setItem('folio.theme', q.get('sombre') ? 'dark' : 'light');
} catch {}

export function forget() {}

export async function startApp(app) {
  traduire();
  say('alive');
  const title = q.get('title') || '';
  const author = q.get('author') || '';
  const data = await globalThis.ayoub.file();
  let meta = app.metas[0];
  if (meta && meta.size !== data.size) {
    // le fichier a changé depuis : on repart du nouveau, l'ancien et ses annotations restent de côté
    await store.putBook({ ...meta, ref: `${ref}@${meta.size}` });
    meta = null;
    app.metas = [];
  }
  if (!meta) {
    await app.addFiles([new File([data], `${title || 'Livre'}.pdf`, { type: 'application/pdf' })]);
    meta = app.metas[0];
    if (!meta) throw new Error('Ce livre ne peut pas être lu en 3D.');
  }
  if (title && (meta.title !== title || meta.author !== author)) {
    meta.title = title;
    meta.author = author;
    await app.updateMeta(meta, { retexture: true });
  }
  // la page : un numéro, ou une part du livre venue de la lecture classique
  const part = Number(q.get('part'));
  let page = Number(q.get('page')) || (part ? Math.max(1, Math.round(part * meta.pages)) : 0);
  const of = Number(q.get('of'));
  if (of && of !== meta.pages) page = Math.max(1, Math.round((page / of) * meta.pages));
  if (page > 1 && pageOf(fromOf(meta), meta.pages, meta.spread) !== page) {
    meta.spread = spreadOf(fromOf(meta), page);
    delete meta.side;
    delete meta.spot;
    await store.putBook(meta);
  }

  const r = app.reader;
  let last = '';
  let before = 0;
  const where = () => {
    if (!r.isOpen || r.phase !== 'reading') return;
    const { left, right } = pagesAt(r.d.from, meta.pages, r.s);
    const now = pageOf(r.d.from, meta.pages, r.s);
    // (il feuillette parfois jusqu'à sa page : on attend qu'il s'y arrête)
    const still = now === before && !r.fan && !r.flights.length;
    before = now;
    if (!still || last === `${now}`) return;
    last = `${now}`;
    say('page', { page: now, seen: Math.max(left || 0, right || 0), pages: meta.pages });
  };
  setInterval(where, 400);
  let opened = false;
  const closed = app.onReaderClosed.bind(app);
  app.onReaderClosed = async (entry) => {
    const again = Boolean(app.pending); // fermé pour être rouvert dans l'autre sens de lecture
    await closed(entry);
    if (!again) say('closed');
  };
  addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== location.origin) return;
    if (e.data === 'close') { if (r.isOpen) r.close(); else say('closed'); }
    if (e.data === 'plein' || e.data === 'fenetre') document.documentElement.classList.toggle('plein', e.data === 'plein');
  });
  for (const ev of ['pointermove', 'keydown', 'wheel']) addEventListener(ev, () => say('alive'), { passive: true });
  addEventListener('keydown', (e) => {
    if (e.target.matches?.('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === 'f') { e.preventDefault(); say('full'); }
  });
  const classic = document.createElement('button');
  classic.type = 'button';
  classic.className = 'ib';
  classic.id = 'classique';
  classic.title = 'Lecture classique';
  classic.setAttribute('aria-label', 'Lecture classique');
  classic.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/></svg>';
  classic.addEventListener('click', () => { r.saveNow?.(); say('classic'); });
  document.getElementById('settings-btn').before(classic);

  // Agrandi, le haut ou le bas de la page sort de la fenêtre : un bouton ramène la page entière,
  // et un petit pincement involontaire sur le trackpad s'annule tout seul.
  const whole = document.createElement('button');
  whole.type = 'button';
  whole.id = 'page-entiere';
  whole.textContent = 'Voir toute la page';
  whole.hidden = true;
  whole.addEventListener('click', () => r.home());
  document.body.append(whole);
  setInterval(() => { whole.hidden = !(r.isOpen && r.phase === 'reading' && r.zoomed); }, 200);
  let calm = 0;
  addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    clearTimeout(calm);
    calm = setTimeout(() => { if (r.isOpen && r.phase === 'reading' && !r.solo && r.zoomTarget !== 1 && r.zoomTarget < 1.3) r.home(); }, 350);
  }, { passive: true });

  app.openBookById(meta.id);
  const t = setInterval(() => {
    if (!opened && r.isOpen) { opened = true; clearInterval(t); say('open', { pages: meta.pages }); }
  }, 50);
}
addEventListener('error', (e) => say('error', { text: e.message }));
addEventListener('unhandledrejection', (e) => say('error', { text: String(e.reason?.message || e.reason) }));
void MOTS;
