import { useEffect, useRef, useState } from "react";
import { bookReady } from "../bookmotion.ts";
import ePub, { EpubCFI, type Book, type NavItem } from "epubjs";
import { Search } from "lucide-react";
import { fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { BookView, type Place, type Sheet, type Shown, type Target } from "./bookview.ts";
import { useReadAlong } from "./ReadAlong.tsx";
import { Bar, Choice, LookIcon, Pop, Rail, Scrub, Slide, Tints, useTint, type Mark } from "./chrome.tsx";
import { closeOr, toggleFull, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";

const FONTS: Record<string, string> = { livre: "", serif: "'New York', 'Iowan Old Style', Georgia, serif", sans: "-apple-system, 'Helvetica Neue', Arial, sans-serif" };
const WIDTH: Record<string, number> = { etroite: 520, moyenne: 660, large: 860 };
const LINE: Record<string, number> = { serre: 1.4, normal: 1.65, aere: 1.95 };
const CHUNK = 800; // signes par repère
type Section = { index: number; href: string; load(f: unknown): Promise<unknown>; find(q: string): { cfi: string; excerpt: string }[]; unload(): void };
interface Chapter extends Mark { href: string; section: number }
interface Hit { cfi: string; text: string; section: number }
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function EpubReader({ item, file, onClose, onNext }: ReaderProps) {
  const { toast } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const book = useRef<Book | null>(null);
  const rend = useRef<BookView | null>(null);
  const old = file.position && !file.position.done ? file.position : undefined;
  const cfi = useRef(old?.loc?.startsWith("epubcfi") ? old.loc : undefined);
  // place notée par l'ancien livre en 3D : seulement une part du livre, à convertir une fois le texte découpé
  const part = useRef(old && !cfi.current ? old.value / 100 : 0);
  const paper = useTint();
  const [size, setSize] = useStored("livre-corps", 18);
  const [font, setFont] = useStored("epub-police", "livre");
  const [width, setWidth] = useStored("livre-colonne", "moyenne");
  const [line, setLine] = useStored("livre-interligne", "normal");
  const [para, setPara] = useStored("livre-paragraphes", "livre");
  const [toc, setToc] = useState<Chapter[]>([]);
  const [open, setOpen] = useState<"" | "toc" | "look" | "find">("");
  const [pct, setPct] = useState(old?.value ?? 0);
  const [section, setSection] = useState(0);
  const [cut, setCut] = useState(0);
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const pos = usePosition(item, file, 3000, "readTime");
  const save = useRef(pos.save);
  save.current = pos.save;
  const jump = async (target: Target) => { await rend.current?.show(target); };
  /** Glisse jusqu'à un passage déjà affiché, posé au tiers de la page ; sinon, y saute. */
  const glide = async (target: Target, c?: Shown, r?: Range) => {
    const v = rend.current, s = v?.root;
    if (!v || !s || !c || !r) return jump(target);
    const y = (c.window.frameElement as HTMLElement).getBoundingClientRect().top + r.getBoundingClientRect().top - s.getBoundingClientRect().top - s.clientHeight * 0.3;
    if (Math.abs(y) > s.clientHeight * 1.5) return jump(target);
    v.scroll(y, !calm());
  };
  const along = useReadAlong({ item, file, box, book, rend, jump: glide });
  const moved = useRef(along.moved);
  moved.current = along.moved;

  useEffect(() => {
    let on = true;
    void (async () => {
      const got = await fetch(fileUrl(item.id, file.id));
      if (!got.ok) throw new Error(await got.text());
      const data = await got.arrayBuffer();
      if (!on) return;
      const b = ePub() as any; // on répare ici ce qu'epubjs ne déclare pas
      book.current = b;
      const opening = b.open(data, "binary"), make = b.archive.createUrl.bind(b.archive), read = b.archive.handleResponse.bind(b.archive);
      // une image annoncée mais absente décalait toutes les suivantes
      b.archive.createUrl = (u: string, o: unknown) => make(u, o).catch(() => "data:,");
      // un chapitre mal formé s'arrêtait à sa première erreur : relu comme une page web
      b.archive.handleResponse = (r: string, t: string) => { const d = read(r, t); return t === "xhtml" && d.querySelector("parsererror") ? new DOMParser().parseFromString(r, "text/html") : d; };
      await opening; // et non « ready », qui n'échoue jamais : un fichier abîmé tournerait sans fin
      // les images et les styles du livre ne sont prêts qu'ensuite ; au pire, on ouvre sans eux
      await Promise.race([b.opened, new Promise((r) => setTimeout(r, 15_000))]);
      const toc = await b.loadNavigation(b.packaging).catch(() => null); // sommaire annoncé mais absent
      if (!on) return;
      // « 1.jpg » se remplaçait aussi au milieu de « 11.jpg »
      b.resources.substitute = (html: string, url: string) => { const m = new Map(b.resources.relativeTo(url).map((u: string, i: number) => [u, b.resources.replacementUrls[i]])); return html.replace(/(["'(])([^"'()<>]+)(?=["')])/g, (all, q, u) => (m.has(u) ? q + m.get(u) : all)); };
      // le sommaire donne ses adresses depuis son propre dossier
      const nav: string = b.packaging.navPath || b.packaging.ncxPath || "";
      const from = (href: string) => {
        if (!href || !nav.includes("/")) return href;
        try {
          const u = new URL(href, `http://livre/${nav}`), to = decodeURI(u.pathname.slice(1));
          return b.spine.get(to) ? to + u.hash : href;
        } catch { return href; } // un lien mal écrit n'empêche pas de lire le livre
      };
      b.spine.each((s: { href?: string; linear?: boolean }) => { if (!s.href) s.linear = false; }); // chapitre absent du livre : il bloquerait le découpage
      const flat: Chapter[] = [];
      const walk = (l: NavItem[], depth: number) => { for (const t of l) { const href = from(t.href); flat.push({ label: t.label.trim(), depth, href, section: (b.spine.get(href.split("#")[0]) as unknown as Section | null)?.index ?? -1 }); if (t.subitems) walk(t.subitems, depth + 1); } };
      walk(toc?.toc ?? [], 0);
      setToc(flat);
      setReady(true);
      b.locations.pause = 0; // 100 ms d'attente par chapitre, sinon
      await b.locations.generate(CHUNK);
      if (!on) return;
      split.current = true;
      setCut(b.locations.length());
      if (part.current) { const p = part.current; part.current = 0; await jump(b.locations.cfiFromPercentage(p)); }
      if (on && here.current) report(here.current);
    })().catch((e) => { if (on) { toast(`EPUB illisible : ${e?.message ?? e}. Les livres protégés par un DRM ne s'ouvrent pas ici.`, true); onClose(); } });
    return () => {
      on = false;
      const b = book.current;
      book.current = null;
      // fermé pendant le découpage : le chapitre en cours finit de se lire avant qu'on range le livre
      (b?.locations as unknown as { q?: { stop(): void } } | undefined)?.q?.stop();
      setTimeout(() => b?.destroy(), 1500);
    };
  }, []);

  const here = useRef<Place | null>(null);
  const split = useRef(false); // découpage fini : avant, tout compterait pour 0 %
  const report = (at: Place) => {
    const b = book.current;
    here.current = at;
    if (!b) return;
    cfi.current = at.cfi;
    setSection(at.section);
    if (part.current) return;
    if (!split.current) { save.current({ value: old?.value ?? 0, total: 100, loc: at.cfi, done: false }); return; } // place inconnue tant que le livre n'est pas découpé
    const p = at.end ? 100 : b.locations.percentageFromCfi(at.cfi) * 100;
    setPct(p);
    save.current({ value: Math.round(p * 10) / 10, total: 100, loc: at.cfi, done: at.end });
  };

  // une feuille tient à l'écran, sans devenir plus haute qu'une vraie page
  const measure = (w: number, h: number): Sheet => {
    const gap = 26, wide = Math.min(WIDTH[width] + 128, Math.max(300, w - 72)), height = Math.round(Math.max(440, Math.min(h - gap, wide * 1.45)));
    return { width: wide, height, gap, pitch: height + gap, top: 50, bottom: 60 };
  };
  const css = (s: Sheet) => { const text = s.height - s.top - s.bottom; return `:root { color-scheme: light !important; }
html, body { background: transparent !important; color: ${paper.ink} !important; font-size: ${size}px !important; }
html, body { height: auto !important; min-height: 0 !important; max-height: none !important; overflow: hidden !important; }
::highlight(voix) { background-color: rgb(255 184 64 / .42); }
body { display: block !important; position: static !important; float: none !important; box-sizing: border-box !important; width: ${s.width}px !important; max-width: none !important; margin: 0 auto !important; padding: ${s.gap / 2 + s.top}px ${s.width > 500 ? 64 : 30}px 0 !important;
  columns: 1 auto !important; column-height: ${text}px !important; column-wrap: wrap !important; column-fill: auto !important; row-gap: ${s.pitch - text}px !important; -webkit-font-smoothing: antialiased; ${FONTS[font] ? `font-family: ${FONTS[font]} !important;` : ""} }
p, span, div, li, h1, h2, h3, h4, h5, h6, blockquote, td, a, em, strong, i, b { color: inherit !important; background-color: transparent !important; ${FONTS[font] ? "font-family: inherit !important;" : ""} }
p, li, blockquote { line-height: ${LINE[line]} !important; orphans: 2; widows: 2; } h1, h2, h3, h4 { break-after: avoid; } img, svg, figure, tr { break-inside: avoid; }
${para === "livre" ? "" : `p { margin-top: 0 !important; margin-bottom: ${para === "espaces" ? ".95em" : "0"} !important; text-indent: ${para === "espaces" ? "0" : "1.6em"} !important; }`}
img, svg { max-width: 100% !important; max-height: ${text - 8}px !important; height: auto; object-fit: contain; }`; };
  const look = useRef(css);
  look.current = css;
  const sizes = useRef(measure);
  sizes.current = measure;
  const dress = (d: Document, sheet: Sheet) => { let s = d.getElementById("am-style"); if (!s) { s = d.createElement("style"); s.id = "am-style"; d.head.append(s); } s.textContent = look.current(sheet); };

  const live = useRef(report);
  live.current = report;
  useEffect(() => {
    if (!ready || !book.current) return;
    const v = new BookView(book.current, box.current!, (w, h) => sizes.current(w, h), dress, { move: (p) => live.current(p), touch: () => moved.current(), key: (key) => window.dispatchEvent(new KeyboardEvent("keydown", { key })) });
    rend.current = v;
    along.attach(v);
    void v.show(cfi.current).then(bookReady, bookReady);
    return () => { v.close(); rend.current = null; };
  }, [ready]);
  // une nouvelle taille change la hauteur de tout ce qui précède : on revient à la ligne qu'on lisait
  const first = useRef(true);
  const still = useRef<{ at?: string; timer: number }>({ timer: 0 });
  const apply = (keep: boolean) => {
    const s = still.current;
    s.at ??= cfi.current;
    rend.current?.restyle();
    clearTimeout(s.timer);
    s.timer = window.setTimeout(() => { const at = s.at; s.at = undefined; if (keep && at) void jump(at); }, 220);
  };
  useEffect(() => { if (!first.current) apply(true); }, [size, font, width, line, para]);
  useEffect(() => { if (!first.current) apply(false); first.current = false; }, [paper.real]);
  useEffect(() => () => clearTimeout(still.current.timer), []);

  const aim = useRef({ top: 0, at: 0 });
  const page = (d: number) => {
    const v = rend.current, s = v?.root;
    if (!v || !s) return;
    v.touched();
    // deux appuis rapprochés font deux pages, même si la première glisse encore
    const from = performance.now() - aim.current.at < 450 && Math.abs(aim.current.top - s.scrollTop) < s.clientHeight * 1.8 ? aim.current.top : s.scrollTop;
    aim.current = { top: v.next(from, d), at: performance.now() };
    s.scrollTo({ top: aim.current.top, behavior: calm() ? "auto" : "smooth" });
  };
  const nudge = (d: number) => { rend.current?.touched(); rend.current?.scroll(d * 90, false); };
  const go = (target: string) => { along.moved(); void jump(target); };
  const chapterAt = (s: number) => { let k = -1; for (let i = 0; i < toc.length; i++) if (toc[i].section >= 0 && toc[i].section <= s && (k < 0 || toc[i].section > toc[k].section)) k = i; return k; };
  const now = chapterAt(section);

  const peek = async (p: number) => {
    const b = book.current!, at = cut ? b.locations.cfiFromPercentage(p) : "";
    const s = at ? new EpubCFI(at).spinePos : 0;
    const right = `${Math.round(p * 100)} %`, title = toc[chapterAt(s)]?.label ?? item.title;
    if (!at) return { title, right };
    const r = await b.getRange(at).catch(() => null);
    const from = r?.startContainer.textContent?.slice(r.startOffset).replace(/\s+/g, " ").trim() ?? "";
    return { title, right, text: from ? `${from.slice(0, 130)}${from.length > 130 ? "…" : ""}` : undefined };
  };
  const seeking = useRef(0);
  const find = async () => {
    const b = book.current, mine = ++seeking.current, out: Hit[] = [];
    if (!b || q.trim().length < 2) { setHits(null); return; }
    setHits([]);
    for (const s of (b.spine as unknown as { spineItems: Section[] }).spineItems) {
      if (mine !== seeking.current || !book.current) return;
      await s.load(b.load.bind(b)).catch(() => {});
      try { for (const h of s.find(q.trim())) out.push({ cfi: h.cfi, text: h.excerpt.replace(/\s+/g, " "), section: s.index }); } catch { /* section illisible */ }
      s.unload();
      if (out.length >= 200) break;
    }
    if (mine === seeking.current) setHits(out);
  };
  const minutes = cut ? Math.round(((1 - pct / 100) * cut * CHUNK) / 1200) : 0;
  const left = !cut ? undefined : minutes < 1 ? "Bientôt fini" : minutes < 60 ? `Encore ${minutes} min environ` : `Encore ${Math.round(minutes / 60)} h environ`;
  const resize = (d: number) => setSize(Math.max(13, Math.min(32, size + d)));
  useKeys({ ArrowLeft: () => page(-1), ArrowRight: () => page(1), ArrowUp: () => nudge(-1), ArrowDown: () => nudge(1), " ": () => page(1), PageDown: () => page(1), PageUp: () => page(-1), "+": () => resize(1), "=": () => resize(1), "-": () => resize(-1), "/": () => setOpen("find"), f: toggleFull, n: () => onNext?.(), Escape: () => (open ? setOpen("") : closeOr(onClose)()) });
  const pop = (k: "look" | "find") => ({ open: open === k, setOpen: (v: boolean) => setOpen(v ? k : "") });
  return (
    <div className={`rd epub ${paper.real}`} style={paper.style}>
      <Bar item={item} sub={toc[now]?.label} place={`${Math.round(pct)} %`} toc={open === "toc"} onToc={toc.length ? () => setOpen(open === "toc" ? "" : "toc") : undefined} onClose={onClose}>
        {along.ui}
        <Pop label="Chercher" icon={<Search size={17} />} {...pop("find")}>
          <form onSubmit={(e) => { e.preventDefault(); void find(); }}><input type="search" autoFocus placeholder="Chercher dans le livre" aria-label="Chercher dans le livre" value={q} onChange={(e) => { setQ(e.target.value); setHits(null); }} /></form>
          {hits && <div className="hits">{hits.length ? hits.map((h, i) => <button key={i} onClick={() => { setOpen(""); go(h.cfi); }}><small>{toc[chapterAt(h.section)]?.label ?? ""}</small><span>{h.text}</span></button>) : <p>Rien trouvé.</p>}</div>}
        </Pop>
        <Pop label="Apparence du texte" icon={LookIcon} {...pop("look")}>
          <Tints value={paper.tint} onChange={paper.setTint} />
          <Slide label="Taille" min={13} max={32} value={size} show={String(size)} onChange={setSize} />
          <Choice label="Police" value={font} onChange={setFont} options={[["livre", "Du livre"], ["serif", "Serif"], ["sans", "Sans"]]} />
          <Choice label="Interligne" value={line} onChange={setLine} options={[["serre", "Serré"], ["normal", "Normal"], ["aere", "Aéré"]]} />
          <Choice label="Colonne" value={width} onChange={setWidth} options={[["etroite", "Étroite"], ["moyenne", "Moyenne"], ["large", "Large"]]} />
          <Choice label="Paragraphes" value={para} onChange={setPara} options={[["livre", "Du livre"], ["retrait", "Retrait"], ["espaces", "Espacés"]]} />
        </Pop>
      </Bar>
      <div ref={box} className="epub-box" />
      <Rail item={item} marks={toc} current={now} left={left} open={open === "toc"} setOpen={(v) => setOpen(v ? "toc" : "")} onGo={(i) => go(toc[i].href)} />
      <Scrub name="Position dans le livre" value={pct / 100} steps={cut} peek={peek} onGo={(p) => { if (cut) go(book.current!.locations.cfiFromPercentage(p)); }} />
    </div>
  );
}
