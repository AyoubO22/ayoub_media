import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bookReady } from "../bookmotion.ts";
import { LayoutGrid, SkipForward, X } from "lucide-react";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Stars } from "../ui.tsx";
import { facing, nameOf, pagesOf, spreadsOf, type Face } from "../../shared/spreads.ts";
import { Bar, Choice, LookIcon, Pop, Rail, Scrub, Slide, GROUND, stored } from "./chrome.tsx";
import { closeOr, toggleFull, useIdle, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";
import { openPages, type PageImage, type PageSource } from "./pages.ts";

type Mode = "simple" | "double" | "bande";
const WIDTH: Record<string, number> = { etroite: 560, moyenne: 780, large: 1100 };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Une page prête à l'affichage, chargée au besoin. */
function usePage(src: PageSource, i?: number): PageImage | undefined {
  const [p, set] = useState(() => (i === undefined ? undefined : src.ready(i)));
  useLayoutEffect(() => {
    let on = true;
    if (i === undefined) { set(undefined); return; }
    set(src.ready(i));
    void src.page(i).then((x) => { if (on) set(x); }, () => {});
    return () => { on = false; };
  }, [src, i]);
  return i === undefined ? undefined : p ?? src.ready(i);
}
/** Le dessin d'une page dans son cadre. */
function Sheet({ src, face, w, h, left }: { src: PageSource; face: Face | null; w: number; h: number; left: boolean }) {
  const p = usePage(src, face?.i);
  if (!face) return null;
  const wide = face.half !== undefined;
  return <span className="mg-paper" style={{ width: w, height: h }}>
    {p ? <img src={p.url} alt="" draggable={false} style={{ width: wide ? w * 2 : w, height: h, left: wide && face.half ? -w : 0, objectPosition: wide ? "center" : left ? "right center" : "left center" }} /> : <i className="mg-wait" />}
  </span>;
}

export function MangaReader(props: ReaderProps) {
  const { run } = useStore();
  const [src, setSrc] = useState<PageSource | null>(null);
  useEffect(() => {
    let s: PageSource | null = null, on = true;
    void run(openPages(props.item, props.file)).then((x) => { if (!x) { if (on) props.onClose(); return; } if (!on) { x.close(); return; } s = x; setSrc(x); });
    return () => { on = false; s?.close(); };
  }, []);
  return src ? <Book {...props} src={src} /> : <div className="rd manga" style={{ "--paper": GROUND[stored("bd-fond", "noir")]?.[0], "--inked": GROUND[stored("bd-fond", "noir")]?.[1] } as React.CSSProperties}><Bar item={props.item} place="" onClose={props.onClose} /><div className="spin" /></div>;
}

function Book({ item, file, onClose, onNext, src }: ReaderProps & { src: PageSource }) {
  const { run, play } = useStore();
  const count = src.count, after = file.id.startsWith("web~") ? "Chapitre suivant" : "Tome suivant";
  const [mode, setMode] = useStored<Mode>("bd-vue", "double");
  // les mangas se lisent de droite à gauche
  const [rtl, setRtl] = useStored(`bd-sens-${item.id}`, item.kind === "manga");
  const [cover, setCover] = useStored(`bd-couv-${item.id}`, true);
  const [ground, setGround] = useStored("bd-fond", "noir");
  const [column, setColumn] = useStored("bd-colonne", "moyenne");
  const [toc, setToc] = useState(false);
  const [warm, setWarm] = useStored("bd-papier", 0);
  const [page, setPage] = useState(() => (file.position && !file.position.done ? clamp(file.position.value - 1, 0, count - 1) : 0));
  const [wide, setWide] = useState<Record<number, boolean>>({});
  const [ratio, setRatio] = useState(0.69);
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const [tune, setTune] = useState(false);
  const [all, setAll] = useState(false);
  const [ending, setEnding] = useState(false);
  const pos = usePosition(item, file, 3000, "readTime");
  const idle = useIdle(2600, tune || all || toc || ending);
  const stage = useRef<HTMLDivElement>(null);

  const scroll = mode === "bande";
  const double = mode === "double" && facing(size.w, size.h);
  const spreads = useMemo(() => spreadsOf(count, { double, rtl, cover, wide: (i) => Boolean(wide[i]) }), [count, double, rtl, cover, wide]);
  const at = Math.max(0, spreads.findIndex((s) => pagesOf(s).includes(page)));
  const spread = spreads[at];
  const last = scroll ? page >= count - 1 : pagesOf(spread).includes(count - 1);

  useEffect(() => {
    const n = stage.current!;
    const ro = new ResizeObserver(() => setSize({ w: n.clientWidth, h: n.clientHeight }));
    ro.observe(n);
    return () => ro.disconnect();
  }, []);
  // la page lue, puis les suivantes : prêtes avant qu'on les tourne
  useEffect(() => {
    pos.save({ value: page + 1, total: count, done: last });
    if (scroll) return;
    let on = true;
    void (async () => {
      const want = [at, at + 1, at - 1, at + 2].flatMap((k) => pagesOf(spreads[k]));
      for (const i of want) {
        if (!on) return;
        const p = await src.page(i).catch(() => null);
        if (!p || !on) continue;
        if (p.w > p.h * 1.1) setWide((x) => (x[i] ? x : { ...x, [i]: true }));
        else if (i === page) setRatio(clamp(p.w / p.h, 0.45, 1.1));
      }
    })();
    return () => { on = false; };
  }, [page, count, at, scroll, double]);

  // ---- taille du livre et zoom ----
  const pad = 14;
  const h0 = Math.min(size.h - pad * 2, (size.w - pad * 2) / (ratio * (double ? 2 : 1)));
  const ph = Math.round(h0), pw = Math.round(h0 * ratio);
  const zoom = useRef({ k: 1, x: 0, y: 0 });
  const [zoomed, setZoomed] = useState(false);
  const lens = useRef<HTMLDivElement>(null);
  const setZoom = (k: number, x: number, y: number, soft = false) => {
    k = clamp(k, 1, 5);
    const mx = Math.max(0, (pw * (double ? 2 : 1) * k - size.w) / 2 + 60), my = Math.max(0, (ph * k - size.h) / 2 + 60);
    zoom.current = k === 1 ? { k, x: 0, y: 0 } : { k, x: clamp(x, -mx, mx), y: clamp(y, -my, my) };
    const n = lens.current;
    if (n) { n.style.transition = soft ? "transform .38s var(--spring)" : "none"; n.style.transform = `translate(${zoom.current.x}px, ${zoom.current.y}px) scale(${zoom.current.k})`; }
    setZoomed(k > 1);
  };
  /** Rapproche en gardant le point visé sous le pointeur. */
  const zoomAt = (k: number, cx: number, cy: number, soft = false) => {
    const z = zoom.current, r = stage.current!.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2, f = clamp(k, 1, 5) / z.k;
    setZoom(k, px - (px - z.x) * f, py - (py - z.y) * f, soft);
  };

  const calm = useMemo(() => matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const ended = () => { const n = stage.current; return Boolean(n && n.scrollTop + n.clientHeight >= n.scrollHeight - 4); };
  const over = () => { if (onNext) onNext(); else setEnding(true); };
  const turned = useRef(false);
  const show = (k: number) => { turned.current = true; setPage(pagesOf(spreads[k])[0]); if (zoom.current.k > 1) setZoom(1, 0, 0); };
  const move = (d: 1 | -1) => {
    if (ending) { if (d < 0) setEnding(false); return; }
    if (scroll) { if (d > 0 && ended()) { over(); return; } stage.current?.scrollBy({ top: d * stage.current.clientHeight * 0.85, behavior: calm ? "auto" : "smooth" }); return; }
    if (spreads[at + d]) show(at + d); else if (d > 0) over();
  };
  const jump = (i: number) => {
    i = clamp(i, 0, count - 1);
    setAll(false); setEnding(false);
    if (scroll) { setPage(i); stage.current?.querySelector(`[data-p="${i}"]`)?.scrollIntoView(); return; }
    const to = spreads.findIndex((s) => pagesOf(s).includes(i));
    if (to >= 0 && to !== at) show(to);
  };

  // ---- souris et trackpad ----
  const drag = useRef<{ x: number; y: number; far: boolean; zx: number; zy: number } | null>(null);
  const down = (e: React.PointerEvent) => {
    if (scroll || e.button !== 0 || (e.target as HTMLElement).closest("button, input")) return;
    drag.current = { x: e.clientX, y: e.clientY, far: false, zx: zoom.current.x, zy: zoom.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    d.far ||= Math.hypot(dx, dy) > 6;
    if (zoomed && d.far) setZoom(zoom.current.k, d.zx + dx, d.zy + dy);
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || e.type === "pointercancel" || zoomed) return;
    const dx = e.clientX - d.x;
    if (d.far) { if (Math.abs(dx) > 60) move(dx > 0 === rtl ? 1 : -1); return; }
    const x = (e.clientX - e.currentTarget.getBoundingClientRect().left) / size.w;
    if (e.detail <= 1 && (x < 0.36 || x > 0.64)) move(x > 0.5 !== rtl ? 1 : -1);
  };
  const wheel = useRef({ sum: 0, spent: false, timer: 0 });
  useEffect(() => {
    const n = stage.current!;
    const f = (e: WheelEvent) => {
      if (e.ctrlKey) { e.preventDefault(); if (!scroll) zoomAt(zoom.current.k * Math.exp(-e.deltaY * 0.012), e.clientX, e.clientY); return; }
      if (scroll) return;
      e.preventDefault();
      if (zoom.current.k > 1) { setZoom(zoom.current.k, zoom.current.x - e.deltaX, zoom.current.y - e.deltaY); return; }
      // un geste de deux doigts : une page, pas davantage
      const w = wheel.current;
      clearTimeout(w.timer);
      w.timer = window.setTimeout(() => { w.sum = 0; w.spent = false; }, 170);
      if (w.spent) return;
      w.sum += Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? (rtl ? -e.deltaX : e.deltaX) : e.deltaY;
      if (Math.abs(w.sum) > 60) { w.spent = true; move(w.sum > 0 ? 1 : -1); }
    };
    n.addEventListener("wheel", f, { passive: false });
    return () => n.removeEventListener("wheel", f);
  });

  useKeys({
    ArrowLeft: () => move(rtl ? 1 : -1), ArrowRight: () => move(rtl ? -1 : 1), " ": () => move(1), PageDown: () => move(1), PageUp: () => move(-1),
    ArrowDown: () => (scroll ? stage.current?.scrollBy({ top: 160 }) : move(1)), ArrowUp: () => (scroll ? stage.current?.scrollBy({ top: -160 }) : move(-1)),
    Home: () => jump(0), End: () => jump(count - 1), f: toggleFull, n: () => onNext?.(), g: () => setAll(!all), "+": () => setZoom(zoom.current.k * 1.4, zoom.current.x * 1.4, zoom.current.y * 1.4, true), "-": () => setZoom(zoom.current.k / 1.4, zoom.current.x / 1.4, zoom.current.y / 1.4, true),
    Escape: () => (all ? setAll(false) : tune ? setTune(false) : toc ? setToc(false) : zoomed ? setZoom(1, 0, 0, true) : closeOr(onClose)()),
  });

  // ---- défilement : la page courante est celle au milieu de l'écran ----
  const settled = useRef(false);
  useEffect(() => {
    settled.current = false;
    if (!scroll) return;
    setZoom(1, 0, 0);
    const root = stage.current!;
    root.querySelector(`[data-p="${page}"]`)?.scrollIntoView();
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && settled.current) setPage(Number((e.target as HTMLElement).dataset.p)); }, { root, rootMargin: "-49% 0px -49% 0px" });
    root.querySelectorAll("[data-p]").forEach((n) => io.observe(n));
    const t = setTimeout(() => { settled.current = true; }, 400);
    return () => { io.disconnect(); clearTimeout(t); };
  }, [scroll, count]);

  const label = scroll ? String(page + 1) : nameOf(spread);
  const [paper, ink] = GROUND[ground];
  const guard = double && (at === 0 || at === spreads.length - 1);
  const side = (name: "first" | "second") => {
    const left = (name === "first") !== rtl, face = spread?.[name] ?? null;
    return <div className={`mg-side ${left ? "l" : "r"}${face ? "" : guard ? " garde" : " none"}`} style={{ width: pw, height: ph, left: left ? 0 : pw }}><Sheet src={src} face={face} w={pw} h={ph} left={left} /></div>;
  };
  // au début et à la fin, l'autre côté du livre est le dos de la couverture ; ailleurs, une page seule se met au milieu
  const shift = !spread || guard ? 0 : !double ? (rtl ? pw / 2 : -pw / 2) : spread.first && spread.second ? 0 : (spread.first ? 1 : -1) * (rtl ? -1 : 1) * (pw / 2);
  const pageAt = (p: number) => Math.round(p * (count - 1));
  const tomes = item.files.length > 1 ? item.files.map((x) => ({ label: x.label, depth: 0 })) : [];

  return (
    <div className={`rd manga${idle ? " idle" : ""}`} data-rtl={rtl} style={{ "--paper": paper, "--inked": ink, "--warm": warm / 100, "--col": `${WIDTH[column]}px`, colorScheme: ground === "clair" ? "light" : "dark" } as React.CSSProperties}>
      <Bar item={item} sub={item.files.length > 1 ? file.label : undefined} place={`${label} / ${count}`} toc={toc} onToc={tomes.length ? () => setToc(!toc) : undefined} onClose={onClose}>
        <button className="icon" aria-label="Toutes les pages" title="Toutes les pages" aria-pressed={all} onClick={() => setAll(!all)}><LayoutGrid size={17} /></button>
        <Pop label="Réglages de lecture" icon={LookIcon} open={tune} setOpen={setTune}>
          <Choice label="Lecture" value={mode} onChange={(v) => setMode(v as Mode)} options={[["double", "Double"], ["simple", "Une page"], ["bande", "Défilement"]]} />
          {scroll ? <Choice label="Largeur" value={column} onChange={setColumn} options={[["etroite", "Étroite"], ["moyenne", "Moyenne"], ["large", "Large"]]} />
            : <Choice label="Sens" value={rtl ? "rtl" : "ltr"} onChange={(v) => setRtl(v === "rtl")} options={[["rtl", "Droite à gauche"], ["ltr", "Gauche à droite"]]} />}
          {double && !scroll && <Choice label="Couverture" value={cover ? "seule" : "paire"} onChange={(v) => setCover(v === "seule")} options={[["seule", "Seule"], ["paire", "Avec la suivante"]]} />}
          <Choice label="Fond" value={ground} onChange={setGround} options={[["noir", "Noir"], ["gris", "Gris"], ["clair", "Clair"]]} />
          <Slide label="Papier chaud" min={0} max={60} value={warm} show={String(warm)} onChange={setWarm} />
        </Pop>
        {onNext && <button className="icon" aria-label={after} title={after} onClick={onNext}><SkipForward size={17} /></button>}
      </Bar>

      <div ref={stage} className={scroll ? "pages bande" : "mg-stage"} onLoadCapture={(e) => { const r = (e.target as Element).closest(".mg-band, .mg-side")?.getBoundingClientRect(); if (r && r.bottom > 80 && r.top < innerHeight / 2) bookReady(); }} data-page={page + 1} onPointerDown={down} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up}
        onDoubleClick={(e) => { if (!scroll && !(e.target as HTMLElement).closest("button")) { if (zoomed) setZoom(1, 0, 0, true); else { const x = e.clientX / size.w; if (x > 0.3 && x < 0.7) zoomAt(2.2, e.clientX, e.clientY, true); } } }}>
        {scroll ? <>{Array.from({ length: count }, (_, i) => <Band key={i} src={src} i={i} ratio={ratio} />)}<div className="mg-foot"><button className="primary" onClick={over}>{onNext ? after : "Terminer"}</button></div></>
          : <div ref={lens} className={zoomed ? "mg-lens zoomed" : "mg-lens"}><div key={at} className={turned.current ? "mg-book turned" : "mg-book"} style={{ width: pw * 2, height: ph, translate: `${shift}px 0` }}>{side("first")}{side("second")}</div></div>}
      </div>
      <Rail item={item} marks={tomes} current={item.files.indexOf(file)} open={toc} setOpen={setToc} onGo={(i) => { if (item.files[i] !== file) play({ item: item.id, file: item.files[i].id }); }} />
      {count > 1 && <Scrub name="Page" value={page / (count - 1)} steps={count - 1} onGo={(p) => jump(pageAt(p))} peek={async (p) => { const i = pageAt(p); return { title: `Page ${i + 1}`, right: `sur ${count}`, img: await src.thumb(i).catch(() => undefined) }; }} />}

      {all && <div className="mg-all" role="dialog" aria-label="Toutes les pages"><header><h2>{item.files.length > 1 ? `${item.title}, ${file.label}` : item.title}</h2><button className="icon" aria-label="Fermer les pages" onClick={() => setAll(false)}><X size={18} /></button></header>
        <div className="mg-grid" dir={rtl ? "rtl" : "ltr"}>{Array.from({ length: count }, (_, i) => <button key={i} aria-current={pagesOf(spread).includes(i) || undefined} aria-label={`Page ${i + 1}`} ref={i === page ? (n) => n?.scrollIntoView({ block: "center" }) : undefined} onClick={() => jump(i)}><Thumb src={src} i={i} lazy /><small>{i + 1}</small></button>)}</div></div>}
      {ending && <div className="mg-end"><div className="glass"><h2>Tu as fini</h2><p>{item.title}{item.files.length > 1 ? `, ${file.label}` : ""}</p><Stars value={item.rating} size={34} onChange={(rating) => void run(api.update(item.id, { rating }))} /><div className="row"><button onClick={() => setEnding(false)}>Revenir à la page</button><button className="primary" onClick={onClose}>Fermer</button></div></div></div>}
    </div>
  );
}

