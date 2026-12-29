import { useEffect, useId, useState, type ReactNode } from "react";
import { CircleUser, ExternalLink, FolderOpen, Globe, LibraryBig, SlidersHorizontal, Trophy } from "lucide-react";
import type { Kind, Settings, UpdateState } from "../../shared/types.ts";
import type { TvStatus } from "../../shared/tv.ts";
import { KINDS } from "../../shared/kinds.ts";
import { COUNTRIES } from "../../shared/platforms.ts";
import { Platforms } from "./Online.tsx";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Field, Head, importText } from "../ui.tsx";
import { useStored } from "../readers/common.tsx";
import { PALETTES, paint, palette, type Palette } from "../look.ts";

const LANGS = [["", "Celle du fichier"], ["fre", "Français"], ["eng", "Anglais"], ["jpn", "Japonais"], ["ara", "Arabe"], ["dut", "Néerlandais"]];

const PANES = { general: ["Général", SlidersHorizontal], ligne: ["En ligne", Globe], comptes: ["Comptes", CircleUser], catalogues: ["Catalogues", LibraryBig], fichiers: ["Fichiers", FolderOpen] } as const;
type Pane = keyof typeof PANES;
/** À appeler avant d'aller aux Réglages : le volet à montrer. */
export const showPane = (p: Pane) => { localStorage.setItem("reglages-volet", JSON.stringify(p)); window.dispatchEvent(new Event("volet")); };

