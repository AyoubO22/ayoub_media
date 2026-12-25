import { useEffect, useRef, useState } from "react";
import type { FilePosition, Item, MediaFile } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";

export interface ReaderProps { item: Item; file: MediaFile; onClose(): void; onNext?: () => void; /** passer au livre en 3D */ on3d?: () => void }

let writing: Promise<unknown> = Promise.resolve();
/** Attend que la dernière position soit écrite (un lecteur qui se ferme l'écrit en partant). */
export const positionSaved = () => writing;

/** Enregistre la position : au plus toutes les `every` ms, et toujours en quittant. */
export function usePosition(item: Item, file: MediaFile, every: number, count?: "readTime") {
  const touch = useTime(item.id, count);
  const { run } = useStore();
  const st = useRef({ last: 0, pending: null as Omit<FilePosition, "at"> | null, timer: 0 });
  const flush = () => {
    clearTimeout(st.current.timer);
    st.current.timer = 0;
    const p = st.current.pending;
    if (!p) return;
    st.current.pending = null;
    st.current.last = Date.now();
    writing = run(api.savePosition(item.id, file.id, p));
  };
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => { window.removeEventListener("beforeunload", flush); flush(); };
  }, []);
  const save = (p: Omit<FilePosition, "at">) => {
    touch();
    st.current.pending = p;
    if (!st.current.timer) st.current.timer = window.setTimeout(flush, Math.max(0, st.current.last + every - Date.now()));
  };
  return { save, flush };
}

/** Compte le temps de lecture réel : fenêtre visible, et un geste dans les 3 dernières minutes. */
function useTime(id: string, field?: "readTime") {
  const last = useRef(Date.now());
  const touch = () => { last.current = Date.now(); };
  useEffect(() => {
    if (!field) return;
    let sum = 0, tick = Date.now();
    const flush = () => { if (sum >= 1) { void api.addTime(id, field, sum).catch(() => {}); sum = 0; } };
    const t = setInterval(() => {
      const now = Date.now();
      // un Mac mis en veille ne lit pas
      if (!document.hidden && now - last.current < 180_000 && now - tick < 15_000) sum += (now - tick) / 1000;
      tick = now;
      if (sum >= 60) flush();
    }, 1000);
    const ev = ["pointermove", "keydown", "wheel"] as const;
    for (const e of ev) window.addEventListener(e, touch, { passive: true });
    window.addEventListener("beforeunload", flush);
    return () => { clearInterval(t); for (const e of ev) window.removeEventListener(e, touch); window.removeEventListener("beforeunload", flush); flush(); };
  }, []);
  return touch;
}

/** Raccourcis du lecteur, ignorés quand on tape dans un champ. */
export function useKeys(map: Record<string, () => void>) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("input:not([type=range]), select, textarea") && e.key !== "Escape") return;
      if (el.closest("button") && (e.key === " " || e.key === "Enter")) return;
      const act = ref.current[e.key] ?? ref.current[e.key.toLowerCase()];
      if (act) { e.preventDefault(); act(); }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
}

export const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.querySelector(".reader")?.requestFullscreen(); };
export const closeOr = (onClose: () => void) => () => { if (document.fullscreenElement) void document.exitFullscreen(); else onClose(); };

/** Les commandes s'effacent après un moment sans bouger. */
export function useIdle(ms: number, hold: boolean) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t = 0;
    const wake = () => { setIdle(false); clearTimeout(t); if (!hold) t = window.setTimeout(() => setIdle(true), ms); };
    wake();
    const ev = ["pointermove", "pointerdown", "keydown", "focusin"] as const;
    for (const e of ev) window.addEventListener(e, wake);
    return () => { clearTimeout(t); for (const e of ev) window.removeEventListener(e, wake); };
  }, [ms, hold]);
  return idle;
}
export function useStored<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { return JSON.parse(localStorage.getItem(key)!) ?? init; } catch { return init; } });
  return [v, (x) => { set(x); localStorage.setItem(key, JSON.stringify(x)); }];
}
