import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, LayoutGrid, Maximize, SkipForward, SlidersHorizontal, X } from "lucide-react";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Stars } from "../ui.tsx";
import { curl, nameOf, pagesOf, spreadsOf, type Face, type Spread } from "../../shared/spreads.ts";
import { closeOr, toggleFull, useIdle, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";
import { openPages, type PageImage, type PageSource } from "./pages.ts";

type Mode = "auto" | "simple" | "double" | "bande";
const STRIPS = 14;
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
/** Le dessin d'une page dans son cadre ; `shift` montre une bande de la feuille qui tourne. */
function Sheet({ src, face, w, h, left, shift = 0 }: { src: PageSource; face: Face | null; w: number; h: number; left: boolean; shift?: number }) {
  const p = usePage(src, face?.i);
  if (!face) return null;
  const wide = face.half !== undefined;
  return <span className="mg-paper" style={{ width: w, height: h, left: -shift }}>
    {p ? <img src={p.url} alt="" draggable={false} style={{ width: wide ? w * 2 : w, height: h, left: wide && face.half ? -w : 0, objectPosition: wide ? "center" : left ? "right center" : "left center" }} /> : <i className="mg-wait" />}
  </span>;
}

interface Turn { a: number; b: number; dir: 1 | -1; t: number }

export function MangaReader(props: ReaderProps) {
  const { run } = useStore();
  const [src, setSrc] = useState<PageSource | null>(null);
  useEffect(() => {
    let s: PageSource | null = null, on = true;
    void run(openPages(props.item, props.file)).then((x) => { if (!x) { if (on) props.onClose(); return; } if (!on) { x.close(); return; } s = x; setSrc(x); });
    return () => { on = false; s?.close(); };
  }, []);
  return src ? <Book {...props} src={src} /> : <div className="comic"><header className="r-top"><button className="icon" onClick={props.onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button><b>{props.item.title}</b></header><div className="spin" /></div>;
}

function Book({ item, file, onClose, onNext, src }: ReaderProps & { src: PageSource }) {
  const { run } = useStore();
  const count = src.count;
  const [mode, setMode] = useStored<Mode>(`bd-mode-${item.id}`, "auto");
  // les mangas se lisent de droite à gauche
  const [rtl, setRtl] = useStored(`bd-sens-${item.id}`, item.kind === "manga");
  const [cover, setCover] = useStored(`bd-couv-${item.id}`, true);
  const [ground, setGround] = useStored("bd-fond", "noir");
  const [warm, setWarm] = useStored("bd-papier", 0);
  const [page, setPage] = useState(() => (file.position && !file.position.done ? clamp(file.position.value - 1, 0, count - 1) : 0));
  const [wide, setWide] = useState<Record<number, boolean>>({});
  const [ratio, setRatio] = useState(0.69);
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const [tune, setTune] = useState(false);
  const [all, setAll] = useState(false);
  const [ending, setEnding] = useState(false);
  const [peek, setPeek] = useState<number | null>(null);
  const pos = usePosition(item, file, 3000, "readTime");
  const idle = useIdle(2600, tune || all || peek !== null || ending);
  const stage = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);

  const scroll = mode === "bande";
  const double = mode === "double" || (mode === "auto" && size.w / size.h > 1.12);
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
  const pad = 28;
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

  // ---- la feuille qui tourne ----
  const [turn, setTurn] = useState<Omit<Turn, "t"> | null>(null);
  const live = useRef<(Turn & { v: number; goal: number | null }) | null>(null);
  const raf = useRef(0);
  const book = useRef<HTMLDivElement>(null);
  const calm = useMemo(() => matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const shiftOf = (s?: Spread) => (!s ? 0 : !double ? (rtl ? pw / 2 : -pw / 2) : s.first && s.second ? 0 : (s.first ? 1 : -1) * (rtl ? -1 : 1) * (pw / 2));
  /** Écrit la position de la feuille directement à l'écran, sans repasser par React. */
  const paint = () => {
    const n = book.current, L = live.current;
    if (!n) return;
    const ease = L ? L.t * L.t * (3 - 2 * L.t) : 0;
    const from = shiftOf(spreads[L ? L.a : at]), to = shiftOf(spreads[L ? L.b : at]);
    n.style.transform = `translateX(${from + (to - from) * ease}px)`;
    const leaf = n.querySelector<HTMLElement>(".mg-leaf");
    if (!L || !leaf) return;
    const angles = curl(L.t, STRIPS);
    let before = 0, k = 0;
    for (let s = leaf.firstElementChild as HTMLElement | null; s; s = s.querySelector<HTMLElement>(":scope > .mg-strip")) {
      s.style.transform = `rotateY(${(rtl ? 1 : -1) * (angles[k] - before)}deg)`;
      s.style.setProperty("--dark", String(Math.sin((angles[k] * Math.PI) / 180) * 0.42));
      before = angles[k++];
    }
    const lift = Math.sin(Math.PI * L.t);
    n.style.setProperty("--lift", String(lift));
    n.style.setProperty("--gone", String(double ? 1 : 1 - clamp((L.t - 0.42) / 0.4, 0, 1)));
  };
  useLayoutEffect(paint);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const begin = (dir: 1 | -1, to = at + dir): boolean => {
    if (live.current) finish();
    if (!spreads[to]) return false;
    const [a, b] = dir > 0 ? [at, to] : [to, at];
    live.current = { a, b, dir, t: dir > 0 ? 0 : 1, v: 0, goal: null };
    setTurn({ a, b, dir });
    if (zoom.current.k > 1) setZoom(1, 0, 0, true);
    return true;
  };
  const finish = () => {
    const L = live.current;
    cancelAnimationFrame(raf.current);
    if (!L) return;
    const goal = L.goal ?? Math.round(L.t);
    live.current = null;
    setTurn(null);
    const land = pagesOf(spreads[goal ? L.b : L.a]);
    if (land.length && !land.includes(page)) setPage(land[0]);
  };
  const release = (goal: number, v = 0) => {
    const L = live.current;
    if (!L) return;
    L.goal = goal; L.v = v;
    if (calm) { finish(); return; }
    let lastT = 0;
    const tick = (now: number) => {
      if (live.current !== L) return;
      const dt = Math.min(0.032, lastT ? (now - lastT) / 1000 : 0.016);
      lastT = now;
      // ressort sans rebond
      const w = 9.5;
      L.v += (-2 * w * L.v - w * w * (L.t - goal)) * dt;
      L.t = clamp(L.t + L.v * dt, 0, 1);
      paint();
      if (Math.abs(L.t - goal) < 0.004 && Math.abs(L.v) < 0.05) finish();
      else raf.current = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(tick);
  };
  const over = () => { if (onNext) onNext(); else setEnding(true); };
  const move = (d: 1 | -1) => {
    if (scroll) { stage.current?.scrollBy({ top: d * stage.current.clientHeight * 0.85, behavior: "smooth" }); return; }
    if (ending) { if (d < 0) setEnding(false); return; }
    // une touche pendant qu'une page tourne : on termine celle-ci et on enchaîne
    const L = live.current;
    if (L) { const goal = L.goal ?? Math.round(L.t), k = (goal ? L.b : L.a) + d; finish(); if (spreads[k]) setPage(pagesOf(spreads[k])[0]); return; }
    if (begin(d)) release(d > 0 ? 1 : 0);
    else if (d > 0) over();
  };
  const jump = (i: number) => {
    i = clamp(i, 0, count - 1);
    setAll(false); setEnding(false);
    if (scroll) { setPage(i); stage.current?.querySelector(`[data-p="${i}"]`)?.scrollIntoView(); return; }
    const to = spreads.findIndex((s) => pagesOf(s).includes(i));
    if (to < 0 || to === at) return;
    if (begin(to > at ? 1 : -1, to)) release(to > at ? 1 : 0);
  };

  // ---- souris et trackpad ----
  const drag = useRef<{ x: number; y: number; lx: number; lt: number; v: number; kind: "" | "page" | "pan"; zx: number; zy: number } | null>(null);
  const forward = rtl ? 1 : -1; // sens de la main pour avancer
  const down = (e: React.PointerEvent) => {
    if (scroll || e.button !== 0 || (e.target as HTMLElement).closest("button, input")) return;
    setTune(false);
    drag.current = { x: e.clientX, y: e.clientY, lx: e.clientX, lt: e.timeStamp, v: 0, kind: "", zx: zoom.current.x, zy: zoom.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const drive = (dx: number) => {
    const L = live.current;
    if (!L) return;
    const part = clamp((dx * forward * L.dir) / (pw * (double ? 1.7 : 1.1)), 0, 1);
    L.t = L.dir > 0 ? part : 1 - part;
    paint();
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.kind) {
      if (Math.hypot(dx, dy) < 7) return;
      if (zoomed) d.kind = "pan";
      else if (Math.abs(dx) > Math.abs(dy) && begin(dx * forward > 0 ? 1 : -1)) d.kind = "page";
      else { drag.current = null; return; }
    }
    if (d.kind === "pan") setZoom(zoom.current.k, d.zx + dx, d.zy + dy);
    else {
      const dt = e.timeStamp - d.lt;
      if (dt > 0) { d.v += ((e.clientX - d.lx) / dt - d.v) * 0.4; d.lx = e.clientX; d.lt = e.timeStamp; }
      drive(dx);
    }
  };
  const clicks = useRef(0);
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "page") {
      const L = live.current;
      if (!L) return;
      const v = e.timeStamp - d.lt < 90 ? d.v * forward : 0; // px/ms, positif en avançant
      const goal = Math.abs(v) > 0.35 ? (v > 0 ? 1 : 0) : L.t > 0.5 ? 1 : 0;
      release(goal, clamp((v * 1000) / (pw * 1.7), -6, 6));
      return;
    }
    if (d.kind || e.type === "pointercancel") return;
    // clic simple sur un côté : tourner ; double clic : zoom. On n'attend que si un zoom est possible au centre.
    const x = (e.clientX - e.currentTarget.getBoundingClientRect().left) / size.w;
    if (e.detail > 1 || zoomed) return;
    if (x < 0.36 || x > 0.64) { clearTimeout(clicks.current); const right = x > 0.5; move(right !== rtl ? 1 : -1); }
  };
  const wheel = useRef({ sum: 0, spent: false, timer: 0 });
  useEffect(() => {
    const n = stage.current!;
    const f = (e: WheelEvent) => {
      if (e.ctrlKey) { e.preventDefault(); if (!scroll) zoomAt(zoom.current.k * Math.exp(-e.deltaY * 0.012), e.clientX, e.clientY); return; }
      if (scroll) return;
      e.preventDefault();
      if (zoom.current.k > 1) { setZoom(zoom.current.k, zoom.current.x - e.deltaX, zoom.current.y - e.deltaY); return; }
      const w = wheel.current;
      clearTimeout(w.timer);
      w.timer = window.setTimeout(() => {
        // les doigts ont quitté le trackpad
        if (!w.spent && live.current && live.current.goal === null) release(live.current.dir > 0 ? (live.current.t > 0.3 ? 1 : 0) : live.current.t < 0.7 ? 0 : 1);
        w.sum = 0; w.spent = false;
      }, 110);
      if (w.spent) return;
      const flat = Math.abs(e.deltaX) >= Math.abs(e.deltaY);
      const d = flat ? -e.deltaX : -e.deltaY * forward;
      w.sum += d;
      if (!live.current) {
        if (Math.abs(w.sum) < 4) return;
        if (!begin(w.sum * forward > 0 ? 1 : -1)) { if (w.sum * forward > 60) { w.spent = true; over(); } return; }
      }
      const L = live.current!;
      if (L.goal !== null) { w.spent = true; return; }
      drive(w.sum);
      if (L.dir > 0 ? L.t > 0.4 : L.t < 0.6) { w.spent = true; release(L.dir > 0 ? 1 : 0, L.dir * 2.4); }
    };
    n.addEventListener("wheel", f, { passive: false });
    return () => n.removeEventListener("wheel", f);
  });

  useKeys({
    ArrowLeft: () => move(rtl ? 1 : -1), ArrowRight: () => move(rtl ? -1 : 1), " ": () => move(1), PageDown: () => move(1), PageUp: () => move(-1),
    ArrowDown: () => (scroll ? stage.current?.scrollBy({ top: 160 }) : move(1)), ArrowUp: () => (scroll ? stage.current?.scrollBy({ top: -160 }) : move(-1)),
    Home: () => jump(0), End: () => jump(count - 1), f: toggleFull, n: () => onNext?.(), g: () => setAll(!all), "+": () => setZoom(zoom.current.k * 1.4, zoom.current.x * 1.4, zoom.current.y * 1.4, true), "-": () => setZoom(zoom.current.k / 1.4, zoom.current.x / 1.4, zoom.current.y / 1.4, true),
    Escape: () => (all ? setAll(false) : tune ? setTune(false) : zoomed ? setZoom(1, 0, 0, true) : closeOr(onClose)()),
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

  // ---- la bande de vignettes ----
  const cells = Math.min(count, clamp(Math.floor((Math.min(size.w * 0.62, 760) - 12) / 34), 6, 26));
  const sample = useMemo(() => Array.from({ length: cells }, (_, k) => Math.round((k * (count - 1)) / Math.max(1, cells - 1))), [cells, count]);
  const pageAt = (x: number) => { const r = strip.current!.getBoundingClientRect(); const f = clamp((x - r.left) / r.width, 0, 1); return Math.round((rtl && !scroll ? 1 - f : f) * (count - 1)); };
  const f = (peek ?? page) / Math.max(1, count - 1), place = rtl && !scroll ? 1 - f : f;
  const shownSpread = peek === null ? spread : spreads.find((s) => pagesOf(s).includes(peek));
  const label = scroll ? String((peek ?? page) + 1) : nameOf(shownSpread);

  const A = turn ? spreads[turn.a] : spread, B = turn ? spreads[turn.b] : null;
  // sous la feuille : d'un côté l'ancienne page, de l'autre celle qu'on découvre
  const under = { first: A?.first ?? null, second: B ? B.second : A?.second ?? null };
  const side = (name: "first" | "second") => {
    const left = (name === "first") !== rtl, face = under[name];
    return <div className={`mg-side ${left ? "l" : "r"}${face ? "" : " none"}`} style={{ width: pw, height: ph, left: left ? 0 : pw }}><Sheet src={src} face={face} w={pw} h={ph} left={left} />{face && <i className="mg-gutter" />}{B && face && <i className="mg-cast" />}</div>;
  };
  const strips = (k: number): React.ReactNode => {
    if (k >= STRIPS || !B) return null;
    const sw = pw / STRIPS;
    // la bande k part de la reliure ; à gauche ou à droite selon le sens
    const frontShift = rtl ? pw - (k + 1) * sw : k * sw, backShift = rtl ? k * sw : pw - (k + 1) * sw;
    return <div className="mg-strip" style={{ width: sw + 0.7, height: ph, [rtl ? "right" : "left"]: k ? sw : 0, transformOrigin: rtl ? "right" : "left" }}>
      <span className="mg-face"><Sheet src={src} face={A?.second ?? null} w={pw} h={ph} left={rtl} shift={frontShift} />{!A?.second && <b />}<i /></span>
      <span className="mg-face back"><Sheet src={src} face={B.first} w={pw} h={ph} left={!rtl} shift={backShift} />{!B.first && <b />}<i /></span>
      {strips(k + 1)}
    </div>;
  };

  return (
    <div className={`comic manga ${ground}${idle ? " idle" : ""}${turn ? " turning" : ""}`} style={{ "--warm": warm / 100 } as React.CSSProperties}>
      <header className="r-top">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button><span className="mg-title"><b>{item.title}</b>{item.files.length > 1 && <small>{file.label}</small>}</span><span className="grow" />
        <button className="icon" aria-label="Réglages de lecture" title="Réglages de lecture" aria-expanded={tune} onClick={() => setTune(!tune)}><SlidersHorizontal size={18} /></button>
        <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
      </header>
      {tune && <div className="mg-tune glass" role="group" aria-label="Réglages de lecture">
        <Choice label="Affichage" value={mode} onChange={(v) => setMode(v as Mode)} options={[["auto", "Auto"], ["simple", "Une page"], ["double", "Double"], ["bande", "Défilement"]]} />
        {!scroll && <Choice label="Sens de lecture" value={rtl ? "rtl" : "ltr"} onChange={(v) => setRtl(v === "rtl")} options={[["rtl", "Droite à gauche"], ["ltr", "Gauche à droite"]]} />}
        {double && !scroll && <Choice label="Première page" value={cover ? "seule" : "paire"} onChange={(v) => setCover(v === "seule")} options={[["seule", "Seule"], ["paire", "Avec la suivante"]]} />}
        <Choice label="Fond" value={ground} onChange={setGround} options={[["noir", "Noir"], ["gris", "Gris"], ["clair", "Clair"]]} />
        <label className="mg-warm"><span>Papier chaud</span><input type="range" min={0} max={60} value={warm} style={{ "--p": `${warm / 0.6}%` } as React.CSSProperties} onChange={(e) => setWarm(Number(e.target.value))} /></label>
      </div>}

      <div ref={stage} className={scroll ? "pages bande" : "mg-stage"} data-page={page + 1} onPointerDown={down} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up}
        onDoubleClick={(e) => { if (!scroll && !(e.target as HTMLElement).closest("button")) { if (zoomed) setZoom(1, 0, 0, true); else { const x = e.clientX / size.w; if (x > 0.3 && x < 0.7) zoomAt(2.2, e.clientX, e.clientY, true); } } }}>
        {scroll ? Array.from({ length: count }, (_, i) => <Band key={i} src={src} i={i} ratio={ratio} />)
          : <div ref={lens} className={zoomed ? "mg-lens zoomed" : "mg-lens"}><div ref={book} className="mg-book" style={{ width: pw * 2, height: ph }}>
              {side("first")}{side("second")}
              {turn && <div className="mg-leaf" style={{ width: pw, height: ph, left: rtl ? 0 : pw }}>{strips(0)}</div>}
            </div></div>}
      </div>

      <footer className="mg-bar">
        <button className="mg-round glass" aria-label="Toutes les pages" title="Toutes les pages" aria-pressed={all} onClick={() => setAll(!all)}><LayoutGrid size={18} /></button>
        <div className="mg-strip-wrap glass">
          <span className={peek === null ? "mg-pill" : "mg-pill up"} style={{ "--f": place } as React.CSSProperties}>
            {peek !== null && <span className="mg-peek">{(scroll ? [peek] : rtl ? [...pagesOf(shownSpread)].reverse() : pagesOf(shownSpread)).map((i) => <Thumb key={i} src={src} i={i} />)}</span>}
            <em>{label} / {count}</em>
          </span>
          <div ref={strip} className="mg-cells" role="slider" tabIndex={0} aria-label="Page" aria-valuemin={1} aria-valuemax={count} aria-valuenow={page + 1} style={{ flexDirection: rtl && !scroll ? "row-reverse" : "row" }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setPeek(pageAt(e.clientX)); }} onPointerMove={(e) => { if (e.buttons) setPeek(pageAt(e.clientX)); }}
            onPointerUp={(e) => { const i = pageAt(e.clientX); setPeek(null); jump(i); }} onPointerCancel={() => setPeek(null)}>
            {sample.map((i) => <Thumb key={i} src={src} i={i} />)}
          </div>
          <i className="mg-here" style={{ "--f": place } as React.CSSProperties} />
        </div>
        {onNext && <button className="mg-round glass" aria-label="Tome suivant" title="Tome suivant" onClick={onNext}><SkipForward size={18} /></button>}
      </footer>

      {all && <div className="mg-all" role="dialog" aria-label="Toutes les pages"><header><h2>{item.files.length > 1 ? `${item.title}, ${file.label}` : item.title}</h2><button className="icon" aria-label="Fermer les pages" onClick={() => setAll(false)}><X size={18} /></button></header>
        <div className="mg-grid" dir={rtl ? "rtl" : "ltr"}>{Array.from({ length: count }, (_, i) => <button key={i} aria-current={pagesOf(spread).includes(i) || undefined} aria-label={`Page ${i + 1}`} ref={i === page ? (n) => n?.scrollIntoView({ block: "center" }) : undefined} onClick={() => jump(i)}><Thumb src={src} i={i} lazy /><small>{i + 1}</small></button>)}</div></div>}
      {ending && <div className="mg-end"><div className="glass"><h2>Tu as fini</h2><p>{item.title}{item.files.length > 1 ? `, ${file.label}` : ""}</p><Stars value={item.rating} size={34} onChange={(rating) => void run(api.update(item.id, { rating }))} /><div className="row"><button onClick={() => setEnding(false)}>Revenir à la page</button><button className="primary" onClick={onClose}>Fermer</button></div></div></div>}
    </div>
  );
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange(v: string): void }) {
  return <div className="mg-choice"><span>{label}</span><span className="seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</span></div>;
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
