import { useState } from "react";
import { ExternalLink } from "lucide-react";
import type { Kind, Settings, UpdateState } from "../../shared/types.ts";
import { KINDS } from "../../shared/kinds.ts";
import { api } from "../api.ts";
import { useStore } from "../store.tsx";
import { Field } from "../ui.tsx";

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
      <h1>Réglages</h1>
      <section>
        <h2>Apparence et lecture</h2>
        <div className="fields">
          <label className="field"><span>Thème</span><select value={settings.theme} onChange={(e) => void save({ theme: e.target.value as Settings["theme"] })}><option value="auto">Comme le Mac</option><option value="dark">Sombre</option><option value="light">Clair</option></select></label>
          <label className="field"><span>Langue audio préférée</span><select value={settings.audioLang} onChange={(e) => void save({ audioLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span>Sous-titres</span><select value={settings.subLang} onChange={(e) => void save({ subLang: e.target.value })}>{LANGS.map(([v, l]) => <option key={v} value={v}>{v ? l : "Aucun par défaut"}</option>)}</select></label>
        </div>
      </section>
      <section>
        <h2>Importer mon historique</h2>
        <p>Goodreads (.csv), Letterboxd (.zip), MyAnimeList (.xml.gz) ou n'importe quel tableau .csv avec une colonne « titre ». Ce qui est déjà dans ta bibliothèque n'est pas touché.</p>
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => importing(api.importFile(kind))}>Choisir un fichier</button>
          <label className="inline">Un .csv sans colonne « type » contient des <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.plural.toLowerCase()}</option>)}</select></label>
        </div>
        <h3>Steam</h3>
        <p>Tous tes jeux avec le temps joué. {site("https://steamcommunity.com/dev/apikey", "Obtenir une clé Steam")}</p>
        <div className="fields">{key("steamKey", "Clé Steam")}{key("steamUser", "Profil Steam", "nom de profil, adresse ou SteamID")}</div>
        <button disabled={busy || !settings.steamKey || !settings.steamUser} onClick={() => importing(api.importSteam())}>Importer mes jeux Steam</button>
      </section>
      <section>
        <h2>Catalogues</h2>
        <p>Tout fonctionne sans clé. Deux clés gratuites améliorent les résultats.</p>
        <h3>TMDB, pour les films et séries en français</h3>
        <p>{site("https://www.themoviedb.org/settings/api", "Obtenir une clé TMDB")}</p>
        <div className="fields">{key("tmdbKey", "Clé TMDB")}</div>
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
        <p>{site("https://github.com/settings/personal-access-tokens/new?name=Mises+a+jour+Mac&expires_in=366&actions=read", "Créer la clé sur GitHub")}</p>
        <p className="hint">« Repository access » : choisis « Only select repositories », puis ayoub_media. « Permissions » : « Actions » en « Read-only ». Clique sur « Generate token » et colle la clé ici.</p>
        <div className="fields">{key("updateKey", "Clé GitHub", "github_pat_…")}</div>
        <div className="row">
          {update?.step === "prete" ? <button className="primary" onClick={() => void run(api.updateNow())}>Redémarrer et installer</button>
            : <button disabled={!settings.updateKey || !update || ["cherche", "telecharge", "impossible"].includes(update.step)} onClick={() => void run(api.updateCheck())}>Chercher maintenant</button>}
          <span role="status" className={update?.step === "erreur" ? "error" : ""}>{update && updateText(update, Boolean(settings.updateKey))}</span>
        </div>
      </section>
    </div>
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
