// Everything Folio reads is a PDF. Comics (CBZ, CBR) become one here, a picture a page; e-books (EPUB) are laid out as
// pages by the app itself (App/EpubPrinter.swift), or, when they are only pictures, as a comic.
import { unzip } from '../zip.js';
import { native, call, read, write } from './native.js';

const KIND = /\.(pdf|cbz|cbr|epub)$/i;
const PICTURE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const HIDDEN = /(^|\/)(\.|__MACOSX\/)/;
const WIDE = 1.15; // wider than high by this much: two facing pages in one picture
const NIL = new Date(0); // (the same comic gives the same PDF on every device)

export const isBook = (f) => KIND.test(f.name) || /pdf/i.test(f.type || '');

/** → { file, rtl, title, author, comic }: the book as a PDF, and what is known about it (comic: its first page is its cover). */
export async function asPdf(source) {
  const kind = await kindOf(source);
  if (kind === 'pdf') return { file: source };
  let book;
  if (kind === 'epub') book = await epub(source);
  else if (kind === 'rar') book = await comic(await unrar(source), source.name);
  else if (kind === 'zip') book = await comic(await unzip(source), source.name);
  else throw new Error(`${source.name}: not a book that can be read`);
  return { ...book, print: await printOf(source) };
}

/**
 * What a book that isn't a PDF is known by: its own file, not the PDF made of it, which may come out a little different
 * every time. (Its size, and a hash of a few pieces of it: crypto.subtle isn't there for a page of the app's own.)
 */
async function printOf(f) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  const piece = 1 << 18;
  for (const at of new Set([0, 0.25, 0.5, 0.75, 1].map((k) => Math.floor(k * Math.max(0, f.size - piece)))))
    for (const x of new Uint8Array(await f.slice(at, at + piece).arrayBuffer())) {
      a = Math.imul(a ^ x, 2654435761);
      b = Math.imul(b ^ x, 1597334677);
    }
  return `src${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}:${f.size}`;
}

/** By what is in it, not by its name: many a .cbr is really a ZIP. */
async function kindOf(f) {
  const b = new Uint8Array(await f.slice(0, 1024).arrayBuffer());
  const s = String.fromCharCode(...b);
  if (s.startsWith('Rar!')) return 'rar';
  if (s.startsWith('PK')) return /\.epub$/i.test(f.name) ? 'epub' : 'zip';
  if (s.includes('%PDF-')) return 'pdf';
  return null;
}

async function unrar(file) {
  const { createExtractorFromData } = await import('../../vendor/unrar/index.esm.js');
  const wasm = await fetch(new URL('../../vendor/unrar/js/unrar.wasm', import.meta.url));
  const rar = await createExtractorFromData({ data: await file.arrayBuffer(), wasmBinary: await wasm.arrayBuffer() });
  const out = new Map();
  const wanted = ({ name, flags }) => !flags.directory && (PICTURE.test(name) || /ComicInfo\.xml$/i.test(name));
  for (const { fileHeader, extraction } of rar.extract({ files: wanted }).files) if (extraction) out.set(fileHeader.name.replace(/\\/g, '/'), new Blob([extraction]));
  return out;
}

const xml = (s, type = 'application/xml') => new DOMParser().parseFromString(s, type);
const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const said = (node, name) => (all(node, name)[0]?.textContent || '').trim();

// ------------------------------------------------------------------ comics
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

async function comic(parts, name) {
  const pages = [...parts.keys()].filter((k) => PICTURE.test(k) && !HIDDEN.test(k)).sort(collator.compare);
  if (!pages.length) throw new Error(`${name}: no pictures in it`);
  let rtl = true; // (manga, unless the file says otherwise)
  let title = '';
  let author = '';
  const info = [...parts.keys()].find((k) => /(^|\/)ComicInfo\.xml$/i.test(k));
  if (info) {
    const x = xml(await parts.get(info).text());
    const manga = said(x, 'Manga');
    if (/^no$/i.test(manga)) rtl = false;
    const [series, volume, number] = ['Series', 'Volume', 'Number'].map((k) => said(x, k));
    title = series ? [series, volume || number].filter(Boolean).join(' ') : said(x, 'Title');
    author = said(x, 'Writer');
  }
  return { file: await picturesPdf(pages.map((k) => parts.get(k)), name, rtl), rtl, title, author, comic: true };
}

