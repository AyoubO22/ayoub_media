import { useEffect, useRef, useState, type RefObject } from "react";
import ePub, { type Book } from "epubjs";
import { Headphones, LocateFixed, Sparkles } from "lucide-react";
import type { Item, MediaFile } from "../../shared/types.ts";
import type { BookText, Seg, SyncData, SyncState } from "../../shared/sync.ts";
import { api, bridge, fileUrl } from "../api.ts";
import { player } from "../player.ts";
import { useStore } from "../store.tsx";
import type { BookView, Shown, Target } from "./bookview.ts";
import { pointAt, sentencesOf, type Sentence } from "./sentences.ts";

type At = Seg & { section: number };
type Section = { index: number; render(load: unknown): Promise<string>; unload(): void };
const NAME = "voix";
const length = (s: number) => (s < 1 ? "moins d'une minute" : s < 60 ? `environ ${Math.round(s)} min` : `environ ${Math.floor(s / 60)} h ${String(Math.round(s % 60)).padStart(2, "0")}`);

/** Le texte du livre, phrase par phrase, tel que le lecteur l'affichera. */
async function bookText(item: string, file: string): Promise<BookText> {
  const b = ePub(await (await fetch(fileUrl(item, file))).arrayBuffer());
  try {
    await b.ready;
    const lang = b.packaging.metadata.language ?? "";
    const sections: BookText["sections"] = [];
    for (const s of (b.spine as unknown as { spineItems: Section[] }).spineItems) {
      const html = await s.render(b.load.bind(b)).catch(() => "");
      sections.push({ index: s.index, sentences: html ? sentencesOf(new DOMParser().parseFromString(html, "text/html"), lang).map((x) => x.text) : [] });
      s.unload();
    }
    return { lang, sections };
  } finally { b.destroy(); }
}

