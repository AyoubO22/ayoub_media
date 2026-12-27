import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { Check, Circle, Clapperboard, ExternalLink, FilePlus2, FolderOpen, FolderPlus, Globe, Heart, Image, Link, MoreHorizontal, Pencil, Play, RefreshCw, Rocket, Trash2, Trophy, X } from "lucide-react";
import type { Item, Kind, MediaFile, Status } from "../../shared/types.ts";
import { KINDS, STATUSES, bookProgress, kindInfo, nextFile, readerFor, statusLabel, totalTime } from "../../shared/kinds.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover, Dialog, Field, Stars, frDate, span, useDraft } from "../ui.tsx";
import { Episodes } from "./Episodes.tsx";
import { OnlineDialog, ScansDialog, TorrentioDialog, useScan } from "./Online.tsx";
import { Results, useCatalog } from "./Add.tsx";

export function Panel() {
  const { byId, openId, open } = useStore();
  const item = openId ? byId.get(openId) : undefined;
  useEffect(() => {
    if (!item) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open], .reader")) open(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [Boolean(item)]);
  if (!item) return null;
  return <aside className="panel" data-item={item.id} key={item.id} aria-label={`Fiche de ${item.title}`}><Sheet item={item} /></aside>;
}

/** Les textes du bouton, l'un sur l'autre : il garde sa taille quand il passe de l'un à l'autre. */
function Wait({ step, episode, short }: { step: number; episode: number; short: boolean }) {
  const texts = ["Regarder en streaming", short ? `Recherche ép. ${episode}…` : `Recherche de l'épisode ${episode}…`, short ? "Encore un instant…" : "Ça prend plus de temps que prévu…"];
  return <span className="stream-label" aria-live="polite">{texts.map((t, n) => <span key={n} className={n === step ? "on" : ""} aria-hidden={n !== step}>{n === 0 && <Play size={short ? 16 : 18} />}{t}</span>)}</span>;
}

function Sheet({ item }: { item: Item }) {
  const { open, play, run, toast } = useStore();
  const [modal, setModal] = useState<"" | "ligne" | "torrentio" | "scans" | "infos" | "catalogue" | "url" | "supprimer">("");
  const [streaming, setStreaming] = useState(false);
  const [avisFirst] = useState(Boolean(item?.review)); // fixé à l'ouverture : rien ne bouge pendant la frappe
  const [streamSlow, setStreamSlow] = useState(false);
  const [resume, opening] = useScan(item);
  const set = (patch: Partial<Item>) => void run(api.update(item.id, patch));
  const file = nextFile(item);
  // Les anciennes versions plaçaient les vidéos ani-cli dans un dossier de cache temporaire.
  // Elles peuvent disparaître entre deux lancements ; le bouton de streaming les remplace.
  const legacyAniCache = item.kind === "anime" && /[\\/]cache[\\/]ani-cli-[^\\/]+[\\/]/i.test(file?.path ?? "");
  const attach = async (folder: boolean) => {
    const r = await run(api.attachFiles(item.id, folder));
    if (r) toast(r.files.length > 1 ? `${r.files.length} fichiers rattachés.` : "Fichier rattaché.");
  };
  return (
    <>
      <header className="panel-top">
        <button className="icon" onClick={() => open(null)} aria-label="Fermer la fiche"><X size={18} /></button>
        <span />
        <button className={item.favorite ? "icon on" : "icon"} aria-pressed={Boolean(item.favorite)} aria-label="Favori" title="Favori" onClick={() => set({ favorite: !item.favorite })}><Heart size={18} fill={item.favorite ? "currentColor" : "none"} /></button>
        <Menu entries={[
          [<Pencil size={15} />, "Modifier les infos", () => setModal("infos")],
          [<RefreshCw size={15} />, "Chercher une autre fiche", () => setModal("catalogue")],
          [<Image size={15} />, "Pochette depuis le Mac", () => void run(api.coverFromDisk(item.id))],
          [<Link size={15} />, "Pochette depuis une adresse", () => setModal("url")],
          [<Trash2 size={15} />, "Supprimer la fiche", () => setModal("supprimer")],
        ]} />
      </header>
      <div className="panel-body">
        <div className="hero">
          <span className="hero-art"><Cover item={item} /></span>
          <div>
            <h1>{item.title}</h1>
            {item.originalTitle && item.originalTitle !== item.title && <p className="orig">{item.originalTitle}</p>}
            <p>{[item.creator, item.year].filter(Boolean).join(", ")}</p>
            <Stars value={item.rating} onChange={(rating) => set({ rating })} size={28} />
            <div className="acts">
            {file && !legacyAniCache && <button className="primary big" onClick={() => play({ item: item.id, file: file.id })}><Play size={18} fill="currentColor" /> {file.position && !file.position.done ? "Reprendre" : "Ouvrir"} {item.files.length > 1 ? file.label : ""}</button>}
            {item.kind === "anime" && <>
              <button className={file ? "stream-start" : "primary big stream-start"} disabled={streaming} aria-busy={streaming} onClick={async () => {
                setStreaming(true);
                setStreamSlow(false);
                const timer = window.setTimeout(() => setStreamSlow(true), 8_000);
                try {
                  const p = await run(api.streamAnime(item.id, file?.id));
                  if (p) play({ item: p.item, file: p.file ?? "stream", remoteUrl: p.url, remoteSubtitle: p.subtitle, remoteReferer: p.referer, remoteOrigin: p.origin, remoteHls: p.hls, remoteFile: file ?? { id: "stream", path: "stream.mp4", label: p.episode ? `Épisode ${p.episode}` : "Streaming", episode: p.episode } });
                } finally {
                  clearTimeout(timer);
                  setStreaming(false);
                  setStreamSlow(false);
                }
              }}><Wait step={!streaming ? 0 : streamSlow ? 2 : 1} episode={file?.episode ?? (item.progress ?? 0) + 1} short={Boolean(file)} /></button>
            </>}
            {item.kind === "manga" && <button className={file ? "stream-start" : "primary big stream-start"} disabled={opening} aria-busy={opening} onClick={() => (item.scan ? void resume() : setModal("scans"))}><Globe size={18} /> {opening ? "Ouverture…" : item.scan?.label ? `Reprendre en ligne, ${item.scan.label}` : "Lire en ligne"}</button>}
            {item.scan && <button disabled={opening} onClick={() => setModal("scans")}><RefreshCw size={16} /> Changer de source</button>}
            {!file && item.steamId && <button className="primary big" onClick={() => void run(api.openUrl(`steam://rungameid/${item.steamId}`))}><Rocket size={18} /> Lancer dans Steam</button>}
            {(item.kind === "film" || item.kind === "serie") && <button className={file ? "" : "primary big"} onClick={() => setModal("torrentio")}><Play size={18} /> Streaming</button>}
            {(item.kind === "film" || item.kind === "serie" || item.kind === "anime") && <button onClick={() => setModal("ligne")}><Globe size={16} /> Regarder en ligne</button>}
            {(item.kind === "film" || item.kind === "serie" || item.kind === "anime") && <button onClick={() => void run(api.openTrailer(item.id))}><Clapperboard size={16} /> Bande-annonce</button>}
            </div>
          </div>
        </div>

        <div className="seg text statut" role="group" aria-label="Statut">{STATUSES.map((s: Status) => <button key={s} aria-pressed={item.status === s} onClick={() => set({ status: s })}>{statusLabel(item.kind, s)}</button>)}</div>

        <Episodes item={item} />
        <Tracking item={item} />
        {item.trophies && <section className="won">
          <h2>Trophées {item.trophies.platinum && <span className="platine"><Trophy size={13} /> Platine</span>}</h2>
          <p>{item.trophies.earned} sur {item.trophies.total}</p>
          <span className="bar"><i style={{ width: `${item.trophies.total ? (item.trophies.earned / item.trophies.total) * 100 : 0}%` }} /></span>
        </section>}
        <div className={avisFirst ? "textes avis" : "textes"}>
          {item.synopsis && <Synopsis text={item.synopsis} />}
          <Review value={item.review} onSave={(review) => set({ review })} />
        </div>

        {(item.kind !== "jeu" || item.files.length > 0) && <section>
          <h2>Fichiers</h2>
          <Files item={item} />
          <div className="row">
            <button className="small" onClick={() => attach(false)}><FilePlus2 size={15} /> Ajouter un fichier</button>
            <button className="small" onClick={() => attach(true)}><FolderPlus size={15} /> Ajouter un dossier</button>
          </div>
        </section>}

        <Facts item={item} set={set} />
        {item.genres.length > 0 && <p className="genres">{item.genres.join(", ")}</p>}
        {item.source?.url && <button className="link" onClick={() => void run(api.openUrl(item.source!.url!))}>Voir la page d'origine <ExternalLink size={13} /></button>}
      </div>
      {modal === "ligne" && <OnlineDialog item={item} onClose={() => setModal("")} />}
      {modal === "torrentio" && <TorrentioDialog item={item} onClose={() => setModal("")} />}
      {modal === "scans" && <ScansDialog item={item} onClose={() => setModal("")} />}
      {modal === "infos" && <Infos item={item} onClose={() => setModal("")} />}
      {modal === "catalogue" && <Rematch item={item} onClose={() => setModal("")} />}
      {modal === "url" && <CoverUrl item={item} onClose={() => setModal("")} />}
      {modal === "supprimer" && (
        <Dialog title={`Supprimer « ${item.title} » ?`} onClose={() => setModal("")}>
          <p>Ta note, ton avis et tes dates seront effacés. {item.files.length > 0 && "Tes fichiers vidéo, livres et mangas ne sont pas touchés."}</p>
          <footer><button onClick={() => setModal("")}>Annuler</button><button className="danger" onClick={async () => { open(null); await run(api.remove(item.id)); }}>Supprimer la fiche</button></footer>
        </Dialog>
      )}
    </>
  );
}

/** Le résumé, coupé à quelques lignes. */
function Synopsis({ text }: { text: string }) {
  const [all, setAll] = useState(false), long = text.length > 260;
  return <section><h2>Résumé</h2><p className={long && !all ? "synopsis court" : "synopsis"}>{text}</p>{long && <button className="link" onClick={() => setAll(!all)}>{all ? "Réduire" : "Lire la suite"}</button>}</section>;
}

/** Dates, avancement, étiquettes : seulement ce qui est rempli ; le reste attend derrière un bouton. */
function Facts({ item, set }: { item: Item; set(p: Partial<Item>): void }) {
  const [edit, setEdit] = useState(false);
  const unit = kindInfo(item.kind).unit;
  const num = (v: string) => (v ? Number(v) : undefined);
  const done = item.kind === "jeu" ? "Heures jouées" : unit ? `${unit[0].toUpperCase()}${unit.slice(1)} ${item.kind === "manga" ? "lus" : item.kind === "livre" ? "lues" : "vus"}` : "";
  const rows: [string, string | false | undefined][] = [
    ["Commencé", item.startedAt && frDate(item.startedAt)],
    ["Fini", item.finishedAt && frDate(item.finishedAt)],
    [done, Boolean(done && item.progress) && `${item.progress?.toLocaleString("fr")}${item.total && item.kind !== "jeu" ? ` sur ${item.total}` : ""}`],
    ["Plateforme", item.kind === "jeu" && item.platform],
    ["Nombre de fois", Boolean(item.times && item.times > 1) && String(item.times)],
    ["Étiquettes", item.tags.join(", ")],
  ];
  const some = rows.filter(([, v]) => v);
  if (!edit) return (
    <section className="details">
      {some.length > 0 && <dl>{some.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <button className="link" onClick={() => setEdit(true)}>{some.length ? "Modifier" : "Ajouter une date, une étiquette…"}</button>
    </section>
  );
  return (
    <section className="details">
      <dl>
        <div><dt>Commencé le</dt><dd><Field label="Commencé le" type="date" value={item.startedAt ?? ""} onSave={(v) => set({ startedAt: v || undefined })} /></dd></div>
        <div><dt>Fini le</dt><dd><Field label="Fini le" type="date" value={item.finishedAt ?? ""} onSave={(v) => set({ finishedAt: v || undefined })} /></dd></div>
        {done && <div><dt>{done}</dt><dd><Field label={done} type="number" placeholder="0" value={String(item.progress ?? "")} onSave={(v) => set({ progress: num(v) })} />
          {item.kind !== "jeu" && <>sur<Field label="Total" type="number" placeholder="?" value={String(item.total ?? "")} onSave={(v) => set({ total: num(v) })} /></>}</dd></div>}
        {item.kind === "jeu" && <div><dt>Plateforme</dt><dd><Field grow label="Plateforme" value={item.platform ?? ""} placeholder="Switch, PS5, PC…" onSave={(v) => set({ platform: v || undefined })} /></dd></div>}
        <div><dt>Nombre de fois</dt><dd><Field label="Nombre de fois" type="number" placeholder="1" value={String(item.times ?? "")} onSave={(v) => set({ times: num(v) })} /></dd></div>
        <div><dt>Étiquettes</dt><dd><Field grow label="Étiquettes" value={item.tags.join(", ")} placeholder="coup de cœur, à revoir…" onSave={(v) => set({ tags: [...new Set(v.split(",").map((t) => t.trim()).filter(Boolean))] })} /></dd></div>
      </dl>
      <button className="link" onClick={() => setEdit(false)}>Terminé</button>
    </section>
  );
}

/** Où j'en suis dans un livre ou un manga : part lue, temps passé, temps restant estimé. */
function Tracking({ item }: { item: Item }) {
  if (item.kind !== "livre" && item.kind !== "manga") return null;
  const b = bookProgress(item);
  const read = totalTime(item.readTime), heard = totalTime(item.listenTime);
  const paper = !b.read && item.progress && item.total ? Math.min(1, item.progress / item.total) : 0;
  const part = item.kind === "livre" ? b.read || paper : 0;
  const row = (label: string, p: number, time: number, unit: string) => (
    <div className="track-row"><b>{label}</b>{p > 0 ? <><span className="bar"><i style={{ width: `${p * 100}%` }} /></span><span>{Math.round(p * 100)} %</span></> : <><span /><span /></>}
      <small>{[time >= 30 && `${span(time)} ${unit}`, p > 0.05 && p < 1 && time >= 600 && `environ ${span((time * (1 - p)) / p)} restantes`].filter(Boolean).join(", ")}</small></div>
  );
  if (!part && !read && !heard && !b.listened) return null;
  return <section><h2>Suivi</h2>{(part > 0 || read > 0) && row("Lecture", part, read, "de lecture")}{(b.listened > 0 || heard > 0) && row("Écoute", b.listened, heard, "d'écoute")}</section>;
}

export function Menu({ entries, label = "Plus d'actions" }: { entries: [React.ReactNode, string, () => void][]; label?: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const off = () => setOn(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); off(); } };
    window.addEventListener("click", off);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("click", off); window.removeEventListener("keydown", key, true); };
  }, [on]);
  return (
    <span className="menu">
      <button className="icon" aria-label={label} title={label} aria-expanded={on} onClick={(e) => { e.stopPropagation(); setOn(!on); }}><MoreHorizontal size={18} /></button>
      {on && <span className="menu-list">{entries.map(([icon, text, act]) => <button key={text} onClick={act}>{icon} {text}</button>)}</span>}
    </span>
  );
}