/** Pictures → a PDF, a page each. Two pages in one picture are taken apart, and lie facing one another. */
export async function picturesPdf(pictures, name, rtl) {
  const { PDFDocument } = await import('../../vendor/pdf-lib/pdf-lib.esm.min.js');
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setCreationDate(NIL);
  pdf.setModificationDate(NIL);
  let last = [595, 842];
  const add = async (jpeg) => {
    const img = await pdf.embedJpg(jpeg);
    last = [595, (595 * img.height) / img.width];
    pdf.addPage(last).drawImage(img, { x: 0, y: 0, width: last[0], height: last[1] });
  };
  let good = 0;
  for (const blob of pictures) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    let bmp;
    try {
      bmp = await createImageBitmap(new Blob([bytes], jpeg ? { type: 'image/jpeg' } : {}));
    } catch {
      pdf.addPage(last); // (one that is damaged: its page stays empty, the others keep their places)
      continue;
    }
    good++;
    const { width: w, height: h } = bmp;
    if (w > WIDE * h) {
      // the facing pages are 2 and 3, 4 and 5, …
      if (pdf.getPageCount() % 2 === 0) pdf.addPage(last);
      const half = Math.floor(w / 2);
      for (const x of rtl ? [w - half, 0] : [0, w - half]) await add(await toJpeg(bmp, x, half, h));
    } else {
      // (a JPEG goes in as it is, unless it only looks upright by a note in it, which a PDF doesn't read)
      let done = false;
      if (jpeg && !turned(bytes)) done = await add(bytes).then(() => true, () => false);
      if (!done) await add(await toJpeg(bmp, 0, w, h));
    }
    bmp.close();
  }
  if (!good) throw new Error(`${name}: its pictures can’t be read`);
  const out = await pdf.save();
  return new File([out], name.replace(/\.[^.]+$/, '') + '.pdf', { type: 'application/pdf' });
}

async function toJpeg(bmp, x, w, h) {
  const c = document.createElement('canvas');
  const k = Math.min(1, 4096 / Math.max(w, h)); // (larger than this, iOS draws nothing)
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, x, 0, w, h, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  c.width = c.height = 1;
  if (!blob) throw new Error('a picture could not be drawn');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Does a JPEG carry an Exif note that it is to be turned? */
function turned(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 2; p + 4 < b.length && b[p] === 0xff; p += 2 + v.getUint16(p + 2)) {
    if (b[p + 1] === 0xda) return false;
    if (b[p + 1] !== 0xe1 || p + 18 > b.length || v.getUint32(p + 4) !== 0x45786966) continue;
    const t = p + 10;
    const le = v.getUint16(t) === 0x4949;
    const d = t + v.getUint32(t + 4, le);
    if (d + 2 > b.length) return false;
    for (let i = 0, n = v.getUint16(d, le); i < n && d + 14 + 12 * i <= b.length; i++) if (v.getUint16(d + 2 + 12 * i, le) === 0x112) return v.getUint16(d + 10 + 12 * i, le) > 1;
    return false;
  }
  return false;
}

// ------------------------------------------------------------------ e-books
/** "a/b/../c.xhtml#d" → "a/c.xhtml" */
function resolve(base, href) {
  const out = [];
  let path = href.split('#')[0];
  try {
    path = decodeURIComponent(path);
  } catch {}
  for (const s of (path.startsWith('/') ? path : base + path).split('/')) {
    if (s === '..') out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
}
const dirOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);