export function useReadAlong({ item, file, box, book, rend, jump }: { item: Item; file: MediaFile; box: RefObject<HTMLDivElement | null>; book: RefObject<Book | null>; rend: RefObject<BookView | null>; /** `c` et `r` : le passage est déjà affiché, on peut y glisser */ jump(target: Target, c?: Shown, r?: Range): Promise<unknown> }) {
  const { listening, listen, run, toast } = useStore();
  const [state, setState] = useState<SyncState | null>(null);
  const [data, setData] = useState<SyncData | null>(null);
  const [follow, setFollow] = useState(true);
  const [pop, setPop] = useState(false);
  const [reading, setReading] = useState(false);
  const active = Boolean(data && listening?.item === item.id && data.audio.includes(listening.file));
  const audioKey = item.files.map((f) => f.id).join();

  useEffect(() => {
    let on = true;
    const load = () => void api.syncData(item.id, file.id).then((d) => { if (on) setData(d); }, () => {});
    void api.syncState(item.id, file.id).then((s) => { if (on) setState(s); }, () => {});
    load();
    const off = bridge.on((name, e) => {
      if (name !== "sync" || e.item !== item.id || e.file !== file.id || !e.state) return;
      if (e.state.error && e.state.state !== "encours") toast(e.state.error, true);
      setState((old) => {
        // de nouvelles pages sont prêtes : à relire à chaque étape, pas à chaque pour cent
        if (e.state.usable && (e.state.state !== "encours" || !old?.usable || Math.floor(e.state.part * 20) !== Math.floor(old.part * 20))) load();
        return e.state;
      });
    });
    return () => { on = false; off(); };
  }, [item.id, file.id, audioKey]);

  // les passages dans l'ordre de l'audio, et le document affiché découpé une seule fois
  const byAudio = useRef(new Map<string, At[]>());
  const cut = useRef(new WeakMap<Document, Sentence[]>());
  useEffect(() => {
    const m = new Map<string, At[]>();
    for (const [k, l] of Object.entries(data?.sections ?? {})) for (const s of l) { const at = { ...s, section: +k }; const list = m.get(s.a); if (list) list.push(at); else m.set(s.a, [at]); }
    for (const l of m.values()) l.sort((x, y) => x.s - y.s);
    byAudio.current = m;
  }, [data]);

  const shown = (): Shown[] => (rend.current?.getContents() ?? []).filter((c) => c.window.frameElement);
  const sentences = (c: Shown) => {
    let l = cut.current.get(c.document);
    if (!l) cut.current.set(c.document, (l = sentencesOf(c.document, book.current?.packaging.metadata.language ?? "")));
    return l;
  };
  const rangeOf = (c: Shown, s: Seg): Range | null => {
    const doc = c.document, r = doc.createRange();
    if (s.id !== undefined) { const el = doc.getElementById(s.id); if (!el) return null; r.selectNodeContents(el); return r; }
    const l = sentences(c), x = l[s.i!];
    // un texte différent de celui qui a été analysé surlignerait n'importe quoi
    if (!x || (data?.counts && data.counts[c.sectionIndex] !== l.length)) return null;
    r.setStart(...x.start);
    r.setEnd(...x.end);
    return r;
  };
  /** `low` : jusqu'où dans la page, 1 pour tout en bas. */
  const visible = (c: Shown, r: Range, low = 1) => {
    const f = (c.window.frameElement as HTMLElement).getBoundingClientRect(), b = box.current!.getBoundingClientRect(), q = r.getBoundingClientRect();
    const x = f.left + q.left + q.width / 2, y = f.top + q.top + q.height / 2;
    return x >= b.left && x <= b.right && y >= b.top && y <= b.top + b.height * low;
  };
  const paint = (now: Range | null, on?: Shown) => {
    for (const c of shown()) {
      const w = c.window as unknown as { CSS: { highlights: Map<string, unknown> }; Highlight: new (r: Range) => unknown };
      if (now && c === on) w.CSS.highlights.set(NAME, new w.Highlight(now)); else w.CSS.highlights.delete(NAME);
    }
  };

  // la boucle : où en est la voix, quelle phrase, est-elle sur la page affichée ?
  const live = useRef({ follow, last: null as At | null, doc: null as Document | null, turning: 0 });
  live.current.follow = follow;
  useEffect(() => {
    if (!active) { paint(null); setReading(false); return; }
    live.current.last = null;
    const tick = async () => {
      const st = live.current;
      const l = byAudio.current.get(player.file);
      if (!l || player.item !== item.id || !rend.current) return;
      const t = player.time();
      let lo = 0, hi = l.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (l[m].s <= t) lo = m + 1; else hi = m; }
      const s = l[lo - 1];
      if (!s || t > s.e + 1.5) { if (st.last) { st.last = null; paint(null); setReading(false); } return; }
      const c = shown().find((x) => x.sectionIndex === s.section);
      const r = c && rangeOf(c, s);
      if (r && (st.last !== s || st.doc !== c.document)) { paint(r, c); st.doc = c.document; setReading(true); }
      st.last = s;
      if (!st.follow || Date.now() < st.turning) return;
      if (c && !r) return;
      const here = r && pointAt(r, (t - s.s) / Math.max(0.2, s.e - s.s));
      if (c && here && visible(c, here, 0.78)) return;
      st.turning = Date.now() + 1500; // laisser la page arriver avant de juger de nouveau
      try {
        await (c && here ? jump(c.cfiFromRange(here), c, here) : jump(s.section));
      } catch { /* section illisible : on attend la suivante */ }
      st.turning = Date.now() + 150;
    };
    const h = setInterval(() => void tick(), 100);
    return () => { clearInterval(h); paint(null); };
  }, [active, data]);

  const go = (s: Seg) => {
    setFollow(true);
    if (active && player.item === item.id) { player.seek(s.a, s.s); return; }
    listen({ item: item.id, file: s.a, at: s.s });
  };
  /** Commence à la première phrase de la page affichée. */
  const begin = () => {
    if (!data) return;
    const all = Object.entries(data.sections).flatMap(([k, l]) => l.map((s): At => ({ ...s, section: +k })));
    for (const c of shown()) {
      const s = all.find((x) => { if (x.section !== c.sectionIndex) return false; const r = rangeOf(c, x); return r && visible(c, pointAt(r, 0)); });
      if (s) { go(s); return; }
    }
    // page sans texte lu, comme une couverture : la suite du livre
    const b = box.current!.getBoundingClientRect();
    const seen = shown().filter((c) => { const f = (c.window.frameElement as HTMLElement).getBoundingClientRect(); return f.top < b.bottom - 40 && f.bottom > b.top + 40; });
    const from = Math.max(-1, ...seen.map((c) => c.sectionIndex));
    const next = all.find((x) => x.section > from);
    if (next) go(next); else toast(data.complete ? "Ce passage n'est pas lu dans l'audio." : "Ce passage n'est pas encore analysé.", true);
  };
  const wire = useRef({ go, active });
  wire.current = { go, active };

  /** À brancher sur chaque rendu du livre. */
  const attach = (r: BookView) => {
    r.onClick((e, c) => {
      if (!wire.current.active || !c.window.getSelection()?.isCollapsed) return;
      const p = (c.document as Document & { caretPositionFromPoint(x: number, y: number): { offsetNode: Node; offset: number } | null }).caretPositionFromPoint(e.clientX, e.clientY);
      if (!p) return;
      const hit = dataRef.current?.sections[c.sectionIndex]?.find((s) => rangeRef.current(c, s)?.isPointInRange(p.offsetNode, p.offset));
      if (hit) wire.current.go(hit);
    });
  };
  const dataRef = useRef(data);
  dataRef.current = data;
  const rangeRef = useRef(rangeOf);
  rangeRef.current = rangeOf;

  const [preparing, setPreparing] = useState(false);
  const analyse = async () => {
    setPreparing(true);
    await run(bookText(item.id, file.id).then((b) => api.syncStart(item.id, file.id, b)));
    setPreparing(false);
  };

  // il écoute ce livre, texte ouvert, sans surlignage : dire une fois qu'il faut lancer l'analyse
  const hears = listening?.item === item.id, offered = useRef(false);
  useEffect(() => {
    if (hears && !data && !offered.current && (state?.state === "absent" || state?.state === "pause")) { offered.current = true; setPop(true); }
  }, [hears, data, state?.state]);

  const pct = Math.floor((state?.part ?? 0) * 100);
  const busy = state?.state === "encours";
  const ui = !state || state.state === "sans" ? null : (
    <>
      {data && !active && <button onClick={begin}><Headphones size={16} /> Lire et écouter</button>}
      {active && <button aria-pressed={follow} title={follow ? "La page suit la voix" : "Revenir au passage lu"} onClick={() => setFollow(!follow)}><LocateFixed size={16} /> {follow ? "Suivi" : "Suivre la voix"}</button>}
      {!["integre", "pret"].includes(state.state) && (
        <div className="ra">
          <button aria-expanded={pop} onClick={() => setPop(!pop)}><Sparkles size={16} /> {busy ? (state.phase === "modele" ? `Téléchargement ${pct} %` : `Analyse ${pct} %`) : state.state === "pause" ? "Reprendre l'analyse" : "Préparer le surlignage"}</button>
          {pop && (
            <div className="ra-pop" role="dialog" aria-label="Lire en écoutant">
              <h2>Lire en écoutant</h2>
              {busy ? <>
                <p>{state.phase === "modele" ? "Téléchargement du modèle vocal, une seule fois." : "Ton Mac écoute l'audiolivre et repère chaque phrase."}{state.phase === "analyse" && state.left !== undefined ? ` Encore ${length(state.left)}.` : ""}</p>
                <span className="bar"><i style={{ width: `${pct}%` }} /></span>
                <p>{state.usable ? "Le début est prêt : tu peux déjà lire en écoutant." : "Tu peux continuer à utiliser l'app."}</p>
                <button onClick={() => void run(api.syncStop())}>Mettre en pause</button>
              </> : <>
                <p>La phrase lue sera surlignée et la page suivra la voix. Ton Mac doit d'abord écouter l'audiolivre une fois{state.state === "pause" ? ` : ${pct} % sont déjà faits` : ""}. Rien n'est envoyé en ligne.</p>
                <p>{state.model ? "Un modèle vocal de 148 Mo sera téléchargé la première fois. " : ""}Le livre et l'audio doivent être la même version, dans la même langue.</p>
                {state.error && <p className="warn">{state.error}</p>}
                <button className="primary" disabled={preparing} onClick={() => void analyse()}>{preparing ? "Lecture du texte…" : state.state === "pause" ? "Reprendre" : "Analyser l'audiolivre"}</button>
              </>}
            </div>
          )}
        </div>
      )}
    </>
  );
  /** L'utilisateur tourne la page lui-même : ne plus la lui reprendre. */
  const moved = () => { if (active) setFollow(false); };
  return { ui, attach, moved, reading };
}
