import { useEffect, useRef, useState } from "react";
import { bookReady } from "../bookmotion.ts";
import { ChevronDown, ChevronUp, Search } from "lucide-react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { api, fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { Bar, Choice, LookIcon, Pop, Rail, Scrub, Slide, Tints, useTint, type Mark } from "./chrome.tsx";
import { closeOr, toggleFull, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
interface Entry { title: string; dest: unknown; items: Entry[] }
interface Chapter extends Mark { dest: unknown; page: number }

export default function PdfReader({ item, file, onClose, onNext }: ReaderProps) {
  const { toast } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const v = useRef<{ viewer: any; bus: any; link: any; doc: pdfjs.PDFDocumentProxy } | null>(null);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [scale, setScale] = useState(1);
  const paper = useTint();
  const [open, setOpen] = useState<"" | "toc" | "look" | "find">("");
  const thumbs = useRef(new Map<number, Promise<string>>());
  const [spread, setSpread] = useStored("pdf-pages", "simple");
  const [toc, setToc] = useState<Chapter[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState("");
  const pos = usePosition(item, file, 3000, "readTime");
  const save = useRef(pos.save);
  save.current = pos.save;

  useEffect(() => {
    const stop = new AbortController();
    let doc: pdfjs.PDFDocumentProxy | undefined;
    const task = pdfjs.getDocument({
      url: fileUrl(item.id, file.id), cMapUrl: "app://local/pdfjs/cmaps/", standardFontDataUrl: "app://local/pdfjs/standard_fonts/", wasmUrl: "app://local/pdfjs/wasm/", iccUrl: "app://local/pdfjs/iccs/",
    });
    task.onPassword = (_update: unknown, _reason: unknown) => { toast("Ce PDF est protégé par un mot de passe : ouvre-le avec Aperçu.", true); onClose(); };
    void (async () => {
      (globalThis as any).pdfjsLib = pdfjs;
      const web = await import("pdfjs-dist/web/pdf_viewer.mjs");
      doc = await task.promise;
      if (stop.signal.aborted) return;
      const bus = new web.EventBus();
      const link = new web.PDFLinkService({ eventBus: bus, externalLinkTarget: 2 });
      const find = new web.PDFFindController({ eventBus: bus, linkService: link });
      const viewer = new web.PDFViewer({ container: box.current!, eventBus: bus, linkService: link, findController: find, abortSignal: stop.signal } as any);
      link.setViewer(viewer);
      viewer.setDocument(doc);
      link.setDocument(doc);
      v.current = { viewer, bus, link, doc };
      const total = doc.numPages;
      setCount(total);
      bus.on("pagesinit", () => {
        viewer.spreadMode = spread === "double" ? 2 : 0;
        viewer.currentScaleValue = spread === "double" ? "page-fit" : "auto";
        if (spread !== "double") viewer.currentScale = Math.min(viewer.currentScale, 1.35);
        const p = file.position;
        if (p && !p.done && p.value > 1) viewer.currentPageNumber = Math.min(p.value, total);
        setPage(viewer.currentPageNumber);
        save.current({ value: viewer.currentPageNumber, total });
      });
      bus.on("pagerendered", bookReady);
      bus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => { setPage(pageNumber); save.current({ value: pageNumber, total, done: pageNumber + (viewer.spreadMode === 2 && pageNumber % 2 === 0 ? 1 : 0) >= total }); }); // côte à côte, seule la page de gauche est annoncée
      bus.on("scalechanging", ({ scale: s }: { scale: number }) => setScale(s));
      const count = ({ matchesCount: m }: any) => setHits(m?.total ? `${m.current} sur ${m.total}` : "");
      bus.on("updatefindmatchescount", count);
      bus.on("updatefindcontrolstate", (e: any) => { if (e.state === 1) setHits("Introuvable"); else count(e); });
      const flat: Chapter[] = [], d = doc;
      const pageOf = async (dest: unknown) => { const x = (typeof dest === "string" ? await d.getDestination(dest) : dest) as any[] | null; return x?.[0] === undefined ? 0 : typeof x[0] === "number" ? x[0] + 1 : (await d.getPageIndex(x[0])) + 1; };
      const walk = async (l: Entry[], depth: number) => { for (const e of l) { if (stop.signal.aborted) return; flat.push({ label: e.title.trim(), depth, dest: e.dest, page: await pageOf(e.dest).catch(() => 0) }); await walk(e.items ?? [], depth + 1); } };
      await walk(((await doc.getOutline()) ?? []) as unknown as Entry[], 0);
      if (stop.signal.aborted) return;
      setToc(flat);
      if (!item.cover) {
        const first = await doc.getPage(1);
        const vp = first.getViewport({ scale: 600 / first.getViewport({ scale: 1 }).width });
        const canvas = Object.assign(document.createElement("canvas"), { width: vp.width, height: vp.height });
        await first.render({ canvas, viewport: vp }).promise;
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
        if (blob && !stop.signal.aborted) await api.coverFromData(item.id, new Uint8Array(await blob.arrayBuffer()));
      }
    })().catch((e) => { if (!stop.signal.aborted) { toast(`PDF illisible : ${e.message}`, true); onClose(); } });
    return () => { stop.abort(); void task.destroy(); v.current = null; };
  }, []);

  const go = (n: number) => { if (v.current) v.current.viewer.currentPageNumber = Math.max(1, Math.min(count, n)); };
  const zoom = (d: number) => { if (v.current) v.current.viewer.currentScale = Math.max(0.25, Math.min(5, scale * d)); };
  const find = (again: boolean, back = false) => v.current?.bus.dispatch("find", { type: again ? "again" : "", query: q, highlightAll: true, findPrevious: back, caseSensitive: false, entireWord: false });
  const now = toc.reduce((k, c, i) => (c.page && c.page <= page && (k < 0 || c.page >= toc[k].page) ? i : k), -1);
  const thumb = (n: number) => {
    const m = thumbs.current;
    let t = m.get(n);
    if (!t) {
      t = (async () => {
        const pg = await v.current!.doc.getPage(n), vp = pg.getViewport({ scale: 300 / pg.getViewport({ scale: 1 }).width });
        const canvas = Object.assign(document.createElement("canvas"), { width: vp.width, height: vp.height });
        await pg.render({ canvas, viewport: vp }).promise;
        pg.cleanup(); // sinon chaque page scannée survolée reste décodée en mémoire
        return canvas.toDataURL("image/jpeg", 0.75);
      })();
      t.catch(() => m.delete(n));
      m.set(n, t);
      if (m.size > 60) m.delete(m.keys().next().value!);
    }
    return t;
  };
  const pageAt = (p: number) => 1 + Math.round(p * (count - 1));
  const show = (m: string) => { setSpread(m); if (v.current) { v.current.viewer.spreadMode = m === "double" ? 2 : 0; v.current.viewer.currentScaleValue = m === "double" ? "page-fit" : "auto"; } };
  const scrollBy = (d: number) => box.current?.scrollBy({ top: d * box.current.clientHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  const pop = (k: "look" | "find") => ({ open: open === k, setOpen: (x: boolean) => setOpen(x ? k : "") });
  useKeys({ ArrowLeft: () => v.current?.viewer.previousPage(), ArrowRight: () => v.current?.viewer.nextPage(), ArrowUp: () => box.current?.scrollBy({ top: -90 }), ArrowDown: () => box.current?.scrollBy({ top: 90 }), " ": () => scrollBy(0.86), PageDown: () => scrollBy(0.86), PageUp: () => scrollBy(-0.86), "+": () => zoom(1.15), "=": () => zoom(1.15), "-": () => zoom(1 / 1.15), "/": () => setOpen("find"), Home: () => go(1), End: () => go(count), f: toggleFull, n: () => onNext?.(), Escape: () => (open ? setOpen("") : closeOr(onClose)()) });
  return (
    <div className={`rd pdf ${paper.real}`} style={paper.style}>
      <Bar item={item} sub={toc[now]?.label} place={count ? `${page} / ${count}` : ""} toc={open === "toc"} onToc={toc.length ? () => setOpen(open === "toc" ? "" : "toc") : undefined} onClose={onClose}>
        <Pop label="Chercher" icon={<Search size={17} />} {...pop("find")}>
          <form className="find" onSubmit={(e) => { e.preventDefault(); find(Boolean(hits)); }}><input type="search" autoFocus placeholder="Chercher dans le livre" aria-label="Chercher dans le livre" value={q} onChange={(e) => { setQ(e.target.value); setHits(""); }} />
            {hits && <><small>{hits}</small><button type="button" className="icon" aria-label="Précédent" onClick={() => find(true, true)}><ChevronUp size={15} /></button><button className="icon" aria-label="Suivant"><ChevronDown size={15} /></button></>}</form>
        </Pop>
        <Pop label="Apparence du texte" icon={LookIcon} {...pop("look")}>
          <Tints value={paper.tint} onChange={paper.setTint} />
          <Slide label="Taille" min={40} max={300} step={5} value={Math.round(scale * 100)} show={`${Math.round(scale * 100)} %`} onChange={(n) => { if (v.current) v.current.viewer.currentScale = n / 100; }} />
          <Choice label="Pages" value={spread} onChange={show} options={[["simple", "Une page"], ["double", "Côte à côte"]]} />
        </Pop>
      </Bar>
      <div className="pdf-wrap"><div ref={box} className="pdf-box" tabIndex={0}><div className="pdfViewer" /></div></div>
      <Rail item={item} marks={toc} current={now} open={open === "toc"} setOpen={(x) => setOpen(x ? "toc" : "")} onGo={(i) => { void v.current?.link.goToDestination(toc[i].dest); }} />
      {count > 1 && <Scrub name="Position dans le livre" value={(page - 1) / (count - 1)} steps={count - 1} onGo={(p) => go(pageAt(p))} peek={async (p) => { const n = pageAt(p); return { title: toc.reduce((t, c) => (c.page && c.page <= n ? c.label : t), "") || `Page ${n}`, right: `${n} / ${count}`, img: await thumb(n).catch(() => undefined) }; }} />}
    </div>
  );
}
