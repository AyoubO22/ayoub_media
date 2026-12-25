import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, BookOpen, CalendarDays, Clapperboard, Disc3, Gamepad2, HardDrive, House, LibraryBig, Search, Settings as Gear, Sparkles, Tv } from "lucide-react";
import { KINDS, readerFor } from "../shared/kinds.ts";
import { api, bridge } from "./api.ts";
import { follow, watched } from "../shared/episodes.ts";
import { StoreProvider, useStore, type View } from "./store.tsx";
import { Home, Journal, Stats } from "./views/Home.tsx";
import { Shelf } from "./views/Shelf.tsx";
import { Disks } from "./views/Disks.tsx";
import { Prefs } from "./views/Prefs.tsx";
import { Panel } from "./views/Panel.tsx";
import { AddDialog } from "./views/Add.tsx";
import { VideoPlayer } from "./readers/Video.tsx";
import { AudioPlayer } from "./readers/Audio.tsx";
import { FolioReader, has3d } from "./readers/Folio.tsx";
import { positionSaved, useStored } from "./readers/common.tsx";
import { MangaReader } from "./readers/Manga.tsx";
const PdfReader = lazy(() => import("./readers/Pdf.tsx"));
const EpubReader = lazy(() => import("./readers/Epub.tsx"));

const ICONS = { film: Clapperboard, serie: Tv, anime: Sparkles, manga: LibraryBig, livre: BookOpen, jeu: Gamepad2, musique: Disc3 };

function Side() {
  const { view, go, items, query, setQuery, enrich, voice, byId, update, run } = useStore();
  const link = (v: View, label: string, Icon: typeof House, n?: number) => <button key={v} aria-current={view === v && !query ? "page" : undefined} onClick={() => go(v)}>{view === v && !query && <span className="pill" />}<Icon size={17} /> {label}{n ? <i>{n}</i> : null}</button>;
  return (
    <nav className="side" aria-label="Navigation">
      <div className="drag" />
      <label className="search"><Search size={15} /><input id="recherche" type="search" placeholder="Ma bibliothèque" aria-label="Rechercher dans ma bibliothèque" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }} /></label>
      {link("accueil", "Accueil", House)}
      <hr />
      {KINDS.map((k) => link(k.id, k.plural, ICONS[k.id], items.filter((i) => i.kind === k.id).length))}
      <hr />
      {link("journal", "Journal", CalendarDays)}
      {link("stats", "Statistiques", BarChart3)}
      {link("disques", "Disques", HardDrive)}
      {link("reglages", "Réglages", Gear)}
      {update?.step === "prete" && <button className="maj" onClick={() => void run(api.updateNow())}><b>Mise à jour prête</b><small>{update.message ? "macOS l'a bloquée, voir les Réglages" : "Redémarrer pour l'installer"}</small></button>}
      {voice && <div className="enrich" role="status"><small>{voice.state.phase === "modele" ? "Modèle vocal" : "Analyse de la voix"}, {Math.floor(voice.state.part * 100)} %</small><b>{byId.get(voice.item)?.title}</b><span className="bar"><i style={{ width: `${voice.state.part * 100}%` }} /></span></div>}
      {enrich && <div className="enrich" role="status"><small>Fiche {enrich.done + 1} sur {enrich.total}</small><b>{enrich.title}</b><span className="bar"><i style={{ width: `${(enrich.done / enrich.total) * 100}%` }} /></span></div>}
    </nav>
  );
}

function Reader() {
  const { playing, byId, play, run } = useStore();
  const [style, setStyle] = useStored("livre-lecture", "3d");
  // d'un lecteur à l'autre : le premier se ferme et note la page, le second s'ouvre à cette page
  const [change, setChange] = useState("");
  useEffect(() => { if (change) void positionSaved().then(() => { setStyle(change); setChange(""); }); }, [change]);
  const item = playing && byId.get(playing.item);
  const file = item?.files.find((f) => f.id === playing!.file);
  if (!item || !file) return null;
  const type = readerFor(file.path);
  const i = item.files.indexOf(file);
  const next = item.files[i + 1];
  const book = (type === "pdf" && item.kind !== "manga") || type === "epub";
  const props = { item, file, on3d: () => setChange("3d"), onClose: () => play(null), onNext: next && readerFor(next.path) === type ? () => play({ item: item.id, file: next.id }) : undefined };
  if (type === "external") return <External onOpen={() => { play(null); void run(api.openExternal(item.id, file.id)); }} />;
  return (
    <div className="reader" key={file.id}>
      <Suspense fallback={null}>
        {book && change ? null : type === "video" ? <VideoPlayer {...props} /> : type === "comic" || (type === "pdf" && item.kind === "manga") ? <MangaReader {...props} /> : book && style === "3d" && has3d() ? <FolioReader {...props} onClassic={() => setChange("classique")} /> : type === "pdf" ? <PdfReader {...props} /> : <EpubReader {...props} />}
      </Suspense>
    </div>
  );
}
function External({ onOpen }: { onOpen(): void }) { useEffect(onOpen, []); return null; }

