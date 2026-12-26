import { useState } from "react";
import { ExternalLink, Trophy } from "lucide-react";
import type { Kind, Settings, UpdateState } from "../../shared/types.ts";
import { KINDS } from "../../shared/kinds.ts";
import { COUNTRIES } from "../../shared/platforms.ts";
import { Platforms } from "./Online.tsx";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Field, Head } from "../ui.tsx";
import { PALETTES, paint, palette, type Palette } from "../look.ts";

const LANGS = [["", "Celle du fichier"], ["fre", "Français"], ["eng", "Anglais"], ["jpn", "Japonais"], ["ara", "Arabe"], ["dut", "Néerlandais"]];

export function Prefs() {
  const { settings, save, run, toast, broken, refresh, update } = useStore();
  const [kind, setKind] = useState<Kind>("jeu");
  const [busy, setBusy] = useState(false);
  const key = (k: keyof Settings, label: string, placeholder = "") => <Field label={label} type={k === "steamUser" || k === "igdbId" ? "text" : "password"} value={settings[k] as string} placeholder={placeholder} onSave={(v) => void run(save({ [k]: v.trim() }).then(() => { if (k === "updateKey" && v.trim()) void run(api.updateCheck()); }))} />;
  const site = (url: string, label: string) => <button className="link" onClick={() => void run(api.openUrl(url))}>{label} <ExternalLink size={12} /></button>;
  const importing = async (p: Promise<{ source: string; added: number; updated: number; skipped: number } | null>) => {
    setBusy(true);
    const r = await run(p);
    setBusy(false);
    if (r) toast(`${r.source} : ${r.added} ajoutées${r.updated ? `, ${r.updated} mises à jour` : ""}${r.skipped ? `, ${r.skipped} déjà là` : ""}.`);
  };
  return (
    <div className="page prefs">
      <Head n="Réglages" unit="" />
      <section>
        <h2>Apparence et lecture</h2>
        <Swatches />
        <div className="fields">
          <label className="field"><span>Thème</span><select value={settings.theme} onChange={(e) => void save({ theme: e.target.value as Settings["theme"] })}><option value="auto">Comme le Mac</option><option value="dark">Sombre</option><option value="light">Clair</option></select></label>
          <label className="field"><span>Langue audio préférée</span><select value={settings.audioLang} onChange={(e) => void save({ audioLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span>Sous-titres</span><select value={settings.subLang} onChange={(e) => void save({ subLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{v ? l : "Aucun par défaut"}</option>)}</select></label>
        </div>
      </section>
      <section>
        <h2>Regarder en ligne</h2>
        <p>Tes plateformes passent en premier quand tu cliques sur « Regarder en ligne ».</p>
        <Platforms />
        <div className="fields"><label className="field"><span>Pays</span><select value={settings.country} onChange={(e) => void save({ country: e.target.value })}><option value="">Celui du Mac</option>{COUNTRIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></div>
        <h3>Torrentio</h3>
        <p>Ajoute le lien du manifest copié depuis la page de configuration Torrentio. Laisse vide pour utiliser le manifest public.</p>
        <div className="fields">{key("torrentioManifestUrl", "Manifest Torrentio", "https://torrentio.strem.fun/…/manifest.json")}</div>
        <p>{site("https://torrentio.strem.fun/configure", "Configurer Torrentio")}</p>
        <h3>Sous-titres en ligne</h3>
        <p>Quand une vidéo n'a rien dans ta langue de sous-titres, l'app en cherche sur OpenSubtitles et les garde. Il faut une clé.</p>
        <div className="fields">{key("openSubtitlesKey", "Clé API OpenSubtitles")}</div>
        <p>{site("https://www.opensubtitles.com/consumers", "Obtenir une clé OpenSubtitles")}</p>
      </section>
      <section>
        <h2>Importer mon historique</h2>
        <p>MyAnimeList (.xml ou .xml.gz), Goodreads (.csv), Letterboxd (.zip) ou n'importe quel tableau .csv avec une colonne « titre ». Ce qui est déjà dans ta bibliothèque n'est pas touché. Tu peux aussi lâcher le fichier dans la fenêtre.</p>
        <p>{site("https://myanimelist.net/panel.php?go=export", "Exporter ma liste MyAnimeList")}</p>
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => importing(api.importFile(kind))}>Choisir un fichier</button>
          <label className="inline">Un .csv sans colonne « type » contient des <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.plural.toLowerCase()}</option>)}</select></label>
        </div>
        <h3>Steam</h3>
        <p>Tous tes jeux avec le temps joué. {site("https://steamcommunity.com/dev/apikey", "Obtenir une clé Steam")}</p>
        <div className="fields">{key("steamKey", "Clé Steam")}{key("steamUser", "Profil Steam", "adresse du profil ou SteamID")}</div>
        <p className="hint">Le pseudo affiché ne suffit pas. Connecte-toi pour que l'app trouve ton profil toute seule : elle ne reçoit que ton numéro de compte.</p>
        <div className="row">
          <button disabled={busy} onClick={async () => { if (await run(api.steamConnect())) { await refresh(); toast("Profil Steam trouvé."); } }}>Se connecter avec Steam</button>
          <button className="primary" disabled={busy || !settings.steamKey || !settings.steamUser} onClick={() => importing(api.importSteam())}>Importer mes jeux Steam</button>
        </div>
      </section>
      <Playstation />
      <section>
        <h2>Catalogues</h2>
        <p>Tout fonctionne sans clé. Ces clés améliorent les résultats.</p>
        <h3>TMDB, pour les films et séries en français</h3>
        <p>{site("https://www.themoviedb.org/settings/api", "Obtenir une clé TMDB")}</p>
        <div className="fields">{key("tmdbKey", "Clé TMDB")}</div>
        <h3>TheTVDB, pour les titres d'épisodes en français</h3>
        <p>{site("https://www.thetvdb.com/dashboard/account/apikey", "Obtenir une clé TheTVDB")} Le code PIN ne sert qu'avec une clé d'abonné.</p>
        <div className="fields">{key("tvdbKey", "Clé TheTVDB")}{key("tvdbPin", "Code PIN", "souvent vide")}</div>
        <div className="row"><button disabled={!settings.tvdbKey} onClick={async () => { if (await run(api.tvdbCheck())) toast("TheTVDB accepte ta clé."); }}>Vérifier la clé</button></div>
        <h3>IGDB, pour les jeux hors de Steam (Nintendo, PlayStation…)</h3>
        <p>{site("https://dev.twitch.tv/console/apps", "Créer une app Twitch")}</p>
        <div className="fields">{key("igdbId", "Client ID")}{key("igdbSecret", "Client secret")}</div>
        <button onClick={async () => { const n = await run(api.enrichMissing()); toast(n ? `${n} fiches à compléter.` : "Toutes tes fiches sont complètes."); }}>Compléter les fiches sans pochette ou sans infos</button>
      </section>
      <section>
        <h2>Ma bibliothèque</h2>
        <p>Une fiche par fichier texte dans <code>{settings.libraryDir}</code>. Pour sauvegarder, copie ce dossier. Tu peux aussi le placer sur ton disque ou dans iCloud Drive.</p>
        <div className="row">
          <button onClick={() => void run(api.openLibraryDir())}>Ouvrir le dossier</button>
          <button onClick={async () => { if (await run(api.moveLibrary())) { await refresh(); toast("Bibliothèque ouverte à son nouvel emplacement. L'ancien dossier n'a pas été effacé."); } }}>Changer d'emplacement</button>
          <button onClick={async () => { await run(api.reload()); await refresh(); toast("Bibliothèque relue."); }}>Relire les fichiers</button>
        </div>
        {broken.length > 0 && <div className="error"><p>{broken.length} fiches illisibles, laissées telles quelles :</p><ul>{broken.map((b) => <li key={b.file}><code>{b.file}</code> ({b.why})</li>)}</ul></div>}
      </section>
      <section>
        <h2>Mises à jour</h2>
        <p>L'app cherche les nouvelles versions toute seule et les installe quand tu la quittes. Il lui faut une clé GitHub, à coller une seule fois. Elle permet seulement de lire les versions fabriquées.</p>
        <p>{site("https://github.com/settings/personal-access-tokens/new?name=Mises+a+jour+Mac&expires_in=366&contents=read", "Créer la clé sur GitHub")}</p>
        <p className="hint">« Repository access » : choisis « Only select repositories », puis ayoub_media. « Permissions » : « Contents » en « Read-only ». Clique sur « Generate token » et colle la clé ici.</p>
        <div className="fields">{key("updateKey", "Clé GitHub", "github_pat_…")}</div>
        <div className="row">
          {update?.step === "prete" ? <button className="primary" onClick={() => void run(api.updateNow())}>Redémarrer et installer</button>
            : update?.misplaced ? <button className="primary" onClick={() => void run(api.updateSettle())}>Réparer et rouvrir</button>
            : <button disabled={!settings.updateKey || !update || ["cherche", "telecharge", "impossible"].includes(update.step)} onClick={() => void run(api.updateCheck())}>Chercher maintenant</button>}
          <span role="status" className={update?.step === "erreur" ? "error" : ""}>{update && updateText(update, Boolean(settings.updateKey))}</span>
        </div>
      </section>
      <Credits />
    </div>
  );
}
/** Les palettes de Mensualia. */
function Swatches() {
  const [on, set] = useState(palette);
  return <div className="swatches" role="group" aria-label="Couleur">{(Object.keys(PALETTES) as Palette[]).map((p) => <button key={p} data-palette={p} aria-pressed={p === on} onClick={() => { paint(p); set(p); }}><span aria-hidden="true" />{PALETTES[p]}</button>)}</div>;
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
    if (r) { setCode(""); toast(r.added || r.updated ? `PlayStation : ${r.added} jeux ajoutés, ${r.updated} mis à jour.` : "PlayStation : tout est à jour."); }
  };
  const t = psn.trophies, busy = waiting || psn.busy;
  return (
    <section>
      <h2>PlayStation</h2>
      {psn.connected ? <>
        <p><b>{psn.name}</b>{psn.level ? `, niveau ${psn.level}` : ""}{psn.games ? `, ${psn.games} jeux` : ""}{psn.last ? `. Dernière synchro le ${new Date(psn.last).toLocaleString("fr", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : ""}</p>
        {t && <p className="trophies"><Trophy size={15} /> {t.platinum ?? 0} platine, {t.gold ?? 0} or, {t.silver ?? 0} argent, {t.bronze ?? 0} bronze</p>}
        <div className="row"><button className="primary" disabled={busy} onClick={() => void go(api.psnSync())}>{busy ? "Lecture de tes jeux…" : "Synchroniser"}</button><button disabled={busy} onClick={() => void run(api.psnDisconnect())}>Déconnecter</button></div>
        <p className="hint">L'app le refait toute seule à l'ouverture, puis toutes les 6 heures. Si tu te déconnectes, tes fiches restent.</p>
      </> : <>
        <p>Connecte-toi pour ajouter tous tes jeux, avec le temps joué, les trophées et les platines. Ton mot de passe est tapé sur la page de Sony, l'app ne le voit pas.</p>
        <div className="row"><button className="primary" disabled={busy} onClick={() => void go(api.psnConnect())}>Se connecter à PlayStation</button></div>
      </>}
      {psn.error && <p className="error">{psn.error}</p>}
      {(!psn.connected || psn.error) && <details><summary>La fenêtre de Sony ne marche pas ?</summary>
        <p>Connecte-toi sur <button className="link" onClick={() => void run(api.openUrl("https://www.playstation.com"))}>playstation.com</button> dans ton navigateur, ouvre ensuite <button className="link" onClick={() => void run(api.openUrl("https://ca.account.sony.com/api/v1/ssocookie"))}>cette page de Sony</button> et colle ici ce qu'elle affiche. Ce code donne accès à ton compte : ne l'envoie à personne.</p>
        <div className="fields"><label className="field"><span>Code NPSSO</span><input type="password" value={code} onChange={(e) => setCode(e.target.value)} /></label></div>
        <button disabled={busy || !code.trim()} onClick={() => void go(api.psnConnect(code))}>Se connecter avec ce code</button>
      </details>}
    </section>
  );
}
function Credits() {
  const { run } = useStore();
  const to = (url: string, l: string) => <button className="link" onClick={() => void run(api.openUrl(url))}>{l}</button>;
  return (
    <section>
      <h2>D'où viennent les infos</h2>
      <p>TVmaze : les horaires de diffusion des épisodes sont fournis par l'API TVmaze. {to("https://www.tvmaze.com", "tvmaze.com")}</p>
      <p lang="en">TheTVDB: Metadata provided by TheTVDB. Please consider adding missing information or subscribing. {to("https://thetvdb.com", "thetvdb.com")}</p>
      <p lang="en">TMDB: This product uses the TMDB API but is not endorsed or certified by TMDB. {to("https://www.themoviedb.org", "themoviedb.org")}</p>
      <p>Les plateformes par pays viennent de JustWatch, via TMDB. {to("https://www.justwatch.com", "justwatch.com")}</p>
      <p>Aussi : AniList, Open Library, Steam, IGDB et Wikipédia.</p>
    </section>
  );
}
const updateText = (u: UpdateState, key: boolean) => {
  const mine = `Version ${u.current}`;
  if (u.step === "prete") return u.message ?? `Version ${u.version} prête. Elle s'installera quand tu quitteras l'app.`;
  if (u.step === "telecharge") return `Téléchargement de la version ${u.version} : ${u.pct ?? 0} %`;
  if (u.step === "cherche") return "Recherche…";
  if (u.step === "ajour") return `${mine}, à jour.`;
  if (u.message) return u.message;
  return key ? mine : `${mine}. Mises à jour en attente de la clé.`;
};
