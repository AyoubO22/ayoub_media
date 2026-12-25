import { useEffect, useRef, useState } from "react";
import type { FilePosition, Item, MediaFile } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";

export interface ReaderProps { item: Item; file: MediaFile; onClose(): void; onNext?: () => void }

/** Enregistre la position : au plus toutes les `every` ms, et toujours en quittant. */
export function usePosition(item: Item, file: MediaFile, every: number) {
  const { run } = useStore();
  const st = useRef({ last: 0, pending: null as Omit<FilePosition, "at"> | null, timer: 0 });
  const flush = () => {
    clearTimeout(st.current.timer);
    st.current.timer = 0;
    const p = st.current.pending;
    if (!p) return;
    st.current.pending = null;
    st.current.last = Date.now();
    void run(api.savePosition(item.id, file.id, p));
  };
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => { window.removeEventListener("beforeunload", flush); flush(); };
  }, []);
  const save = (p: Omit<FilePosition, "at">) => {
    st.current.pending = p;
    if (!st.current.timer) st.current.timer = window.setTimeout(flush, Math.max(0, st.current.last + every - Date.now()));
  };
  return { save, flush };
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
