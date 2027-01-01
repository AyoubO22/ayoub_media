import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, BookOpen, CalendarDays, Clapperboard, Swords, Gamepad2, HardDrive, House, LibraryBig, Plus, Search, Settings as Gear, Tv } from "lucide-react";
import { KINDS, readerFor } from "../shared/kinds.ts";
import { api, bridge } from "./api.ts";
import { Dialog, importText } from "./ui.tsx";
import { justOut } from "../shared/episodes.ts";
import { StoreProvider, useStore, type View } from "./store.tsx";
import { Home } from "./views/Home.tsx";
import { Journal } from "./views/Journal.tsx";
import { Stats } from "./views/Stats.tsx";
import { Shelf } from "./views/Shelf.tsx";
import { Disks } from "./views/Disks.tsx";
import { Prefs } from "./views/Prefs.tsx";
import { Panel } from "./views/Panel.tsx";
import { Back } from "./views/Online.tsx";
import { AddDialog } from "./views/Add.tsx";
import { VideoPlayer } from "./readers/Video.tsx";
import { AudioPlayer } from "./readers/Audio.tsx";
import { MangaReader } from "./readers/Manga.tsx";
import { groundOf } from "./readers/chrome.tsx";
const pdf = () => import("./readers/Pdf.tsx"), epub = () => import("./readers/Epub.tsx");
const PdfReader = lazy(pdf);
const EpubReader = lazy(epub);
// chargés au repos : le premier livre s'ouvre aussi vite que les suivants
requestIdleCallback(() => { void pdf(); void epub(); }, { timeout: 4000 });

const ICONS = { film: Clapperboard, serie: Tv, anime: Swords, manga: LibraryBig, livre: BookOpen, jeu: Gamepad2 };

/** Un travail en cours : un anneau qui se remplit. */
const Work = ({ text, title, part }: { text: string; title: string; part: number }) => <div className="work" role="status" title={`${title}, ${Math.floor(part * 100)} %`}><span style={{ "--part": part } as React.CSSProperties} /><small>{text}</small><span className="sr">{title}</span></div>;

/** En haut de la page : chercher et ajouter. */
function Top() {
  const { view, query, setQuery, add } = useStore();
  return (
    <div className="top">
      <div className="tools" id="outils" />
      <label className="search"><Search size={14} /><input id="recherche" type="search" placeholder="Rechercher" aria-label="Rechercher dans ma bibliothèque" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }} /></label>
      <button className="round" aria-label="Ajouter une œuvre" title="Ajouter une œuvre" onClick={() => add(KINDS.find((k) => k.id === view)?.id ?? "film")}><Plus size={18} /></button>
    </div>
  );
}

function Side() {
  const { view, go, query, enrich, voice, byId, update, run } = useStore();
  const link = (v: View, label: string, Icon: typeof House) => <button key={v} aria-current={view === v && !query ? "page" : undefined} onClick={() => go(v)}>{view === v && !query && <span className="pill" />}<Icon size={20} strokeWidth={1.8} />{label}</button>;
  return (
    <nav className="side" aria-label="Navigation">
      <div className="drag" />
      {link("accueil", "Accueil", House)}
      {KINDS.map((k) => link(k.id, k.plural, ICONS[k.id]))}
      {link("journal", "Journal", CalendarDays)}
      {link("stats", "Statistiques", BarChart3)}
      <span className="grow" />
      {link("disques", "Disques", HardDrive)}
      {link("reglages", "Réglages", Gear)}
      {update?.step === "prete" && <button className="maj" onClick={() => void run(api.updateNow())}><b>Mise à jour prête</b><small>{update.message ? "macOS l'a bloquée, voir les Réglages" : "Installer"}</small></button>}
      {voice && <Work text={voice.state.phase === "modele" ? "Modèle" : "Voix"} title={byId.get(voice.item)?.title ?? ""} part={voice.state.part} />}
      {enrich && <Work text={`${enrich.done + 1} sur ${enrich.total}`} title={enrich.title} part={enrich.done / enrich.total} />}
    </nav>
  );
}

