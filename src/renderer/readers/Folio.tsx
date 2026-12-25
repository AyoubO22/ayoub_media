import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, bridge } from "../api.ts";
import { useStore } from "../store.tsx";
import { readerFor } from "../../shared/kinds.ts";
import { closeOr, toggleFull, useKeys, usePosition, type ReaderProps } from "./common.tsx";

let gl: boolean | undefined;
/** La 3D demande WebGL 2 ; sans lui, on garde la lecture classique. */
export function has3d(): boolean {
  if (gl === undefined) {
    const c = document.createElement("canvas").getContext("webgl2");
    gl = Boolean(c);
    c?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return gl;
}

/** Le livre en 3D : Folio tourne dans son propre cadre et nous dit où on en est. */
export function FolioReader({ item, file, onClose, onClassic }: ReaderProps & { onClassic(): void }) {
  const { toast } = useStore();
  const epub = readerFor(file.path) === "epub";
  const [src, setSrc] = useState("");
  const [part, setPart] = useState(0);
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const pos = usePosition(item, file, 3000, "readTime");
  const live = useRef({ pos, onClose, onClassic });
  live.current = { pos, onClose, onClassic };

  useEffect(() => {
    let on = true;
    const off = bridge.on((name, d) => { if (name === "pages" && d.file === file.id) setPart(d.part); });
    api.bookPages(item.id, file.id).then(() => {
      if (!on) return;
      const p = file.position && !file.position.done ? file.position : undefined;
      const q = new URLSearchParams({ ref: `${item.id}/${file.id}`, src: `app://local/pages/${encodeURIComponent(item.id)}/${file.id}`, title: item.files.filter((f) => ["pdf", "epub"].includes(readerFor(f.path))).length > 1 ? `${item.title}, ${file.label}` : item.title, author: item.creator ?? "" });
      const [, at, of] = p?.loc?.match(/^folio:(\d+)\/(\d+)/) ?? [];
      if (of) q.set("of", of); // le livre a pu être remis en pages depuis
      if (p && (at || !epub)) q.set("page", at ?? String(p.value));
      else if (p) q.set("part", String(p.value / 100));
      if (document.documentElement.dataset.cfTheme !== "light") q.set("sombre", "1");
      setSrc(`app://local/folio/index.html?${q}`);
    }, (e) => { if (on) { toast(e.message, true); live.current.onClassic(); } });
    return () => { on = false; off(); };
  }, []);

  useEffect(() => {
    if (!src) return;
    let alive = false, opened = false, touched = 0;
    // pas de 3D sur ce Mac, ou livre que Folio refuse : la lecture classique prend le relais
    const give = (why: string) => { toast(why, true); live.current.onClassic(); };
    const late = window.setTimeout(() => { if (!alive) give("La vue 3D ne démarre pas : lecture classique."); }, 25_000);
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin) return;
      const m = e.data as { folio: string; page: number; seen: number; pages: number; text?: string };
      if (m.folio === "alive") { alive = true; if (e.timeStamp - touched > 1000) { touched = e.timeStamp; window.dispatchEvent(new Event("pointermove")); } }
      else if (m.folio === "open") { opened = true; setOpen(true); frame.current?.focus(); }
      else if (m.folio === "page") {
        const done = m.seen >= m.pages;
        live.current.pos.save(epub ? { value: done ? 100 : Math.round(((m.page - 1) / Math.max(1, m.pages - 1)) * 1000) / 10, total: 100, loc: `folio:${m.page}/${m.pages}`, done } : { value: m.page, total: m.pages, done });
      } else if (m.folio === "closed") live.current.onClose();
      else if (m.folio === "classic") live.current.onClassic();
      else if (m.folio === "full") toggleFull();
      else if (m.folio === "error") { console.warn("[folio]", m.text); if (!opened) give(`La vue 3D n'a pas pu ouvrir ce livre : lecture classique. (${m.text})`); }
    };
    const full = () => frame.current?.contentWindow?.postMessage(document.fullscreenElement ? "plein" : "fenetre", location.origin);
    window.addEventListener("message", hear);
    document.addEventListener("fullscreenchange", full);
    return () => { clearTimeout(late); window.removeEventListener("message", hear); document.removeEventListener("fullscreenchange", full); };
  }, [src]);
  useKeys({ Escape: closeOr(() => (open ? frame.current?.contentWindow?.postMessage("close", location.origin) : onClose())), f: toggleFull });

  return (
    <div className="folio">
      {src && <iframe ref={frame} src={src} title={`${item.title}, livre en 3D`} className={open ? "on" : ""} />}
      {!open && <><header className="r-top"><button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button><b>{item.title}</b></header>
        <div className="folio-wait" role="status">{epub && !src ? <><p>Mise en pages du livre. C'est à faire une seule fois.</p><span className="bar"><i style={{ width: `${part * 100}%` }} /></span></> : <><p>Le livre arrive sur la table…</p><div className="spin still" /></>}</div></>}
    </div>
  );
}
