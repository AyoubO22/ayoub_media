import { flushSync } from "react-dom";

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Change l'écran avec un fondu animé par le navigateur ; `kind` choisit le mouvement (voir motion.css). */
export function morph(kind: "page" | "fiche" | "lecteur", update: () => void, before?: () => void, after?: () => (() => void) | void) {
  if (!document.startViewTransition || calm() || document.hidden) { update(); return; }
  const root = document.documentElement;
  before?.();
  root.dataset.move = kind;
  let clean: (() => void) | void;
  const t = document.startViewTransition(() => { flushSync(update); clean = after?.(); });
  const end = () => { clean?.(); if (root.dataset.move === kind) delete root.dataset.move; };
  t.ready.catch(() => {});
  t.finished.then(end, end);
}

/** La pochette visible d'une œuvre dans la page (pas celle de la fiche). */
export function coverOf(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`main [data-cover="${CSS.escape(id)}"]`)].find((n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  });
}
const NAME = "view-transition-name";
/** La pochette de la grille devient celle de la fiche, et inversement. */
export function openSheet(from: string | null, to: string | null, update: () => void) {
  const a = !from && to ? coverOf(to) : undefined;
  morph("fiche", () => { a?.style.removeProperty(NAME); update(); }, () => a?.style.setProperty(NAME, "pochette"), () => {
    const b = from && !to ? coverOf(from) : undefined;
    b?.style.setProperty(NAME, "pochette");
    return () => b?.style.removeProperty(NAME);
  });
}
