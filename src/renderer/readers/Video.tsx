import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Captions, ExternalLink, Gauge, Languages, Maximize, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX } from "lucide-react";
import type { Track, VideoInfo } from "../../shared/types.ts";
import { api, fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover } from "../ui.tsx";
import { closeOr, toggleFull, useIdle, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";
import { parseVtt, type Cue } from "./vtt.ts";

const LANG: Record<string, string> = { fre: "fr", fra: "fr", fr: "fr", vf: "fr", vostfr: "fr", french: "fr", eng: "en", en: "en", english: "en", jpn: "ja", ja: "ja", jp: "ja", ara: "ar", ar: "ar", dut: "nl", nld: "nl", nl: "nl", ger: "de", deu: "de", de: "de", spa: "es", es: "es", ita: "it", it: "it" };
const lang2 = (l: string) => LANG[l.toLowerCase()] ?? "";
const names = new Intl.DisplayNames("fr", { type: "language" });
const trackName = (t: Track, i: number) => {
  const l = lang2(t.lang);
  const n = l ? names.of(l)! : t.lang;
  return [n && n[0].toUpperCase() + n.slice(1), t.title].filter(Boolean).join(", ") || `Piste ${i + 1}`;
};
const clock = (s: number) => {
  s = Math.max(0, Math.floor(s || 0));
  const m = String(Math.floor((s % 3600) / 60)), sec = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${m.padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
/** Une copie démarre à l'image clé, parfois 10 s trop tôt, et un flux ne permet pas de sauter dedans :
    on passe ces secondes en accéléré, sans son et sans les montrer. */
async function catchUp(v: HTMLVideoElement, by: number, live: () => boolean, restore: () => void) {
  if (by < 0.3) return;
  v.style.visibility = "hidden";
  v.muted = true;
  v.playbackRate = 16;
  try {
    await v.play();
    const stop = performance.now() + 8000;
    while (live() && !v.error && !v.ended && v.currentTime < by - 0.15 && performance.now() < stop) await new Promise((r) => setTimeout(r, 10));
  } finally {
    restore();
    v.style.visibility = "";
  }
}
type Mode = "direct" | "copy" | "h264";

export function VideoPlayer({ item, file, onClose, onNext }: ReaderProps) {
  const { settings, run } = useStore();
  const video = useRef<HTMLVideoElement>(null);
  const sid = useRef(crypto.randomUUID());
  const turn = useRef(0);
  const seekTimer = useRef(0);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [mode, setMode] = useState<Mode>("direct");
  const [audio, setAudio] = useState(0);
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(0);
  const [time, setTime] = useState(file.position && !file.position.done ? file.position.value : 0);
  const [target, setTarget] = useState<number | null>(null);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState("");
  const [volume, setVolume] = useStored("volume", 1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useStored("vitesse", 1);
  const wish = useRef({ muted, speed });
  wish.current = { muted, speed };
  const [sub, setSub] = useState("");
  const [extra, setExtra] = useState<{ id: string; title: string }[]>([]);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subBusy, setSubBusy] = useState(false);
  const [delay, setDelay] = useState(0);
  const [subSize, setSubSize] = useStored("taille-st", 1);
  const [menu, setMenu] = useState<"" | "audio" | "sub" | "speed">("");
  const pos = usePosition(item, file, 10_000);
  const duration = info?.duration || (Number.isFinite(video.current?.duration) ? video.current!.duration : 0);
  const idle = useIdle(2600, paused || Boolean(menu) || !info?.hasVideo);

  const load = useCallback(async (m: Mode, a: number, t: number) => {
    const v = video.current;
    if (!v) return;
    const me = ++turn.current;
    setWaiting(true);
    setMode(m);
    setAudio(a);
    try {
      if (m === "direct") {
        offsetRef.current = 0;
        setOffset(0);
        void api.stopStream(sid.current);
        v.src = fileUrl(item.id, file.id);
        v.currentTime = t;
      } else {
        setTarget(t);
        setTime(t);
        const s = await api.prepareStream(item.id, file.id, { sid: sid.current, t, audio: a, copy: m === "copy" });
        if (me !== turn.current) return;
        offsetRef.current = s.offset;
        setOffset(s.offset);
        v.src = s.url;
        await catchUp(v, t - s.offset, () => me === turn.current, () => { v.muted = wish.current.muted; v.playbackRate = wish.current.speed; });
        if (me !== turn.current) return;
      }
      setTarget(null);
      await v.play();
    } catch (e) {
      // « AbortError » : une autre lecture a pris la place
      if (me === turn.current) setTarget(null);
      if (me === turn.current && (e as Error).name !== "AbortError" && !v.error) setError((e as Error).message);
    }
  }, [item.id, file.id]);

  useEffect(() => {
    let live = true;
    const hevc = document.createElement("video").canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"') !== "";
    api.videoInfo(item.id, file.id, hevc).then((i) => {
      if (!live) return;
      setInfo(i);
      const want = lang2(settings.audioLang);
      const a = Math.max(0, want ? i.audio.findIndex((t) => lang2(t.lang) === want) : 0);
      const wantSub = lang2(settings.subLang);
      // sous-titres utiles seulement si l'audio choisi est dans une autre langue
      if (wantSub && lang2(i.audio[a]?.lang ?? "") !== wantSub) {
        const list = i.subs.filter((s) => s.text && lang2(s.lang) === wantSub);
        setSub((list.find((s) => !/forc/i.test(s.title)) ?? list[0])?.id ?? "");
      }
      const p = file.position;
      const start = p && !p.done && p.value > 5 ? p.value : 0;
      void load(i.direct && a === 0 ? "direct" : i.copyVideo ? "copy" : "h264", a, start);
    }, (e) => live && setError(e.message));
    return () => {
      live = false;
      turn.current++;
      clearTimeout(seekTimer.current);
      void api.stopStream(sid.current);
      if (video.current) { video.current.removeAttribute("src"); video.current.load(); }
    };
  }, []);

  useEffect(() => { const v = video.current; if (v) { v.volume = volume; v.muted = muted; } }, [volume, muted]);
  useEffect(() => { if (video.current) { video.current.defaultPlaybackRate = speed; video.current.playbackRate = speed; } }, [speed]);
  useEffect(() => {
    setCues([]);
    if (!sub) return;
    let live = true;
    setSubBusy(true);
    void run(api.subtitle(item.id, file.id, sub)).then((t) => { if (live) { setSubBusy(false); if (t !== undefined) setCues(parseVtt(t)); else setSub(""); } });
    return () => { live = false; };
  }, [sub]);

  const now = () => target ?? offsetRef.current + (video.current?.currentTime ?? 0);
  const seek = (t: number) => {
    const v = video.current;
    if (!v || !info) return;
    t = Math.max(0, Math.min(t, duration - 1));
    if (mode === "direct") { v.currentTime = t; setTime(t); return; }
    // un chargement encore en cours ne doit plus toucher à la position demandée
    turn.current++;
    // en flux, chaque saut relance ffmpeg : on attend la fin du geste
    setTarget(t);
    setTime(t);
    clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => void load(mode, audio, t), 250);
  };
  const toggle = () => { const v = video.current; if (v) { if (v.paused) void v.play().catch(() => {}); else v.pause(); } };
  const record = (flush = false) => {
    const t = now();
    if (!duration || t < 5) return;
    pos.save({ value: Math.round(t), total: Math.round(duration), done: t / duration > 0.92 });
    if (flush) pos.flush();
  };
  const onError = () => {
    const v = video.current;
    if (!v?.getAttribute("src") || !info) return;
    const t = time;
    if (mode === "direct") void load(info.copyVideo ? "copy" : "h264", audio, t);
    else if (mode === "copy" && info.hasVideo) void load("h264", audio, t);
    else setError("Ce fichier ne peut pas être lu ici.");
  };
  const step = (d: number) => seek(now() + d);
  useKeys({
    " ": toggle, k: toggle, ArrowLeft: () => step(-10), ArrowRight: () => step(10), j: () => step(-30), l: () => step(30), f: toggleFull, m: () => setMuted(!muted),
    ArrowUp: () => setVolume(Math.min(1, volume + 0.05)), ArrowDown: () => setVolume(Math.max(0, volume - 0.05)), n: () => onNext?.(), Escape: menu ? () => setMenu("") : closeOr(onClose),
  });
  const text = useMemo(() => cues.filter((c) => time + delay >= c.start && time + delay < c.end).map((c) => c.text), [cues, time, delay]);
  // « timeupdate » ne passe que 4 fois par seconde : trop lent pour des sous-titres
  useEffect(() => {
    if (paused || !cues.length) return;
    const t = setInterval(() => { if (target === null) setTime(now()); }, 80);
    return () => clearInterval(t);
  }, [paused, cues, target]);

  const subs = [...(info?.subs ?? []).map((s, i) => ({ id: s.id, name: trackName(s, i), text: s.text })), ...extra.map((e) => ({ id: e.id, name: e.title, text: true }))];
  const external = async () => { if (await run(api.openExternal(item.id, file.id).then(() => true))) onClose(); };
  return (
    <div className={`player${idle ? " idle" : ""}`} onClick={(e) => { if (menu && !(e.target as Element).closest(".pop, .menu")) setMenu(""); }}>
      <video ref={video} className={info && !info.hasVideo ? "hidden" : ""} onClick={() => (menu ? setMenu("") : toggle())} onDoubleClick={toggleFull}
        onTimeUpdate={() => { if (target === null && !video.current!.seeking) { setTime(now()); if (!video.current!.paused) record(); } }}
        onPlay={() => setPaused(false)} onPause={() => { setPaused(true); if (target === null) record(true); }}
        onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)} onCanPlay={() => setWaiting(false)} onError={onError}
        onEnded={() => { if (duration && now() / duration > 0.92) { pos.save({ value: Math.round(duration), total: Math.round(duration), done: true }); pos.flush(); if (onNext) onNext(); } }} />
      {info && !info.hasVideo && <div className="listen"><Cover item={item} /><h1>{file.label}</h1><p>{item.title}{item.creator ? `, ${item.creator}` : ""}</p></div>}
      {text.length > 0 && <div className="subs" style={{ "--s": subSize } as React.CSSProperties}>{text.map((t, i) => <p key={i}>{t}</p>)}</div>}
      {waiting && !error && <div className="spin" role="status" aria-label="Chargement" />}
      {error && <div className="oops"><p>{error}</p><button onClick={external}><ExternalLink size={15} /> Ouvrir avec une autre app</button></div>}
      <header className="r-top">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur"><ArrowLeft size={20} /></button>
        <b>{item.title}</b><span>{item.files.length > 1 ? file.label : ""}</span>
      </header>
      <footer className="r-bot">
        <div className="seek">
          <span>{clock(time)}</span>
          <input type="range" min={0} max={duration || 1} step={1} value={Math.min(time, duration || 1)} aria-label="Position" aria-valuetext={`${clock(time)} sur ${clock(duration)}`} style={{ "--p": `${duration ? (time / duration) * 100 : 0}%` } as React.CSSProperties} onChange={(e) => seek(Number(e.target.value))} />
          <span>-{clock(duration - time)}</span>
        </div>
        <div className="ctl">
          <div className="row">
            <button className="icon" aria-label={muted ? "Remettre le son" : "Couper le son"} onClick={() => setMuted(!muted)}>{muted || !volume ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
            <input className="vol" type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Volume" style={{ "--p": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties} onChange={(e) => { setMuted(false); setVolume(Number(e.target.value)); }} />
          </div>
          <div className="row mid">
            <button className="icon" aria-label="Reculer de 10 secondes" onClick={() => step(-10)}><RotateCcw size={22} /></button>
            <button className="icon play" aria-label={paused ? "Lecture" : "Pause"} onClick={toggle}>{paused ? <Play size={26} fill="currentColor" /> : <Pause size={26} fill="currentColor" />}</button>
            <button className="icon" aria-label="Avancer de 10 secondes" onClick={() => step(10)}><RotateCw size={22} /></button>
            {onNext && <button className="icon" aria-label="Suivant" title="Suivant" onClick={onNext}><SkipForward size={20} /></button>}
          </div>
          <div className="row end">
            {(info?.audio.length ?? 0) > 1 && <Pop icon={<Languages size={18} />} label="Audio" on={menu === "audio"} toggle={() => setMenu(menu === "audio" ? "" : "audio")}>
              {info!.audio.map((t, i) => <button key={i} aria-pressed={audio === i} onClick={() => { setMenu(""); const t0 = now(); void load(info!.direct && i === 0 ? "direct" : mode === "direct" ? (info!.copyVideo ? "copy" : "h264") : mode, i, t0); }}>{trackName(t, i)}</button>)}
            </Pop>}
            {info?.hasVideo && <Pop icon={<Captions size={18} />} label="Sous-titres" on={menu === "sub"} toggle={() => setMenu(menu === "sub" ? "" : "sub")}>
              <button aria-pressed={!sub} onClick={() => setSub("")}>Aucun</button>
              {subs.map((s) => <button key={s.id} disabled={!s.text} title={s.text ? "" : "Sous-titres en images : ouvre ce film avec une autre app pour les voir."} aria-pressed={sub === s.id} onClick={() => setSub(s.id)}>{s.name}{!s.text && " (images)"}</button>)}
              <button onClick={async () => { const p = await run(api.pickSubtitle()); if (p) { setExtra((x) => [...x.filter((y) => y.id !== p.id), p]); setSub(p.id); } }}>Choisir un fichier…</button>
              {sub && <div className="tune"><span>Décalage</span><button aria-label="Sous-titres plus tard" onClick={() => setDelay((d) => +(d - 0.25).toFixed(2))}>−</button><b>{(-delay || 0).toLocaleString("fr")} s</b><button aria-label="Sous-titres plus tôt" onClick={() => setDelay((d) => +(d + 0.25).toFixed(2))}>+</button></div>}
              {sub && <div className="tune"><span>Taille</span><button aria-label="Plus petit" onClick={() => setSubSize(Math.max(0.6, +(subSize - 0.1).toFixed(1)))}>−</button><b>{Math.round(subSize * 100)} %</b><button aria-label="Plus grand" onClick={() => setSubSize(Math.min(2, +(subSize + 0.1).toFixed(1)))}>+</button></div>}
              {subBusy && <p>Lecture des sous-titres. Sur un gros fichier, ça peut prendre une minute la première fois.</p>}
            </Pop>}
            <Pop icon={<Gauge size={18} />} label="Vitesse" on={menu === "speed"} toggle={() => setMenu(menu === "speed" ? "" : "speed")}>{[0.75, 1, 1.25, 1.5, 1.75, 2, 3].map((s) => <button key={s} aria-pressed={speed === s} onClick={() => { setSpeed(s); setMenu(""); }}>{s.toLocaleString("fr")}×</button>)}</Pop>
            {info?.hasVideo && <button className="icon" aria-label="Image dans l'image" title="Image dans l'image" onClick={() => void (document.pictureInPictureElement ? document.exitPictureInPicture() : video.current?.requestPictureInPicture().catch(() => {}))}><PictureInPicture2 size={18} /></button>}
            <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
          </div>
        </div>
      </footer>
    </div>
  );
}
function Pop({ icon, label, on, toggle, children }: { icon: React.ReactNode; label: string; on: boolean; toggle(): void; children: React.ReactNode }) {
  return <span className="menu"><button className="icon" aria-label={label} title={label} aria-expanded={on} onClick={toggle}>{icon}</button>{on && <span className="menu-list pop">{children}</span>}</span>;
}
