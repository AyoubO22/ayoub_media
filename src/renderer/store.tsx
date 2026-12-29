import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TvStatus } from "../shared/tv.ts";
import type { Item, Kind, PsnState, Root, Settings, UpdateState } from "../shared/types.ts";
import { readerFor } from "../shared/kinds.ts";
import { hasEpisodes, type Schedule, type Schedules } from "../shared/episodes.ts";
import type { SyncState } from "../shared/sync.ts";
import { api, bridge } from "./api.ts";
import { morph, openSheet } from "./motion.ts";
import { closeBook, openBook } from "./bookmotion.ts";
import { stored } from "./readers/chrome.tsx";

const BOOKS = new Set<string>(["comic", "pdf", "epub"]);

export type View = "accueil" | Kind | "journal" | "stats" | "disques" | "reglages";
export interface Away { item: string; title: string; label: string; rank: number }
interface Store {
  items: Item[]; byId: Map<string, Item>; settings: Settings; roots: Root[]; setRoots(r: Root[]): void;
  broken: { file: string; why: string }[]; libraryError: string;
  enrich: { done: number; total: number; title: string } | null;
  view: View; go(v: View): void; query: string; setQuery(q: string): void;
  openId: string | null; open(id: string | null): void;
  playing: { item: string; file: string; remoteUrl?: string; remoteSubtitle?: string; remoteReferer?: string; remoteOrigin?: string; remoteHls?: boolean; remoteFile?: Item["files"][number]; /** les chapitres en ligne, à la place des fichiers de la fiche */ chapters?: Item["files"] } | null; play(p: { item: string; file?: string; remoteUrl?: string; remoteSubtitle?: string; remoteReferer?: string; remoteOrigin?: string; remoteHls?: boolean; remoteFile?: Item["files"][number]; chapters?: Item["files"] } | null): void;
  listening: { item: string; file: string; at?: number } | null; listen(p: { item: string; file: string; at?: number } | null): void;
  /** analyse vocale en cours */
  voice: { item: string; state: SyncState } | null;
  /** calendrier des épisodes d'une série ou d'un anime */
  schedule(i: Item): Schedule | undefined;
  update: UpdateState | null; psn: PsnState | null; tv: TvStatus | null; setTv(t: TvStatus): void;
  /** parti regarder en ligne */
  away: Away | null; setAway(a: Away | null): void;
  adding: Kind | null; add(k: Kind | null): void;
  toast(msg: string, bad?: boolean): void;
  /** lance une action et affiche son erreur éventuelle */
  run<T>(p: Promise<T>): Promise<T | undefined>;
  save(patch: Partial<Settings>): Promise<void>; refresh(): Promise<void>;
}
const Ctx = createContext<Store>(null!);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<{ settings: Settings; broken: Store["broken"]; error: string } | null>(null);
  const [byId, setById] = useState<Map<string, Item>>(new Map());
  const [roots, setRoots] = useState<Root[]>([]);
  const [enrich, setEnrich] = useState<Store["enrich"]>(null);
  const [view, setView] = useState<View>("accueil");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const openRef = useRef(openId);
  openRef.current = openId;
  const open = useCallback((id: string | null) => { const from = openRef.current; if (id !== from) openSheet(from, id, () => setOpenId(id)); }, []);
  const [playing, setPlaying] = useState<Store["playing"]>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [listening, listen] = useState<Store["listening"]>(null);
  const [voice, setVoice] = useState<Store["voice"]>(null);
  const [episodes, setEpisodes] = useState<Schedules>({});
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [psn, setPsn] = useState<PsnState | null>(null);
  const [tv, setTv] = useState<TvStatus | null>(null);
  const itemsRef = useRef(byId);
  itemsRef.current = byId;
  const [away, setAway] = useState<Away | null>(null);
  const [adding, add] = useState<Kind | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; bad: boolean }[]>([]);
  const viewRef = useRef(view);
  viewRef.current = view;

  const toast = useCallback((msg: string, bad = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, msg, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 8000 : 4000);
  }, []);
  const run = useCallback(async <T,>(p: Promise<T>) => {
    try { return await p; } catch (e) { toast((e as Error).message, true); return undefined; }
  }, [toast]);
  const refresh = useCallback(async () => {
    const r = await api.init();
    setById(new Map(r.items.map((i) => [i.id, i])));
    setRoots(r.roots);
    setEpisodes(r.episodes);
    setData({ settings: r.settings, broken: r.broken, error: r.error });
  }, []);
  const go = useCallback((v: View) => { if (v !== viewRef.current || openRef.current) morph("page", () => { setView(v); setQuery(""); setOpenId(null); }); else setQuery(""); }, []);
  // vérifier avant d'ouvrir le lecteur : le disque est peut-être débranché
  const play = useCallback((p: Store["playing"]) => {
    if (!p) {
      const old = playingRef.current;
      const hide = () => { setPlaying(null); void api.releaseFiles(); };
      if (old && document.querySelector(".reader.book")) closeBook(old.item, hide); else morph("lecteur", hide);
      return;
    }
    // d'un chapitre en ligne à l'autre, la liste reste la même
    if (p.file?.startsWith("web~") && !p.chapters) p = { ...p, chapters: playingRef.current?.chapters };
    const check = p.remoteUrl || p.chapters ? Promise.resolve(true) : api.checkFile(p.item, p.file);
    void run(check).then((ok) => { if (!ok) return;
      const f = itemsRef.current.get(p.item)?.files.find((x) => x.id === p.file) ?? p.chapters?.find((x) => x.id === p.file) ?? p.remoteFile;
      const type = f && readerFor(f.path);
      if (type === "audio") { listen(p); return; }
      if (type === "video") listen(null); // pas deux sons à la fois
      const manga = itemsRef.current.get(p.item)?.kind === "manga", pages = type === "comic" || (type === "pdf" && manga);
      if (type && BOOKS.has(type)) openBook(p.item, type === "epub" ? "epub" : pages ? "manga" : "pdf", pages && stored(`bd-sens-${p.item}`, manga) === true, () => setPlaying(p)); else setPlaying(p);
    });
  }, [run]);
  const save = useCallback(async (patch: Partial<Settings>) => {
    const settings = await api.setSettings(patch);
    setData((d) => d && { ...d, settings });
  }, []);

  useEffect(() => {
    const found = (n: number) => { if (n) toast(n > 1 ? `${n} fichiers déplacés retrouvés.` : "Un fichier déplacé retrouvé."); };
    void refresh().then(() => api.heal()).then(found, () => {});
    void api.updateState().then(setUpdate);
    void api.psnState().then(setPsn);
    void api.tvStatus().then(setTv);
    return bridge.on((name, d) => {
      if (name === "items") setById((m) => {
        const next = new Map(m);
        for (const i of d.items ?? []) next.set(i.id, i);
        for (const id of d.removed ?? []) next.delete(id);
        return next;
      });
      if (name === "roots") setRoots(d);
      if (name === "moved") found(d);
      if (name === "update") setUpdate(d);
      if (name === "psn") setPsn(d);
      if (name === "tv") setTv(d);
      if (name === "enrich") setEnrich(d);
      if (name === "episodes") setEpisodes({ ...d });
      if (name === "news") toast(`${d.title}, ${d.body}`);
      if (name === "open") open(d);
      if (name === "play") play(d);
      if (name === "oops") toast(d, true);
      if (name === "sync") {
        setVoice(d.state?.state === "encours" ? d : null);
        const title = itemsRef.current.get(d.item)?.title;
        if (d.state?.state === "pret") toast(`« ${title} » est prêt à lire en écoutant.`);
        else if (d.state?.error) toast(d.state.error, true);
      }
      if (name === "go") {
        if (d === "ajouter") add(["accueil", "journal", "stats", "disques", "reglages"].includes(viewRef.current) ? "film" : (viewRef.current as Kind));
        else if (d === "recherche") document.querySelector<HTMLInputElement>("#recherche")?.focus();
        else go(d);
      }
    });
  }, [refresh, go, toast, open, play]);

  const theme = data?.settings.theme;
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: light)");
    const set = () => { document.documentElement.dataset.cfTheme = theme === "light" || (theme !== "dark" && mq.matches) ? "light" : "dark"; };
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, [theme]);

  const schedule = useCallback((i: Item) => { const s = hasEpisodes(i.kind) ? episodes[i.id] : undefined; return s?.ref === (i.source ? `${i.source.catalog}:${i.source.id}` : i.title) ? s : undefined; }, [episodes]);
  const items = useMemo(() => [...byId.values()], [byId]);
  if (!data) return null;
  return (
    <Ctx.Provider value={{ items, byId, settings: data.settings, broken: data.broken, libraryError: data.error, roots, setRoots, enrich, view, go, query, setQuery, openId, open, playing, play, listening, listen, voice, schedule, update, psn, tv, setTv, away, setAway, adding, add, toast, run, save, refresh }}>
      {children}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={t.bad ? "toast bad" : "toast"}>{t.msg}</div>)}</div>
    </Ctx.Provider>
  );
}