function Review({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [text, set, flush] = useDraft(value, onSave);
  const [edit, setEdit] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const write = edit || !text.trim();
  const html = useMemo(() => (write ? "" : DOMPurify.sanitize(marked.parse(text, { async: false, breaks: true }), { FORBID_TAGS: ["style", "form"], FORBID_ATTR: ["style"] })), [write, text]);
  useEffect(() => { if (edit) { const a = area.current!; a.focus(); a.setSelectionRange(a.value.length, a.value.length); } }, [edit]);
  return (
    <section>
      <div className="split"><h2>Mon avis</h2>{!write && <button className="link" aria-label="Modifier mon avis" onClick={() => setEdit(true)}>Modifier</button>}</div>
      {write ? <textarea ref={area} aria-label="Mon avis" value={text} onFocus={() => setEdit(true)} onChange={(e) => set(e.target.value)} onBlur={() => { flush(); setEdit(false); }} rows={text ? 7 : 3} placeholder="Ce que tu en as pensé" />
        : <div className="md" onDoubleClick={() => setEdit(true)} dangerouslySetInnerHTML={{ __html: html }} />}
    </section>
  );
}

const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)} h ` : ""}${Math.floor((s % 3600) / 60)} min`;
function where(f: MediaFile): string {
  const p = f.position;
  if (!p || p.done) return "";
  const r = readerFor(f.path);
  return r === "video" || r === "audio" ? clock(p.value) : r === "epub" ? `${Math.round(p.value)} %` : `page ${Math.round(p.value)} sur ${p.total}`;
}
function Files({ item }: { item: Item }) {
  const { play, run } = useStore();
  const [all, setAll] = useState(false);
  if (!item.files.length) return <p className="hint">Ajoute une vidéo, un livre ou un manga pour l'ouvrir ici.</p>;
  // une longue série de tomes : seulement ceux autour du prochain
  const long = item.files.length > 12, i = long ? Math.max(0, item.files.indexOf(nextFile(item)!) - 2) : 0, start = Math.min(i, item.files.length - 8);
  const shown = long && !all ? item.files.slice(start, start + 8) : item.files;
  const seasons = [...Map.groupBy(shown, (f) => f.season)];
  return <>{seasons.map(([s, list]) => (
    <div key={s ?? "x"}>
      {seasons.length > 1 && <h3>{s === undefined ? "Hors saison" : s === 0 ? "Épisodes spéciaux" : `Saison ${s}`}</h3>}
      <ul className="files">{list.map((f) => (
        <li key={f.id}>
          <button className="icon" aria-pressed={Boolean(f.position?.done)} title={f.position?.done ? "Marquer comme pas fini" : "Marquer comme fini"} aria-label={`${f.label} : ${f.position?.done ? "fini" : "pas fini"}`} onClick={() => void run(api.setDone(item.id, f.id, !f.position?.done))}>{f.position?.done ? <Check size={16} /> : <Circle size={16} />}</button>
          <button className="file" title={f.path} onClick={() => play({ item: item.id, file: f.id })}><b>{f.label}</b><small>{where(f)}</small></button>
          <Menu label={`Actions pour ${f.label}`} entries={[
            [<ExternalLink size={15} />, "Ouvrir avec une autre app", () => void run(api.openExternal(item.id, f.id))],
            [<FolderOpen size={15} />, "Montrer dans le Finder", () => void run(api.reveal(item.id, f.id))],
            [<X size={15} />, "Détacher de la fiche", () => void run(api.detachFile(item.id, f.id))],
          ]} />
        </li>
      ))}</ul>
    </div>
  ))}{long && <p><button className="link" onClick={() => setAll(!all)}>{all ? "Réduire la liste" : `Voir les ${item.files.length} fichiers`}</button></p>}</>;
}

