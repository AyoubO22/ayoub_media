// Découpe un document en phrases. Le même code sert à l'analyse et à l'affichage : les numéros de phrase doivent concorder.
export interface Sentence { text: string; start: [Text, number]; end: [Text, number] }

const BLOCK = new Set("ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CAPTION DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN NAV OL P PRE SECTION TABLE TBODY TD TFOOT TH THEAD TR UL".split(" "));
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "RT", "RP", "SVG", "MATH", "TEMPLATE", "TITLE"]);
const ABBR = /(?:^|[\s(«"“])(?:M|MM|Mme|Mlle|Mgr|Dr|Pr|Me|St|Ste|Mr|Mrs|Ms|vol|chap|p|cf|etc|[A-Z])\.\s*$/;

export function sentencesOf(doc: Document, lang: string): Sentence[] {
  const out: Sentence[] = [];
  let seg: Intl.Segmenter;
  try { seg = new Intl.Segmenter(lang || undefined, { granularity: "sentence" }); } catch { seg = new Intl.Segmenter(undefined, { granularity: "sentence" }); }
  let run: Text[] = [];
  const flush = () => {
    const nodes = run;
    run = [];
    // les retours à la ligne du fichier ne sont pas des fins de phrase
    const text = nodes.map((n) => n.data).join("").replace(/[\t\n\r\f]/g, " ");
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    const spans: [number, number][] = [];
    for (const s of seg.segment(text)) {
      const last = spans[spans.length - 1];
      if (last && (ABBR.test(text.slice(last[0], last[1])) || !/[\p{L}\p{N}]/u.test(s.segment))) last[1] = s.index + s.segment.length;
      else spans.push([s.index, s.index + s.segment.length]);
    }
    const at = (pos: number, end: boolean): [Text, number] => {
      for (const n of nodes) { if (pos < n.length || (end && pos === n.length)) return [n, pos]; pos -= n.length; }
      const n = nodes[nodes.length - 1];
      return [n, n.length];
    };
    for (const [a, b] of spans) {
      const raw = text.slice(a, b), lead = raw.length - raw.trimStart().length, tail = raw.trimEnd().length;
      if (/[\p{L}\p{N}]/u.test(raw)) out.push({ text: raw.trim(), start: at(a + lead, false), end: at(a + tail, true) });
    }
  };
  const walk = (el: Node) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { run.push(n as Text); continue; }
      if (n.nodeType !== 1) continue;
      const tag = (n as Element).tagName.toUpperCase();
      if (SKIP.has(tag)) continue;
      if (tag === "BR" || tag === "HR") { flush(); continue; }
      if (BLOCK.has(tag)) { flush(); walk(n); flush(); } else walk(n);
    }
  };
  if (doc.body) walk(doc.body);
  flush();
  return out;
}

/** Point situé à une fraction du passage, pour savoir quelle page montrer quand il en chevauche deux. */
export function pointAt(r: Range, part: number): Range {
  const doc = r.startContainer.ownerDocument!;
  const root = r.commonAncestorContainer;
  const nodes: [Text, number, number][] = [];
  const it = doc.createTreeWalker(root, 4);
  for (let n = root.nodeType === 3 ? root : it.nextNode(); n; n = it.nextNode()) {
    if (!r.intersectsNode(n)) continue;
    const t = n as Text;
    const a = t === r.startContainer ? r.startOffset : 0, b = t === r.endContainer ? r.endOffset : t.length;
    if (b > a) nodes.push([t, a, b]);
    if (root.nodeType === 3) break;
  }
  const p = doc.createRange();
  if (!nodes.length) { p.setStart(r.startContainer, r.startOffset); return p; }
  let left = Math.floor(nodes.reduce((s, [, a, b]) => s + b - a, 0) * Math.min(0.999, Math.max(0, part)));
  for (const [t, a, b] of nodes) {
    if (left < b - a) { p.setStart(t, a + left); p.setEnd(t, a + left + 1); return p; }
    left -= b - a;
  }
  return p;
}
