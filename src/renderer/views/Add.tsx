import { useEffect, useRef, useState } from "react";
import { Check, Pause, Play, Search } from "lucide-react";
import type { CatalogResult, Kind, Status } from "../../shared/types.ts";
import { KINDS, kindInfo, norm, statusLabel } from "../../shared/kinds.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover, Dialog } from "../ui.tsx";

export function useCatalog(kind: Kind, q: string) {
  const [state, set] = useState<{ list: CatalogResult[]; busy: boolean; error: string; done: string }>({ list: [], busy: false, error: "", done: "" });
  const turn = useRef(0);
  useEffect(() => {
    const me = ++turn.current;
    if (q.trim().length < 2) { set({ list: [], busy: false, error: "", done: "" }); return; }
    set((s) => ({ ...s, list: [], busy: true, error: "" }));
    const t = setTimeout(async () => {
      try {
        const list = await api.search(kind, q.trim());
        if (me === turn.current) set({ list, busy: false, error: "", done: q });
      } catch (e) { if (me === turn.current) set({ list: [], busy: false, error: (e as Error).message, done: q }); }
    }, 450);
    return () => clearTimeout(t);
  }, [kind, q]);
  return state;
}

export function Results({ kind, state, action }: { kind: Kind; state: ReturnType<typeof useCatalog>; action(r: CatalogResult): React.ReactNode }) {
  return (
    <div className="results" aria-busy={state.busy}>
      {state.busy && <p className="none">Recherche…</p>}
      {state.error && <p className="none error">{state.error}</p>}
      {state.done && !state.busy && !state.error && !state.list.length && <p className="none">Aucun résultat pour « {state.done.trim()} ».</p>}
      <ul>{state.list.map((r, n) => (
        <li key={r.catalog + r.id} style={{ "--n": Math.min(n, 12) } as React.CSSProperties}>
          <span className="thumb">{r.image ? <img src={r.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <Cover item={{ title: r.title, kind }} />}</span>
          <span className="what"><b>{r.title}</b><small>{[r.creator, r.year].filter(Boolean).join(", ")}</small>{r.originalTitle && norm(r.originalTitle) !== norm(r.title) && <small>{r.originalTitle}</small>}</span>
          {action(r)}
        </li>
      ))}</ul>
    </div>
  );
}

export function AddDialog() {
  const { adding, add, open, run, items, settings, go } = useStore();
  const kind = adding!;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const state = useCatalog(kind, q);
  const put = async (r: CatalogResult, status: Status) => {
    if (busy) return;
    setBusy(r.id);
    const item = await run(api.addFromCatalog(kind, r, status));
    setBusy("");
    if (item) { add(null); open(item.id); }
  };
  const manual = async () => {
    const item = await run(api.create({ kind, title: q.trim() }));
    if (item) { add(null); open(item.id); }
  };
  const noKey = (kind === "film" || kind === "serie") && !settings.tmdbKey;
  return (
    <Dialog title="Ajouter" onClose={() => add(null)}>
      <div className="chips">{KINDS.map((k) => <button key={k.id} aria-pressed={k.id === kind} onClick={() => add(k.id)}>{k.plural}</button>)}</div>
      <div className="bigsearch"><Search size={18} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Titre du ${kindInfo(kind).one}`.replace("du série", "de la série").replace("du anime", "de l'anime")} aria-label="Titre à chercher" /></div>
      {noKey && !q && <p className="hint">Sans clé TMDB, les résultats sont en anglais. <button className="link" onClick={() => { add(null); go("reglages"); }}>Ajouter une clé gratuite</button></p>}
      <Results kind={kind} state={state} action={(r) => {
        const have = items.find((i) => i.source?.catalog === r.catalog && i.source.id === r.id);
        if (have) return <button onClick={() => { add(null); open(have.id); }}><Check size={14} /> Déjà là</button>;
        return <span className="row">{(["envie", "encours", "termine"] as Status[]).map((s) => <button key={s} disabled={Boolean(busy)} onClick={() => put(r, s)}>{statusLabel(kind, s)}</button>)}</span>;
      }} />
      {q.trim() && !state.busy && <footer><button onClick={manual}>Créer « {q.trim()} » à la main</button></footer>}
    </Dialog>
  );
}