function Infos({ item, onClose }: { item: Item; onClose(): void }) {
  const { run } = useStore();
  const [f, setF] = useState({ kind: item.kind, title: item.title, originalTitle: item.originalTitle ?? "", creator: item.creator ?? "", year: item.year ?? "", genres: item.genres.join(", "), synopsis: item.synopsis ?? "", isbn: item.isbn ?? "" });
  const inp = (k: "title" | "originalTitle" | "creator" | "year" | "genres" | "isbn", label: string) => <label className="field"><span>{label}</span><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(api.update(item.id, {
      kind: f.kind, title: f.title.trim() || item.title, originalTitle: f.originalTitle || undefined, creator: f.creator || undefined, year: f.year || undefined,
      genres: f.genres.split(",").map((g) => g.trim()).filter(Boolean), synopsis: f.synopsis || undefined, isbn: f.isbn || undefined,
    }));
    if (ok) onClose();
  };
  return (
    <Dialog title="Modifier les infos" onClose={onClose}>
      <form onSubmit={save}>
        <div className="fields">
          {inp("title", "Titre")}{inp("originalTitle", "Titre original")}{inp("creator", kindInfo(f.kind).creator)}{inp("year", "Année")}{inp("genres", "Genres")}
          {f.kind === "livre" && inp("isbn", "ISBN")}
          <label className="field"><span>Type</span><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Kind })}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.plural}</option>)}</select></label>
        </div>
        <label className="field"><span>Résumé</span><textarea rows={6} value={f.synopsis} onChange={(e) => setF({ ...f, synopsis: e.target.value })} /></label>
        <footer><button type="button" onClick={onClose}>Annuler</button><button className="primary">Enregistrer</button></footer>
      </form>
    </Dialog>
  );
}
function Rematch({ item, onClose }: { item: Item; onClose(): void }) {
  const { run } = useStore();
  const [q, setQ] = useState(item.title);
  const [busy, setBusy] = useState(false);
  const state = useCatalog(item.kind, q);
  return (
    <Dialog title="Chercher une autre fiche" onClose={onClose}>
      <p className="hint">Le titre, la pochette et le résumé seront remplacés. Ta note, ton avis et tes fichiers restent.</p>
      <div className="bigsearch"><input autoFocus aria-label="Titre à chercher" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Results kind={item.kind} state={state} action={(r) => <button disabled={busy} onClick={async () => { setBusy(true); const ok = await run(api.applyCatalog(item.id, r)); setBusy(false); if (ok) onClose(); }}>Utiliser</button>} />
    </Dialog>
  );
}
function CoverUrl({ item, onClose }: { item: Item; onClose(): void }) {
  const { run } = useStore();
  const [url, setUrl] = useState("");
  return (
    <Dialog title="Pochette depuis une adresse" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run(api.coverFromUrl(item.id, url.trim()))) onClose(); }}>
        <label className="field"><span>Adresse de l'image</span><input autoFocus value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></label>
        <footer><button type="button" onClick={onClose}>Annuler</button><button className="primary">Utiliser cette image</button></footer>
      </form>
    </Dialog>
  );
}