/** What an EPUB holds: { title, author, rtl, chapters: [{ path, title, depth }], fixed }. `parts`: Map(path → Blob). */
export async function openEpub(parts, name) {
  const part = async (p) => {
    if (!parts.has(p)) throw new Error(`${name}: ${p || 'a part'} is missing`);
    return parts.get(p).text();
  };
  const locked = parts.has('META-INF/encryption.xml') ? all(xml(await part('META-INF/encryption.xml')), 'CipherReference').map((x) => resolve('', x.getAttribute('URI') || '')) : [];
  if (locked.some((p) => /\.(x?html?|jpe?g|png)$/i.test(p))) throw new Error(`${name} is copy-protected`);
  const opfPath = resolve('', all(xml(await part('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path') || '');
  const opf = xml(await part(opfPath));
  const base = dirOf(opfPath);
  const items = new Map(all(opf, 'item').map((x) => [x.getAttribute('id'), { path: resolve(base, x.getAttribute('href') || ''), type: x.getAttribute('media-type') || '', props: x.getAttribute('properties') || '' }]));
  const spine = all(opf, 'spine')[0];
  const chapters = (spine ? all(spine, 'itemref') : [])
    .filter((x) => x.getAttribute('linear') !== 'no')
    .map((x) => items.get(x.getAttribute('idref')))
    .filter((x) => x && parts.has(x.path))
    .map((x) => ({ path: x.path, type: x.type, title: '', depth: 0 }));
  if (!chapters.length) throw new Error(`${name}: nothing to read in it`);

  // its contents, new style (nav) or old (ncx)
  const names = new Map();
  const put = (from, href, title, depth) => {
    const p = resolve(dirOf(from), href || '');
    if (title && !names.has(p)) names.set(p, { title: title.replace(/\s+/g, ' ').trim().slice(0, 200), depth });
  };
  const nav = [...items.values()].find((x) => /\bnav\b/.test(x.props) && parts.has(x.path));
  const ncx = items.get(spine.getAttribute('toc')) || [...items.values()].find((x) => /ncx/.test(x.type));
  if (nav) {
    const doc = xml(await part(nav.path), 'text/html');
    const toc = [...doc.querySelectorAll('nav')].find((n) => /\btoc\b/.test(n.getAttribute('epub:type') || '')) || doc.querySelector('nav');
    for (const a of toc ? toc.querySelectorAll('a[href]') : []) {
      let depth = -1;
      for (let n = a; n && n !== toc; n = n.parentElement) if (n.localName === 'ol') depth++;
      put(nav.path, a.getAttribute('href'), a.textContent, Math.max(0, depth));
    }
  } else if (ncx && parts.has(ncx.path)) {
    for (const p of all(xml(await part(ncx.path)), 'navPoint')) {
      let depth = 0;
      for (let n = p.parentElement; n; n = n.parentElement) if (n.localName === 'navPoint') depth++;
      put(ncx.path, all(p, 'content')[0]?.getAttribute('src'), said(p, 'text'), depth);
    }
  }
  for (const c of chapters) Object.assign(c, names.get(c.path));

  const fixed = all(opf, 'meta').some((m) => m.getAttribute('property') === 'rendition:layout' && m.textContent.trim() === 'pre-paginated');
  const meta = all(opf, 'metadata')[0] || opf;
  return { title: said(meta, 'title'), author: all(meta, 'creator').map((x) => x.textContent.trim()).filter(Boolean).join(', '), rtl: spine.getAttribute('page-progression-direction') === 'rtl', chapters, fixed };
}

/** The one picture each page of a comic in EPUB's clothes consists of, or null where there is more to it. */
async function onlyPictures(parts, chapters) {
  const out = [];
  let odd = 0;
  for (const { path, type } of chapters) {
    if (/^image\//.test(type)) {
      out.push(parts.get(path));
      continue;
    }
    const doc = xml(await parts.get(path).text(), 'text/html');
    doc.querySelectorAll('script, style, title').forEach((n) => n.remove());
    const pics = [...doc.querySelectorAll('img, image')].map((n) => resolve(dirOf(path), n.getAttribute('src') || n.getAttribute('xlink:href') || n.getAttribute('href') || '')).filter((p) => parts.has(p) && PICTURE.test(p));
    if (pics.length === 1 && doc.body.textContent.trim().length < 40) out.push(parts.get(pics[0]));
    else odd++;
  }
  return out.length > 3 && odd <= 0.1 * chapters.length ? out : null;
}

async function epub(source) {
  const parts = await unzip(source);
  const book = await openEpub(parts, source.name);
  const { title, author, rtl } = book;
  const pictures = await onlyPictures(parts, book.chapters);
  if (pictures) return { file: await picturesPdf(pictures, source.name, rtl), rtl, title, author, comic: true };
  if (!native) throw new Error(`${source.name}: e-books need the app`);
  const job = `epub-${Date.now().toString(36)}`;
  try {
    for (const [path, blob] of parts) if (!/\.(js|ncx|opf)$/i.test(path)) await write('work', `${job}/${path}`, blob);
    await call('epub', { job, title, author, chapters: book.chapters.map(({ path, title, depth }) => ({ path, title, depth })) });
    const pdf = await read('work', `${job}.pdf`, 'application/pdf');
    return { file: new File([pdf], source.name.replace(/\.[^.]+$/, '') + '.pdf', { type: 'application/pdf' }), rtl, title, author };
  } finally {
    await call('workDone', { job }).catch(() => {});
  }
}