function Reader() {
  const { playing, byId, play, run } = useStore();
  const real = playing && byId.get(playing.item), scan = real?.scan;
  const item = real && playing?.chapters ? { ...real, files: playing.chapters.map((c) => (c.path === scan?.chapter ? { ...c, position: scan.position } : c)) } : real;
  const file = item?.files.find((f) => f.id === playing!.file) ?? playing?.remoteFile;
  // fichier retiré pendant la lecture : sans lecteur à fermer, l'app resterait figée
  const lost = Boolean(playing && !file);
  useEffect(() => { if (!lost) return; const t = setTimeout(() => play(null), 1000); return () => clearTimeout(t); }, [lost, play]);
  if (!playing || !item || !file) return null;
  const type = readerFor(file.path);
  const i = item.files.indexOf(file);
  const next = i < 0 ? undefined : item.files[i + 1]; // un flux en ligne n'a pas de suite sur le disque
  const props = { item, file, remoteUrl: playing.remoteUrl, remoteSubtitle: playing.remoteSubtitle, remoteReferer: playing.remoteReferer, remoteOrigin: playing.remoteOrigin, remoteHls: playing.remoteHls, onClose: () => play(null), onNext: next && readerFor(next.path) === type ? () => play({ item: item.id, file: next.id }) : undefined };
  const manga = type === "comic" || (type === "pdf" && item.kind === "manga");
  if (type === "external") return <External onOpen={() => { play(null); void run(api.openExternal(item.id, file.id)); }} />;
  return (
    <div className={type === "video" ? "reader" : "reader book"} style={type === "video" ? undefined : { "--sol": groundOf(manga) } as React.CSSProperties} key={file.id}>
      <Suspense fallback={null}>
        {type === "video" ? <VideoPlayer {...props} /> : manga ? <MangaReader {...props} /> : type === "pdf" ? <PdfReader {...props} /> : <EpubReader {...props} />}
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
      if (paths.length) void run(api.dropFiles(paths, id, KINDS.some((k) => k.id === v) ? (v as (typeof KINDS)[number]["id"]) : null)).then((n) => { if (n && typeof n === "object") toast(importText(n)); else if (n) toast(id ? (n > 1 ? `${n} fichiers rattachés.` : "Fichier rattaché.") : n > 1 ? `${n} œuvres ajoutées.` : "Ajouté à ta bibliothèque."); });
    };
    const l = [["dragenter", enter], ["dragleave", leave], ["dragover", over], ["drop", drop]] as const;
    for (const [n, f] of l) window.addEventListener(n, f);
    return () => { for (const [n, f] of l) window.removeEventListener(n, f); };
  }, []);
  if (!on) return null;
  return <div className="drop"><div><HardDrive size={30} /><b>{openId ? `Rattacher à « ${byId.get(openId)?.title} »` : "Lâche tes fichiers ici"}</b><small>Ils restent là où ils sont rangés.</small></div></div>;
}
/** Une télé demande à être reliée. */
function TvCall() {
  const { tv, setTv, run, toast } = useStore();
  if (!tv?.call) return null;
  const say = async (yes: boolean) => { const s = await run(api.tvAnswer(yes)); if (s) setTv(s); if (yes && s) toast("Ta télé est reliée."); };
  return (
    <Dialog title="Relier cette télé ?" onClose={() => void say(false)}>
      <p>« {tv.call.name} » veut lire tes films, séries et anime. Accepte seulement si le même code est affiché sur ta télé.</p>
      <p className="code-tv" aria-label={`Code ${tv.call.code}`}>{tv.call.code}</p>
      <footer><button onClick={() => void say(false)}>Refuser</button><button className="primary" onClick={() => void say(true)}>Relier la télé</button></footer>
    </Dialog>
  );
}
/** Sur l'icône du Dock : les séries en cours dont un épisode vient de sortir. */
function Badge() {
  const { items, schedule } = useStore();
  const n = items.filter((i) => { const c = i.status === "encours" ? schedule(i) : undefined; return c && justOut(i, c, Date.now()); }).length;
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
          <Top />
          {libraryError && view !== "reglages" ? <div className="empty"><h1>Bibliothèque introuvable</h1><p>{libraryError}</p><button className="primary" onClick={async () => { await run(api.reload()); await refresh(); }}>Réessayer</button></div>
            : query.trim() || view === "accueil" ? <Home /> : view === "journal" ? <Journal /> : view === "stats" ? <Stats /> : view === "disques" ? <Disks /> : view === "reglages" ? <Prefs /> : <Shelf key={view} kind={view} />}
        </main>
        <Panel />
        {adding && <AddDialog />}
        <Badge />
      </div>
      <Back />
      <TvCall />
      <DropZone />
      <Guard key={playing?.file ?? ""} onError={() => { play(null); toast("Le lecteur a rencontré un problème et s'est fermé.", true); }}><Reader /></Guard>
      {heard && <AudioPlayer key={heard.id + (listening.file.split("~")[1] === undefined ? "" : listening.file.split("~")[0])} item={heard} fileId={listening.file} at={listening.at} />}
    </div>
  );
}
export const App = () => <StoreProvider><Shell /></StoreProvider>;