/** Une ligne de réglage : le nom à gauche, la commande à droite. */
const Row = ({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) => <div className="set"><span className="set-name">{title}{help && <Help about={title}>{help}</Help>}</span>{children}</div>;
/** L'explication attend derrière un point d'interrogation. */
function Help({ about, children }: { about: string; children: ReactNode }) {
  const id = useId();
  return <><button type="button" className="help" popoverTarget={id} aria-label={`Aide : ${about}`} title="Aide">?</button><div id={id} popover="auto" className="help-text">{children}</div></>;
}

export function Prefs() {
  const { settings, save, run, toast, broken, refresh, update } = useStore();
  const [pane, setPane] = useStored<Pane>("reglages-volet", "general");
  const [kind, setKind] = useState<Kind>("jeu");
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState("");
  useEffect(() => { void api.keysTrouble().then(setTrouble, () => {}); }, [settings]);
  useEffect(() => {
    const f = () => setPane(JSON.parse(localStorage.getItem("reglages-volet") ?? '"general"') as Pane);
    window.addEventListener("volet", f);
    return () => window.removeEventListener("volet", f);
  }, []);
  const at = pane in PANES ? pane : "general";
  const key = (k: keyof Settings, label: string, placeholder = "") => <Field label={label} type={k === "steamUser" || k === "igdbId" ? "text" : "password"} value={settings[k] as string} placeholder={placeholder} onSave={(v) => void run(save({ [k]: v.trim() }).then(() => { if (k === "updateKey" && v.trim()) void run(api.updateCheck()); }))} />;
  const site = (url: string, label: string) => <button className="link" onClick={() => void run(api.openUrl(url))}>{label} <ExternalLink size={12} /></button>;
  const importing = async (p: Promise<{ source: string; added: number; updated: number; skipped: number } | null>) => {
    setBusy(true);
    const r = await run(p);
    setBusy(false);
    if (r) toast(importText(r));
  };
  return (
    <div className="page prefs">
      <Head n="Réglages" unit="" />
      <div className="volets" role="group" aria-label="Volets">{(Object.keys(PANES) as Pane[]).map((p) => { const [label, Icon] = PANES[p]; return <button key={p} aria-pressed={p === at} onClick={() => setPane(p)}><Icon size={20} strokeWidth={1.8} />{label}</button>; })}</div>
      {trouble && <section><div className="group"><p role="status" className="note error">{trouble}</p></div></section>}
      {at === "general" && <>
        <section><div className="group">
          <Row title="Thème"><select aria-label="Thème" value={settings.theme} onChange={(e) => void save({ theme: e.target.value as Settings["theme"] })}><option value="auto">Comme le Mac</option><option value="dark">Sombre</option><option value="light">Clair</option></select></Row>
          <div className="set tall"><span className="set-name">Couleur</span><Swatches /></div>
        </div></section>
        <section><div className="group">
          <Row title="Langue audio"><select aria-label="Langue audio" value={settings.audioLang} onChange={(e) => void save({ audioLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
          <Row title="Sous-titres"><select aria-label="Sous-titres" value={settings.subLang} onChange={(e) => void save({ subLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{v ? l : "Aucun par défaut"}</option>)}</select></Row>
        </div></section>
      </>}
      {at === "ligne" && <>
        <section><div className="group">
          <div className="set tall"><span className="set-name">Mes plateformes<Help about="Mes plateformes">Elles passent en premier quand tu cliques sur « Regarder en ligne ».</Help></span><Platforms /></div>
          <Row title="Pays"><select aria-label="Pays" value={settings.country} onChange={(e) => void save({ country: e.target.value })}><option value="">Celui du Mac</option>{COUNTRIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
        </div></section>
        <section>
          <h2>Sous-titres en ligne</h2>
          <div className="group"><Row title="Clé API OpenSubtitles" help="Quand une vidéo n'a rien dans ta langue de sous-titres, l'app en cherche sur OpenSubtitles et les garde.">{key("openSubtitlesKey", "Clé API OpenSubtitles")}</Row>
          <div className="foot">{site("https://www.opensubtitles.com/consumers", "Obtenir une clé OpenSubtitles")}</div></div>
        </section>
        <section>
          <h2>Torrentio</h2>
          <div className="group"><Row title="Lien de configuration" help="Copie-le depuis la page de Torrentio. Vide, l'app utilise la configuration publique.">{key("torrentioManifestUrl", "Lien de configuration Torrentio", "https://torrentio.strem.fun/…")}</Row>
          <div className="foot">{site("https://torrentio.strem.fun/configure", "Configurer Torrentio")}</div></div>
        </section>
      </>}
      {at === "comptes" && <>
        <SamsungTv />
        <Playstation />
        <section>
          <h2>Steam</h2>
          <div className="group"><Row title="Clé Steam">{key("steamKey", "Clé Steam")}</Row>
          <Row title="Profil Steam" help="Le pseudo affiché ne suffit pas. Connecte-toi pour que l'app trouve ton profil : elle ne reçoit que ton numéro de compte.">{key("steamUser", "Profil Steam", "adresse ou SteamID")}</Row>
          <div className="foot">
            <button disabled={busy} onClick={async () => { if (await run(api.steamConnect())) { await refresh(); toast("Profil Steam trouvé."); } }}>Se connecter avec Steam</button>
            <button disabled={busy || !settings.steamKey || !settings.steamUser} onClick={() => importing(api.importSteam())}>Importer mes jeux Steam</button>
            {site("https://steamcommunity.com/dev/apikey", "Obtenir une clé Steam")}
          </div></div>
        </section>
        <section>
          <h2>Historique<Help about="Historique">MyAnimeList (.xml ou .xml.gz), Goodreads (.csv), Letterboxd (.zip), ou un tableau .csv avec une colonne « titre ». Ce qui est déjà dans ta bibliothèque n'est pas touché. Tu peux aussi lâcher le fichier dans la fenêtre.</Help></h2>
          <div className="group"><Row title="Fichier MyAnimeList, Goodreads, Letterboxd ou CSV"><button disabled={busy} onClick={() => importing(api.importFile(kind))}>Choisir un fichier</button></Row>
          <Row title="Un CSV sans colonne « type » contient"><select aria-label="Type des lignes du CSV" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.plural}</option>)}</select></Row>
          <div className="foot">{site("https://myanimelist.net/panel.php?go=export", "Exporter ma liste MyAnimeList")}</div></div>
        </section>
      </>}
      {at === "catalogues" && <>
        <section>
          <h2>Films et séries</h2>
          <div className="group"><Row title="Clé TMDB" help="Donne les titres et résumés en français, et les plateformes de ton pays.">{key("tmdbKey", "Clé TMDB")}</Row>
          <div className="foot">{site("https://www.themoviedb.org/settings/api", "Obtenir une clé TMDB")}</div></div>
        </section>
        <section>
          <h2>Titres d'épisodes</h2>
          <div className="group"><Row title="Clé TheTVDB" help="Donne les titres d'épisodes en français.">{key("tvdbKey", "Clé TheTVDB")}</Row>
          <Row title="Code PIN" help="Seulement avec une clé d'abonné.">{key("tvdbPin", "Code PIN", "souvent vide")}</Row>
          <div className="foot">{settings.tvdbKey && <button onClick={async () => { if (await run(api.tvdbCheck())) toast("TheTVDB accepte ta clé."); }}>Vérifier la clé</button>}{site("https://www.thetvdb.com/dashboard/account/apikey", "Obtenir une clé TheTVDB")}</div></div>
        </section>
        <section>
          <h2>Jeux<Help about="Jeux">IGDB connaît les jeux absents de Steam, comme ceux de Nintendo et PlayStation.</Help></h2>
          <div className="group"><Row title="Client ID IGDB">{key("igdbId", "Client ID IGDB")}</Row>
          <Row title="Client secret IGDB">{key("igdbSecret", "Client secret IGDB")}</Row>
          <div className="foot">{site("https://dev.twitch.tv/console/apps", "Créer une app Twitch")}</div></div>
        </section>
        <section><div className="group">
          <Row title="Fiches sans pochette ou sans infos"><button onClick={async () => { const n = await run(api.enrichMissing()); toast(n ? `${n} fiches à compléter.` : "Toutes tes fiches sont complètes."); }}>Compléter les fiches</button></Row>
        </div></section>
      </>}
      {at === "fichiers" && <>
        <section>
          <h2>Ma bibliothèque<Help about="Ma bibliothèque">Une fiche par fichier texte. Pour sauvegarder, copie ce dossier. Tu peux aussi le placer sur ton disque ou dans iCloud Drive.</Help></h2>
          <div className="group"><div className="foot"><code>{settings.libraryDir}</code></div>
          <div className="foot">
            <button onClick={() => void run(api.openLibraryDir())}>Ouvrir le dossier</button>
            <button onClick={async () => { if (await run(api.moveLibrary())) { await refresh(); toast("Bibliothèque ouverte à son nouvel emplacement. L'ancien dossier n'a pas été effacé."); } }}>Changer d'emplacement…</button>
            <button onClick={async () => { await run(api.reload()); await refresh(); toast("Bibliothèque relue."); }}>Relire les fichiers</button>
          </div>
          {broken.length > 0 && <div className="foot error"><p>{broken.length} fiches illisibles, laissées telles quelles :</p><ul>{broken.map((b) => <li key={b.file}><code>{b.file}</code> ({b.why})</li>)}</ul></div>}</div>
        </section>
        <section>
          <h2>Mises à jour</h2>
          <div className="group">{(update?.step === "cle" || settings.updateKey) && <Row title="Clé GitHub" help={<>Utile seulement si le dépôt de l'app est privé. Pour créer la clé : « Only select repositories », puis ayoub_media, et « Contents » en « Read-only ».</>}>{key("updateKey", "Clé GitHub", "github_pat_…")}</Row>}
          <p role="status" className={update?.step === "erreur" ? "note error" : "note"}>{update && updateText(update)}</p>
          <div className="foot">
            {update?.step === "prete" ? <button className="primary" onClick={() => void run(api.updateNow())}>Redémarrer et installer</button>
              : update?.misplaced ? <button className="primary" onClick={() => void run(api.updateSettle())}>Réparer et rouvrir</button>
              : <button disabled={!update || ["cherche", "telecharge", "impossible"].includes(update.step)} onClick={() => void run(api.updateCheck())}>Chercher maintenant</button>}
            {update?.step === "cle" && !settings.updateKey && site("https://github.com/settings/personal-access-tokens/new?name=Mises+a+jour+Mac&expires_in=366&contents=read", "Créer la clé sur GitHub")}
          </div></div>
        </section>
        <Credits />
      </>}
    </div>
  );
}
/** Les palettes de Mensualia. */
function Swatches() {
  const [on, set] = useState(palette);
  return <div className="swatches" role="group" aria-label="Couleur">{(Object.keys(PALETTES) as Palette[]).map((p) => <button key={p} data-palette={p} aria-pressed={p === on} onClick={() => { paint(p); set(p); }}><span aria-hidden="true" />{PALETTES[p]}</button>)}</div>;
}
/** L'app Millemedia de la télé : la laisser trouver ce Mac, et les télés déjà acceptées. */
function SamsungTv() {
  const { tv, setTv, run } = useStore();
  if (!tv) return null;
  const act = async (p: Promise<TvStatus>) => { const s = await run(p); if (s) setTv(s); };
  return (
    <section>
      <h2>Télé Samsung</h2>
      <div className="group">
        <Row title="Autoriser l'app de la télé" help="L'app Millemedia de la télé lit tes films, séries et anime sur ce Mac. Laisse-le allumé et sur le même réseau, avec l'app ouverte."><button aria-label={tv.on ? "Ne plus autoriser l'app de la télé" : "Autoriser l'app de la télé"} onClick={() => void act(api.tvSwitch(!tv.on))}>{tv.on ? "Désactiver" : "Activer"}</button></Row>
        {tv.on && <Row title="Adresse de ce Mac" help="À taper sur la télé seulement si elle ne trouve pas le Mac toute seule."><code>{tv.address || "Pas de réseau"}</code></Row>}
        {tv.tvs.map((t) => <Row key={t.id} title={t.name}><button className="link" aria-label={`Oublier ${t.name}`} onClick={() => void act(api.tvForget(t.id))}>Oublier</button></Row>)}
        {tv.on && !tv.tvs.length && <div className="foot"><p>Ouvre Millemedia sur ta télé : un code s'affichera ici et sur la télé.</p></div>}
        {tv.error && <p className="foot error">{tv.error}</p>}
      </div>
    </section>
  );
}

function Playstation() {
  const { psn, run, toast } = useStore();
  const [code, setCode] = useState("");
  const [waiting, setWaiting] = useState(false);
  if (!psn) return null;
  const go = async (p: Promise<{ added: number; updated: number } | null>) => {
    setWaiting(true);
    const r = await run(p);
    setWaiting(false);
    if (r) { setCode(""); toast(r.added || r.updated ? `PlayStation : ${[r.added && `${r.added} jeux ajoutés`, r.updated && `${r.updated} mis à jour`].filter(Boolean).join(", ")}.` : "PlayStation : tout est à jour."); }
  };
  const t = psn.trophies, busy = waiting || psn.busy;
  return (
    <section>
      <h2>PlayStation</h2>
      <div className="group">
      {psn.connected ? <>
        <div className="foot"><p><b>{psn.name}</b>{psn.level ? `, niveau ${psn.level}` : ""}{psn.games ? `, ${psn.games} jeux` : ""}{psn.last ? `. Dernière synchro le ${new Date(psn.last).toLocaleString("fr", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : ""}</p>
        {t && <p className="trophies"><Trophy size={15} /> {t.platinum ?? 0} platine, {t.gold ?? 0} or, {t.silver ?? 0} argent, {t.bronze ?? 0} bronze</p>}</div>
        <div className="foot"><button disabled={busy} title="Se fait aussi tout seul, toutes les 6 heures" onClick={() => void go(api.psnSync())}>{busy ? "Lecture de tes jeux…" : "Synchroniser"}</button><button disabled={busy} onClick={() => void run(api.psnDisconnect())} title="Tes fiches restent">Déconnecter</button></div>
      </> : <>
        <div className="foot"><p>Ajoute tes jeux avec le temps joué et les trophées. L'app ne voit pas ton mot de passe.</p></div>
        <div className="foot"><button className="primary" disabled={busy} onClick={() => void go(api.psnConnect())}>Se connecter à PlayStation</button></div>
      </>}
      {psn.error && <p className="foot error">{psn.error}</p>}
      {(!psn.connected || psn.error) && <details><summary>La fenêtre de Sony ne marche pas ?</summary>
        <p>Connecte-toi sur <button className="link" onClick={() => void run(api.openUrl("https://www.playstation.com"))}>playstation.com</button> dans ton navigateur, ouvre ensuite <button className="link" onClick={() => void run(api.openUrl("https://ca.account.sony.com/api/v1/ssocookie"))}>cette page de Sony</button> et colle ici ce qu'elle affiche. Ce code donne accès à ton compte : ne l'envoie à personne.</p>
        <div className="fields"><label className="field"><span>Code NPSSO</span><input type="password" value={code} onChange={(e) => setCode(e.target.value)} /></label></div>
        <button disabled={busy || !code.trim()} onClick={() => void go(api.psnConnect(code))}>Se connecter avec ce code</button>
      </details>}
      </div>
    </section>
  );
}
function Credits() {
  const { run } = useStore();
  const to = (url: string, l: string) => <button className="link" onClick={() => void run(api.openUrl(url))}>{l}</button>;
  return (
    <details className="credits"><summary>D'où viennent les infos</summary>
      <p>TVmaze : les horaires de diffusion des épisodes sont fournis par l'API TVmaze. {to("https://www.tvmaze.com", "tvmaze.com")}</p>
      <p lang="en">TheTVDB: Metadata provided by TheTVDB. Please consider adding missing information or subscribing. {to("https://thetvdb.com", "thetvdb.com")}</p>
      <p lang="en">TMDB: This product uses the TMDB API but is not endorsed or certified by TMDB. {to("https://www.themoviedb.org", "themoviedb.org")}</p>
      <p>Les plateformes par pays viennent de JustWatch, via TMDB. {to("https://www.justwatch.com", "justwatch.com")}</p>
      <p>Aussi : AniList, Open Library, Steam, IGDB et Wikipédia.</p>
    </details>
  );
}
const updateText = (u: UpdateState) => {
  const mine = `Version ${u.current}`;
  if (u.step === "prete") return u.message ?? `Version ${u.version} prête. Elle s'installera quand tu quitteras l'app.`;
  if (u.step === "telecharge") return `Téléchargement de la version ${u.version} : ${u.pct ?? 0} %`;
  if (u.step === "cherche") return "Recherche…";
  if (u.step === "ajour") return `${mine}, à jour.`;
  if (u.message) return u.message;
  return u.step === "cle" ? `${mine}. Le dépôt de l'app est privé : il faut une clé pour les mises à jour.` : mine;
};
