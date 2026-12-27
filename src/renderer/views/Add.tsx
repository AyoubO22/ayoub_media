import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, Download, Search } from "lucide-react";
import type { CatalogResult, Kind, Status, ZlibBook } from "../../shared/types.ts";
import { KINDS, kindInfo, norm, statusLabel } from "../../shared/kinds.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover, Dialog } from "../ui.tsx";
import { showPane } from "./Prefs.tsx";

const ZLIB_LANGUAGES = [
  ["", "Toutes les langues"], ["french", "Français"], ["english", "English"], ["spanish", "Español"],
  ["portuguese", "Português"], ["german", "Deutsch"], ["italian", "Italiano"], ["dutch", "Nederlands"],
  ["russian", "Русский"], ["chinese", "中文"], ["japanese", "日本語"], ["korean", "한국어"],
  ["arabic", "العربية"], ["polish", "Polski"], ["turkish", "Türkçe"], ["hindi", "हिन्दी"],
] as const;
const zlibLanguageName = (language?: string) => ZLIB_LANGUAGES.find(([value]) => value && value === language?.toLowerCase())?.[1] ?? language?.toUpperCase();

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
  const { adding, add, open, play, run, items, settings, go } = useStore();
  const kind = adding!;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [zlibMode, setZlibMode] = useState(false);
  const [zlibLanguage, setZlibLanguage] = useState("french");
  const [zlibState, setZlibState] = useState<{ list: ZlibBook[]; busy: boolean; error: string; done: string }>({ list: [], busy: false, error: "", done: "" });
  const state = useCatalog(kind, q);
  useEffect(() => {
    if (!zlibMode || kind !== "livre") return;
    const query = q.trim();
    if (query.length < 2) { setZlibState({ list: [], busy: false, error: "", done: "" }); return; }
    let active = true;
    setZlibState((s) => ({ ...s, busy: true, error: "" }));
    const timer = setTimeout(async () => {
      try {
        const list = await api.zlibSearch(query, zlibLanguage);
        if (active) setZlibState({ list, busy: false, error: "", done: query });
      } catch (e) { if (active) setZlibState({ list: [], busy: false, error: (e as Error).message, done: query }); }
    }, 450);
    return () => { active = false; clearTimeout(timer); };
  }, [zlibMode, kind, q, zlibLanguage]);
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
    <Dialog wide title="Ajouter" onClose={() => add(null)}>
      <div className="seg" role="group" aria-label="Type">{KINDS.map((k) => <button key={k.id} aria-pressed={k.id === kind} onClick={() => { add(k.id); if (k.id !== "livre") setZlibMode(false); }}>{k.plural}</button>)}</div>
      {kind === "livre" && <div className="seg book-sources" role="group" aria-label="Source de recherche"><button aria-pressed={!zlibMode} onClick={() => setZlibMode(false)}>Catalogues</button><button aria-pressed={zlibMode} onClick={() => setZlibMode(true)}>Z-Library</button></div>}
      <div className="bigsearch"><Search size={18} /><input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Titre du ${kindInfo(kind).one}`.replace("du série", "de la série").replace("du anime", "de l'anime")} aria-label="Titre à chercher" /></div>
      {noKey && !q && <p className="hint">Sans clé TMDB, les résultats sont en anglais. <button className="link" onClick={() => { add(null); showPane("catalogues"); go("reglages"); }}>Ajouter une clé gratuite</button></p>}
      {zlibMode ? <>
        <p className="hint">Installe <code>zlib-cli</code> avec Homebrew, puis lance <code>zlib login</code> dans Terminal. <button className="link" onClick={() => void run(api.openUrl("https://github.com/heartleo/zlib#quick-start"))}>Configuration de zlib</button></p>
        <label className="zlib-language"><span>Langue des livres</span><select aria-label="Langue des livres" value={zlibLanguage} onChange={(e) => setZlibLanguage(e.target.value)}>{ZLIB_LANGUAGES.map(([value, label]) => <option key={value || "all"} value={value}>{label}</option>)}</select></label>
        <div className="results" aria-busy={zlibState.busy}>
          {zlibState.busy && <p className="none">Recherche…</p>}
          {zlibState.error && <p className="none error">{zlibState.error}</p>}
          {zlibState.done && !zlibState.busy && !zlibState.error && !zlibState.list.length && <p className="none">Aucun EPUB trouvé pour « {zlibState.done} ».</p>}
          <ul>{zlibState.list.map((book) => <li key={book.id}>
            <span className="thumb"><span className="book-result-cover"><BookOpen size={19} /></span></span>
            <span className="what"><b>{book.title}</b><small>{[book.creator, book.year, zlibLanguageName(book.language)].filter(Boolean).join(", ")}</small></span>
            <button disabled={Boolean(busy)} onClick={async () => { setBusy(book.id); const result = await run(api.zlibDownload(book.id)); setBusy(""); if (result) { add(null); open(result.item.id); play({ item: result.item.id, file: result.file.id }); } }}><Download size={14} /> {busy === book.id ? "Téléchargement…" : "Télécharger et lire"}</button>
          </li>)}</ul>
        </div>
      </> : <Results kind={kind} state={state} action={(r) => {
        const have = items.find((i) => i.source?.catalog === r.catalog && i.source.id === r.id);
        if (have) return <button onClick={() => { add(null); open(have.id); }}><Check size={14} /> Déjà là</button>;
        return <span className="row">{(["envie", "encours", "termine"] as Status[]).map((s) => <button key={s} disabled={Boolean(busy)} onClick={() => put(r, s)}>{statusLabel(kind, s)}</button>)}</span>;
      }} />}
      {q.trim() && !state.busy && <footer><button onClick={manual}>Créer « {q.trim()} » à la main</button></footer>}
    </Dialog>
  );
}
