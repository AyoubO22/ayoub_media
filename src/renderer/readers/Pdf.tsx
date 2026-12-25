import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Box, ChevronDown, ChevronUp, List, Maximize, Minus, Plus } from "lucide-react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { api, fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { closeOr, toggleFull, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
interface Entry { title: string; dest: unknown; items: Entry[] }

export default function PdfReader({ item, file, onClose, onNext, on3d }: ReaderProps) {
  const { toast } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const v = useRef<{ viewer: any; bus: any; link: any } | null>(null);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [scale, setScale] = useState(1);
  const [tint, setTint] = useStored("pdf-teinte", "clair");
  const [spread, setSpread] = useStored("pdf-pages", "simple");
  const [toc, setToc] = useState<Entry[]>([]);
  const [showToc, setShowToc] = useState(false);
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
      v.current = { viewer, bus, link };
      const total = doc.numPages;
      setCount(total);
      bus.on("pagesinit", () => {
        viewer.spreadMode = spread === "double" ? 2 : 0;
        viewer.currentScaleValue = spread === "double" ? "page-fit" : "auto";
        const p = file.position;
        if (p && !p.done && p.value > 1) viewer.currentPageNumber = Math.min(p.value, total);
        setPage(viewer.currentPageNumber);
        save.current({ value: viewer.currentPageNumber, total });
      });
      bus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => { setPage(pageNumber); save.current({ value: pageNumber, total, done: pageNumber >= total }); });
      bus.on("scalechanging", ({ scale: s }: { scale: number }) => setScale(s));
      const count = ({ matchesCount: m }: any) => setHits(m?.total ? `${m.current} sur ${m.total}` : "");
      bus.on("updatefindmatchescount", count);
      bus.on("updatefindcontrolstate", (e: any) => { if (e.state === 1) setHits("Introuvable"); else count(e); });
      setToc(((await doc.getOutline()) ?? []) as unknown as Entry[]);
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
  const input = useRef<HTMLInputElement>(null);
  useKeys({ ArrowLeft: () => v.current?.viewer.previousPage(), ArrowRight: () => v.current?.viewer.nextPage(), "+": () => zoom(1.15), "=": () => zoom(1.15), "-": () => zoom(1 / 1.15), "/": () => input.current?.focus(), Home: () => go(1), End: () => go(count), f: toggleFull, n: () => onNext?.(), Escape: closeOr(onClose) });
  const tree = (list: Entry[]) => <ul>{list.map((e, i) => <li key={i}><button onClick={() => { void v.current?.link.goToDestination(e.dest); }}>{e.title}</button>{e.items.length > 0 && tree(e.items)}</li>)}</ul>;
  return (
    <div className={`doc ${tint}`}>
      <header className="r-top solid">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button>
        {toc.length > 0 && <button className="icon" aria-pressed={showToc} aria-label="Sommaire" title="Sommaire" onClick={() => setShowToc(!showToc)}><List size={18} /></button>}
        <b>{item.title}</b><span className="grow" />{item.kind !== "manga" && <button className="icon" aria-label="Livre en 3D" title="Livre en 3D" onClick={on3d}><Box size={18} /></button>}
        <label className="pg"><input type="number" aria-label="Page" value={page} min={1} max={count} onChange={(e) => { const n = Number(e.target.value); if (n) go(n); }} /> / {count}</label>
        <button className="icon" aria-label="Réduire" onClick={() => zoom(1 / 1.15)}><Minus size={16} /></button><small>{Math.round(scale * 100)} %</small><button className="icon" aria-label="Agrandir" onClick={() => zoom(1.15)}><Plus size={16} /></button>
        <select aria-label="Pages affichées" value={spread} onChange={(e) => { setSpread(e.target.value); if (v.current) { v.current.viewer.spreadMode = e.target.value === "double" ? 2 : 0; v.current.viewer.currentScaleValue = e.target.value === "double" ? "page-fit" : "auto"; } e.target.blur(); }}><option value="simple">Une page</option><option value="double">Double page</option></select>
        <select aria-label="Teinte" value={tint} onChange={(e) => { setTint(e.target.value); e.target.blur(); }}><option value="clair">Clair</option><option value="sepia">Sépia</option><option value="sombre">Sombre</option></select>
        <form className="find" onSubmit={(e) => { e.preventDefault(); find(true); }}><input ref={input} type="search" placeholder="Chercher" aria-label="Chercher dans le livre" value={q} onChange={(e) => { setQ(e.target.value); setHits(""); }} onKeyDown={(e) => { if (e.key === "Enter" && !hits) { e.preventDefault(); find(false); } }} />
          {hits && <><small>{hits}</small><button type="button" className="icon" aria-label="Précédent" onClick={() => find(true, true)}><ChevronUp size={15} /></button><button className="icon" aria-label="Suivant"><ChevronDown size={15} /></button></>}</form>
        <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
      </header>
      <div className="doc-body">
        {showToc && <nav className="toc" aria-label="Sommaire">{tree(toc)}</nav>}
        <div className="pdf-wrap"><div ref={box} className="pdf-box" tabIndex={0}><div className="pdfViewer" /></div></div>
      </div>
    </div>
  );
}
