import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Gauge, ListMusic, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Timer, Volume2, X } from "lucide-react";
import type { AudioPart, Item } from "../../shared/types.ts";
import { api, coverUrl, fileUrl } from "../api.ts";
import { player } from "../player.ts";
import { useStore } from "../store.tsx";
import { Cover, span } from "../ui.tsx";
import { useStored } from "./common.tsx";

const clock = (s: number) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0"); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** Lecteur audio posé en bas de l'app : il continue pendant qu'on navigue ou qu'on lit. */
export function AudioPlayer({ item, fileId, at: from }: { item: Item; fileId: string; at?: number }) {
  const { listen, run, open: openSheet } = useStore();
  const audio = useRef<HTMLAudioElement>(null);
  const sid = useRef(crypto.randomUUID());
  const book = item.kind === "livre";
  const [parts, setParts] = useState<AudioPart[]>([]);
  const [current, setCurrent] = useState(fileId);
  const [time, setTime] = useState(0);
  const [paused, setPaused] = useState(true);
  const [big, setBig] = useState(false);
  const [pop, setPop] = useState<"" | "vitesse" | "minuterie">("");
  // la vitesse d'un audiolivre ne s'applique pas à la musique
  const [speed, setSpeed] = useStored(book ? "vitesse-livre" : "vitesse-musique", 1);
  const [volume, setVolume] = useStored("volume", 1);
  const [sleep, setSleep] = useState<{ until: number } | "chapitre" | null>(null);
  const [left, setLeft] = useState(0);
  // état lu par les évènements du lecteur, sans attendre un rendu
  const st = useRef({ file: fileId, offset: 0, stream: false, turn: 0, saved: 0, heard: 0, tick: 0, wanted: 0, retry: false, seek: 0 });

  const part = parts.find((p) => p.id === current);
  const duration = part?.duration || item.files.find((f) => f.id === current)?.position?.total || 0;
  const now = () => st.current.offset + (audio.current?.currentTime ?? 0);
  const marks = useMemo(() => parts.flatMap((p, n) => {
    const label = item.files.find((f) => f.id === p.id)?.label ?? `Partie ${n + 1}`;
    return p.chapters.length > 1 ? p.chapters.map((c, i) => ({ file: p.id, start: c.start, title: c.title || `Chapitre ${i + 1}` })) : [{ file: p.id, start: 0, title: label }];
  }), [parts, item.files]);
  const at = marks.reduce((m, c, i) => (c.file === current && c.start <= time + 0.3 ? i : m), 0);
  const mark = marks[at];
  const next = marks[at + 1];
  const markEnd = next && next.file === current ? next.start : duration;
  const idx = parts.findIndex((p) => p.id === current);
  const remaining = Math.max(0, duration - time) + parts.slice(idx + 1).reduce((s, p) => s + p.duration, 0);

  const save = (done = false) => {
    const total = parts.find((p) => p.id === st.current.file)?.duration ?? 0;
    const t = now();
    st.current.saved = Date.now();
    // l'audio d'un EPUB synchronisé n'a pas de position à lui : c'est la page du livre qui compte
    if (total && (t >= 3 || done) && !st.current.file.includes("~")) void run(api.savePosition(item.id, st.current.file, { value: Math.round(done ? total : t), total: Math.round(total), done: done || t > total - 5 }));
    if (st.current.heard >= 1) { void api.addTime(item.id, "listenTime", st.current.heard).catch(() => {}); st.current.heard = 0; }
  };
  const fromRef = useRef(from);
  fromRef.current = from;
  const saveRef = useRef(save);
  saveRef.current = save;

  const load = async (file: string, t: number, stream: boolean, play = true) => {
    const a = audio.current;
    if (!a) return;
    const me = ++st.current.turn;
    st.current.wanted = t;
    setTime(t);
    setCurrent(file);
    if (stream) {
      const s = await run(api.prepareStream(item.id, file, { sid: sid.current, t, audio: 0, copy: false }));
      if (!s || me !== st.current.turn) return;
      Object.assign(st.current, { file, offset: s.offset, stream });
      a.src = s.url;
    } else {
      Object.assign(st.current, { file, offset: 0, stream });
      a.src = fileUrl(item.id, file);
      a.currentTime = t;
    }
    a.playbackRate = a.defaultPlaybackRate = speed;
    if (play) await a.play().catch(() => {});
  };
  const goTo = (file: string, t: number) => {
    const a = audio.current;
    if (!a) return;
    if (file === st.current.file && !st.current.stream) { a.currentTime = t; setTime(t); return; }
    if (file !== st.current.file) save();
    st.current.retry = false;
    setTime(t);
    clearTimeout(st.current.seek);
    // en flux, chaque saut relance ffmpeg : on attend la fin du geste
    st.current.seek = window.setTimeout(() => void load(file, t, !(parts.find((p) => p.id === file)?.direct ?? true)), st.current.stream ? 250 : 0);
  };
  const start = (file: string) => { if (fromRef.current !== undefined) return fromRef.current; const p = item.files.find((f) => f.id === file)?.position; return p && !p.done && p.value > 5 ? Math.max(0, p.value - (book ? 3 : 0)) : 0; };

  useEffect(() => {
    let live = true;
    void run(api.audioParts(item.id, fileId)).then((p) => {
      if (!live) return;
      if (!p?.length) { listen(null); return; }
      setParts(p);
      void load(fileId, start(fileId), !(p.find((x) => x.id === fileId)?.direct ?? true));
    });
    const quit = () => saveRef.current();
    window.addEventListener("beforeunload", quit);
    return () => { live = false; st.current.turn++; clearTimeout(st.current.seek); window.removeEventListener("beforeunload", quit); saveRef.current(); void api.stopStream(sid.current); };
  }, []);
  // un autre fichier de la même fiche a été choisi
  useEffect(() => { if (parts.length && (fileId !== st.current.file || from !== undefined)) goTo(fileId, start(fileId)); }, [fileId, from]);
  const goRef = useRef(goTo);
  goRef.current = goTo;
  useEffect(() => {
    Object.assign(player, { item: item.id, time: now, seek: (f: string, t: number) => { goRef.current(f, t); void audio.current?.play().catch(() => {}); } });
    return () => { player.item = ""; player.file = ""; };
  }, []);
  player.file = current;
  useEffect(() => { const a = audio.current; if (a) { a.volume = volume; a.playbackRate = a.defaultPlaybackRate = speed; } }, [volume, speed]);

  const toggle = () => { const a = audio.current; if (a) { if (a.paused) void a.play().catch(() => {}); else a.pause(); } };
  const skip = (d: number) => goTo(st.current.file, Math.max(0, Math.min(duration - 1, now() + d)));
  const prev = () => { const m = mark && now() - mark.start > 4 ? mark : marks[at - 1] ?? mark; if (m) goTo(m.file, m.start); };
  const forward = () => { if (next) goTo(next.file, next.start); };

  const onTime = () => {
    const s = st.current, t = now(), clockNow = Date.now();
    if (audio.current!.paused || audio.current!.seeking) { s.tick = clockNow; return; }
    if (s.tick && clockNow - s.tick < 5000) s.heard += (clockNow - s.tick) / 1000;
    s.tick = clockNow;
    if (sleep === "chapitre" && t >= markEnd - 0.4 && mark) { audio.current!.pause(); setSleep(null); }
    if (sleep && typeof sleep === "object") { setLeft(sleep.until - clockNow); if (clockNow >= sleep.until) { audio.current!.pause(); setSleep(null); } }
    setTime(t);
    if (clockNow - s.saved > 10_000) save();
  };
  const onEnded = () => {
    // un flux coupé avant la fin n'est pas une fin
    if (duration && now() < duration - 5) { setPaused(true); return; }
    save(true);
    const n = parts[idx + 1];
    if (n && sleep !== "chapitre") void load(n.id, 0, !n.direct);
    else { setPaused(true); setSleep(null); }
  };

  // touches multimédia du clavier, écouteurs et centre de contrôle du Mac
  const actions = useRef({ toggle, skip, prev, forward });
  actions.current = { toggle, skip, prev, forward };
  useEffect(() => {
    const m = navigator.mediaSession;
    const set = (k: MediaSessionAction, f: (() => void) | null) => m.setActionHandler(k, f);
    set("play", () => actions.current.toggle()); set("pause", () => actions.current.toggle());
    set("previoustrack", () => (book ? actions.current.skip(-15) : actions.current.prev())); set("nexttrack", () => (book ? actions.current.skip(30) : actions.current.forward()));
    return () => { for (const k of ["play", "pause", "previoustrack", "nexttrack"] as const) set(k, null); m.metadata = null; };
  }, []);
  useEffect(() => { navigator.mediaSession.metadata = new MediaMetadata({ title: mark?.title || item.title, artist: item.creator ?? "", album: item.title }); }, [mark?.title, item.title, item.creator]);
  useEffect(() => {
    if (!big) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setBig(false); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [big]);

  const sleepLabel = sleep === "chapitre" ? "Fin du chapitre" : sleep ? `${Math.max(1, Math.ceil(left / 60_000))} min` : "Minuterie";
  const playBtn = (size: number) => <button className="icon ap-play" aria-label={paused ? "Lecture" : "Pause"} onClick={toggle}>{paused ? <Play size={size} fill="currentColor" /> : <Pause size={size} fill="currentColor" />}</button>;
  const seek = <input type="range" min={0} max={Math.round(duration) || 1} value={Math.min(time, duration || 1)} aria-label="Position audio" aria-valuetext={`${clock(time)} sur ${clock(duration)}`} style={{ "--p": `${duration ? (time / duration) * 100 : 0}%` } as React.CSSProperties} onChange={(e) => goTo(current, Number(e.target.value))} />;
  return (
    <>
      <audio ref={audio} onTimeUpdate={onTime} onPlay={() => { st.current.tick = Date.now(); setPaused(false); }} onPause={() => { setPaused(true); if (!audio.current?.ended) save(); }} onEnded={onEnded}
        onError={() => { if (st.current.stream || st.current.retry || !audio.current?.getAttribute("src")) return; st.current.retry = true; void load(st.current.file, st.current.wanted, true); }} />
      {big && (
        <aside className="listen-panel" aria-label="Lecteur audio">
          {item.cover && <div className="lp-bg" style={{ backgroundImage: `url("${coverUrl(item.cover)}")` }} />}
          <header><button className="icon" aria-label="Réduire le lecteur" onClick={() => setBig(false)}><ChevronDown size={20} /></button><button onClick={() => { setBig(false); openSheet(item.id); }}>Voir la fiche</button></header>
          <div className="lp-main">
            <Cover item={item} />
            <h1>{item.title}</h1><p>{item.creator}</p>
            <div className="seek"><span>{clock(time)}</span>{seek}<span>-{clock(duration - time)}</span></div>
            {book && <small>{span(remaining / speed)} restantes{speed !== 1 ? ` à ${speed.toLocaleString("fr")}×` : ""}</small>}
            <div className="row lp-ctl">
              <button className="icon" aria-label="Chapitre précédent" onClick={prev}><SkipBack size={20} /></button><button className="icon" aria-label="Reculer de 15 secondes" onClick={() => skip(-15)}><RotateCcw size={24} /><sub>15</sub></button>
              {playBtn(28)}
              <button className="icon" aria-label="Avancer de 30 secondes" onClick={() => skip(30)}><RotateCw size={24} /><sub>30</sub></button><button className="icon" aria-label="Chapitre suivant" disabled={!next} onClick={forward}><SkipForward size={20} /></button>
            </div>
            <div className="row lp-tools">
              <button aria-expanded={pop === "vitesse"} onClick={() => setPop(pop === "vitesse" ? "" : "vitesse")}><Gauge size={16} /> {speed.toLocaleString("fr")}×</button>
              <button aria-expanded={pop === "minuterie"} aria-pressed={Boolean(sleep)} onClick={() => setPop(pop === "minuterie" ? "" : "minuterie")}><Timer size={16} /> {sleepLabel}</button>
              <label><Volume2 size={16} /><input className="vol" type="range" min={0} max={1} step={0.05} value={volume} aria-label="Volume audio" style={{ "--p": `${volume * 100}%` } as React.CSSProperties} onChange={(e) => setVolume(Number(e.target.value))} /></label>
            </div>
            {pop === "vitesse" && <div className="chips" role="group" aria-label="Vitesse">{SPEEDS.map((s) => <button key={s} aria-pressed={s === speed} onClick={() => { setSpeed(s); setPop(""); }}>{s.toLocaleString("fr")}×</button>)}</div>}
            {pop === "minuterie" && <div className="chips" role="group" aria-label="Arrêter dans">{[15, 30, 45, 60].map((m) => <button key={m} onClick={() => { setSleep({ until: Date.now() + m * 60_000 }); setLeft(m * 60_000); setPop(""); }}>{m} min</button>)}<button onClick={() => { setSleep("chapitre"); setPop(""); }}>Fin du chapitre</button>{sleep && <button onClick={() => { setSleep(null); setPop(""); }}>Annuler</button>}</div>}
          </div>
          {marks.length > 1 && <nav aria-label="Chapitres"><h2><ListMusic size={16} /> {book ? "Chapitres" : "Pistes"}</h2><ol>{marks.map((m, i) => <li key={m.file + m.start}><button aria-current={i === at ? "true" : undefined} onClick={() => goTo(m.file, m.start)}><span>{m.title}</span><small>{clock((marks[i + 1]?.file === m.file ? marks[i + 1].start : parts.find((p) => p.id === m.file)!.duration) - m.start)}</small></button></li>)}</ol></nav>}
        </aside>
      )}
      <section className="ap" aria-label="En écoute">
        <button className="ap-what" aria-label={`Ouvrir le lecteur : ${item.title}`} onClick={() => setBig(!big)}><Cover item={item} /><span><b>{item.title}</b><small>{mark?.title}</small></span></button>
        <button className="icon" aria-label="Reculer de 15 s" onClick={() => skip(-15)}><RotateCcw size={18} /></button>{playBtn(18)}<button className="icon" aria-label="Avancer de 30 s" onClick={() => skip(30)}><RotateCw size={18} /></button>
        <div className="seek"><span>{clock(time)}</span>{big ? <span className="grow" /> : seek}<span>{book ? `${span(remaining / speed)} restantes` : `-${clock(duration - time)}`}</span></div>
        {sleep && <small>{sleepLabel}</small>}
        <button className="icon" aria-label={big ? "Réduire" : "Agrandir"} onClick={() => setBig(!big)}>{big ? <ChevronDown size={18} /> : <ChevronUp size={18} />}</button>
        <button className="icon" aria-label="Arrêter l'écoute" onClick={() => listen(null)}><X size={18} /></button>
      </section>
    </>
  );
}
