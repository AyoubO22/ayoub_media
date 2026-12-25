import { useEffect, useState } from "react";
import { FolderSync, HardDrive, ScanSearch, X } from "lucide-react";
import type { FoundGroup, Kind, Root } from "../../shared/types.ts";
import { KINDS } from "../../shared/kinds.ts";
import { api, bridge } from "../api.ts";
import { useStore } from "../store.tsx";
import { Head } from "../ui.tsx";

const KindSelect = ({ value, onChange, auto }: { value: string; onChange(v: string): void; auto?: boolean }) => (
  <select aria-label="Type" value={value} onChange={(e) => onChange(e.target.value)}>{auto && <option value="auto">Tous types, à deviner</option>}{KINDS.filter((k) => k.id !== "jeu").map((k) => <option key={k.id} value={k.id}>{k.plural}</option>)}</select>
);

export function Disks() {
  const { roots, setRoots, run, toast, byId } = useStore();
  const [scan, setScan] = useState<{ path: string; n: number } | null>(null);
  const [found, setFound] = useState<{ groups: (FoundGroup & { on: boolean })[]; from: string } | null>(null);
  useEffect(() => bridge.on((name, n) => { if (name === "scan") setScan((s) => s && { ...s, n }); }), []);

  const doScan = async (r: Root) => {
    setScan({ path: r.path, n: 0 });
    const groups = await run(api.scan(r.path));
    setScan(null);
    if (!groups) return;
    if (!groups.length) toast("Rien de nouveau dans ce dossier.");
    setFound(groups.length ? { from: r.path, groups: groups.map((g) => ({ ...g, on: true })) } : null);
  };
  const addRoot = async () => {
    const next = await run(api.addRoot("auto"));
    if (!next) return;
    setRoots(next);
    const fresh = next.find((r) => !roots.some((o) => o.path === r.path));
    if (fresh) await doScan(fresh);
  };
  const edit = (i: number, patch: Partial<FoundGroup & { on: boolean }>) => setFound((f) => f && { ...f, groups: f.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  const chosen = found?.groups.filter((g) => g.on && g.title.trim()) ?? [];

  return (
    <div className="page disks">
      <Head n="Disques" unit="et dossiers">{roots.length ? "Branche ton disque, l'app retrouve tes fichiers." : ""}</Head>
      <div className="center"><button className="primary big" disabled={Boolean(scan)} onClick={addRoot}><HardDrive size={16} /> Ajouter un disque ou un dossier</button></div>
      {!roots.length && <p className="lead">Choisis ton disque dur externe ou un dossier. L'app lit les noms de fichiers, regroupe les épisodes et les tomes, puis te montre ce qu'elle a trouvé avant d'ajouter quoi que ce soit. Tes fichiers ne sont ni déplacés ni copiés.</p>}
      <ul className="roots">{roots.map((r) => (
        <li key={r.path}>
          <HardDrive size={20} />
          <span className="what"><b>{r.path.split("/").pop() || r.path}</b><small>{r.path}</small></span>
          <span className={r.online ? "state on" : "state"}>{r.online ? "Branché" : "Débranché"}</span>
          <KindSelect auto value={r.kind} onChange={async (kind) => { const n = await run(api.setRoots(roots.map((x) => (x.path === r.path ? { ...x, kind: kind as Root["kind"] } : x)))); if (n) setRoots(n); }} />
          <button disabled={!r.online || Boolean(scan)} onClick={() => doScan(r)}><ScanSearch size={15} /> {scan?.path === r.path ? `${scan.n} fichiers…` : "Analyser"}</button>
          <button className="icon" title="Ce dossier a changé de place" aria-label="Ce dossier a changé de place" onClick={async () => { const x = await run(api.relocateRoot(r.path)); if (x) { setRoots(x.roots); toast(`${x.moved} fichiers mis à jour.`); } }}><FolderSync size={16} /></button>
          <button className="icon" title="Retirer de la liste" aria-label="Retirer de la liste" onClick={async () => { const n = await run(api.setRoots(roots.filter((x) => x.path !== r.path))); if (n) setRoots(n); }}><X size={16} /></button>
        </li>
      ))}</ul>
      {found && (
        <section>
          <div className="split"><h2>{found.groups.length} {found.groups.length > 1 ? "œuvres trouvées" : "œuvre trouvée"}</h2>
            <span className="row"><button onClick={() => setFound({ ...found, groups: found.groups.map((g) => ({ ...g, on: chosen.length !== found.groups.length })) })}>{chosen.length === found.groups.length ? "Tout décocher" : "Tout cocher"}</button>
              <button className="primary" disabled={!chosen.length} onClick={async () => { const groups = chosen.map(({ on: _on, ...g }) => g); setFound(null); const n = await run(api.importGroups(groups)); if (n) toast(`${n} ${n > 1 ? "œuvres ajoutées" : "œuvre ajoutée"}. Les pochettes arrivent.`); }}>Ajouter {chosen.length}</button></span></div>
          <ul className="found">{found.groups.map((g, i) => (
            <li key={g.key}>
              <input type="checkbox" checked={g.on} aria-label={`Ajouter ${g.title}`} onChange={(e) => edit(i, { on: e.target.checked })} />
              <input className="t" value={g.title} aria-label="Titre" disabled={Boolean(g.existingId)} onChange={(e) => edit(i, { title: e.target.value })} />
              {g.existingId ? <small>Rejoint « {byId.get(g.existingId)?.title} »</small> : <KindSelect value={g.kind} onChange={(kind) => edit(i, { kind: kind as Kind })} />}
              <small title={g.files.map((f) => f.path).join("\n")}>{[g.year, g.files.length > 1 ? `${g.files.length} fichiers` : "1 fichier"].filter(Boolean).join(", ")}</small>
            </li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