/** Un lecteur qui plante se ferme, sans emporter le reste de l'app. */
class Guard extends Component<{ onError(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Fichiers lâchés depuis le Finder : sur la fiche ouverte, ou dans la bibliothèque. */
function DropZone() {
  const { openId, byId, view, run, toast, playing } = useStore();
  const [on, setOn] = useState(false);
  const depth = useRef(0);
  const live = useRef({ openId, view, playing });
  live.current = { openId, view, playing };
  useEffect(() => {
    const files = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files")) && !live.current.playing;
    const enter = (e: DragEvent) => { if (files(e)) { depth.current++; setOn(true); } };
    const leave = (e: DragEvent) => { if (files(e) && --depth.current <= 0) { depth.current = 0; setOn(false); } };
    const over = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = files(e) ? "copy" : "none"; };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth.current = 0;
      setOn(false);
      if (!files(e)) return;
      const paths = [...e.dataTransfer!.files].map((f) => bridge.pathOf(f)).filter(Boolean);
      const { openId: id, view: v } = live.current;
      if (paths.length) void run(api.dropFiles(paths, id, KINDS.some((k) => k.id === v) ? (v as (typeof KINDS)[number]["id"]) : null)).then((n) => { if (n) toast(id ? (n > 1 ? `${n} fichiers rattachés.` : "Fichier rattaché.") : n > 1 ? `${n} œuvres ajoutées.` : "Ajouté à ta bibliothèque."); });
    };
    const l = [["dragenter", enter], ["dragleave", leave], ["dragover", over], ["drop", drop]] as const;
    for (const [n, f] of l) window.addEventListener(n, f);
    return () => { for (const [n, f] of l) window.removeEventListener(n, f); };
  }, []);
  if (!on) return null;
  return <div className="drop"><div><HardDrive size={30} /><b>{openId ? `Rattacher à « ${byId.get(openId)?.title} »` : "Lâche tes fichiers ici"}</b><small>Ils restent là où ils sont rangés.</small></div></div>;
}
/** Nombre d'épisodes sortis à voir, sur l'icône du Dock. */
function Badge() {
  const { items, schedule } = useStore();
  const n = items.reduce((s, i) => { const c = i.status === "encours" && watched(i.status) ? schedule(i) : undefined; return s + (c?.eps.length ? follow(i, c, Date.now()).behind : 0); }, 0);
  useEffect(() => { void api.badge(n); }, [n]);
  return null;
}

function Shell() {
  const { view, query, adding, playing, play, toast, listening, byId, libraryError, refresh, run } = useStore();
  const heard = listening && byId.get(listening.item);
  return (
    <div className={heard ? "shell heard" : "shell"}>
      <div className="app" inert={Boolean(playing)}>
        <Side />
        <main>
          <div className="drag" />
          {libraryError ? <div className="empty"><h1>Bibliothèque introuvable</h1><p>{libraryError}</p><button className="primary" onClick={async () => { await run(api.reload()); await refresh(); }}>Réessayer</button></div>
            : query.trim() || view === "accueil" ? <Home /> : view === "journal" ? <Journal /> : view === "stats" ? <Stats /> : view === "disques" ? <Disks /> : view === "reglages" ? <Prefs /> : <Shelf key={view} kind={view} />}
        </main>
        <Panel />
        {adding && <AddDialog />}
        <Badge />
      </div>
      <DropZone />
      <Guard key={playing?.file ?? ""} onError={() => { play(null); toast("Le lecteur a rencontré un problème et s'est fermé.", true); }}><Reader /></Guard>
      {heard && <AudioPlayer key={heard.id + (listening.file.split("~")[1] === undefined ? "" : listening.file.split("~")[0])} item={heard} fileId={listening.file} at={listening.at} />}
    </div>
  );
}
export const App = () => <StoreProvider><Shell /></StoreProvider>;