function useSeen(lazy: boolean, margin: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, set] = useState(!lazy);
  useEffect(() => {
    if (seen) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { set(true); io.disconnect(); } }, { root: ref.current!.closest(".pages, .mg-all"), rootMargin: margin });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, [seen]);
  return { ref, seen };
}
function Thumb({ src, i, lazy = false }: { src: PageSource; i: number; lazy?: boolean }) {
  const { ref, seen } = useSeen(lazy, "300px");
  const [url, set] = useState("");
  useEffect(() => { let on = true; set(""); if (seen) void src.thumb(i).then((u) => { if (on) set(u); }, () => {}); return () => { on = false; }; }, [src, i, seen]);
  return <span className="mg-thumb" ref={ref}>{url && <img src={url} alt="" draggable={false} />}</span>;
}
function Band({ src, i, ratio }: { src: PageSource; i: number; ratio: number }) {
  const { ref, seen } = useSeen(true, "1600px");
  const p = usePage(src, seen ? i : undefined);
  const [kept, keep] = useState(ratio);
  useEffect(() => { if (p) keep(p.w / p.h); }, [p]);
  return <span ref={ref} data-p={i} className="mg-band" style={{ aspectRatio: kept }}>{p && <img src={p.url} alt={`Page ${i + 1}`} draggable={false} />}</span>;
}
