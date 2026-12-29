import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { ArrowLeft, Captions, ExternalLink, FolderOpen, Gauge, Languages, Maximize, Minus, Pause, PictureInPicture2, Play, Plus, RotateCcw, RotateCw, Search, Settings2, SkipForward, Tv, Volume2, VolumeX } from "lucide-react";
import type { Track, VideoInfo } from "../../shared/types.ts";
import { api, bridge, fileUrl } from "../api.ts";
import { useStore } from "../store.tsx";
import { Cover } from "../ui.tsx";
import { closeOr, toggleFull, useIdle, useKeys, usePosition, useStored, type ReaderProps } from "./common.tsx";
import { Choice, Slide } from "./chrome.tsx";
import { parseVtt, type Cue } from "./vtt.ts";

const LANG: Record<string, string> = { fre: "fr", fra: "fr", fr: "fr", vf: "fr", vostfr: "fr", french: "fr", eng: "en", en: "en", english: "en", jpn: "ja", ja: "ja", jp: "ja", ara: "ar", ar: "ar", dut: "nl", nld: "nl", nl: "nl", ger: "de", deu: "de", de: "de", spa: "es", es: "es", ita: "it", it: "it" };
const lang2 = (l: string) => LANG[l.toLowerCase()] ?? "";
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const names = new Intl.DisplayNames("fr", { type: "language" });
// les codes « bibliographiques » de certains .mkv, inconnus du système
const OLD: Record<string, string> = { chi: "zh", may: "ms", cze: "cs", gre: "el", per: "fa", rum: "ro", slo: "sk", ice: "is", alb: "sq", arm: "hy", geo: "ka", mac: "mk", bur: "my", baq: "eu", wel: "cy", tib: "bo", mao: "mi" };
const langName = (code: string) => { if (!code || code === "und") return ""; try { return names.of(lang2(code) || OLD[code.toLowerCase()] || code) ?? code; } catch { return code; } };
const trackName = (t: Track, i: number) => {
  const n = langName(t.lang);
  return [n && n[0].toUpperCase() + n.slice(1), t.title.replace(/_/g, " ")].filter(Boolean).join(", ") || `Piste ${i + 1}`;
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
/** L'allure des sous-titres, gardée d'un film à l'autre. */
interface Look { color: string; back: string; edge: string; font: string; bold: string; low: number }
const LOOK: Look = { color: "#ffffff", back: "0", edge: "ombre", font: "sans", bold: "oui", low: 9 };
const COLORS: [string, string][] = [["#ffffff", "Blanc"], ["#ffe45c", "Jaune"], ["#8fe3ff", "Bleu clair"], ["#a6f0a0", "Vert clair"], ["#ffb3c7", "Rose"], ["#c9c9ce", "Gris"]];
const DUBBED = /(^|[^a-z])(vf|vff|vfq|vfi|truefrench|french)([^a-z]|$)/i;
type Mode = "direct" | "copy" | "h264";

export function VideoPlayer({ item, file, onClose, onNext, remoteUrl, remoteSubtitle, remoteReferer, remoteOrigin, remoteHls }: ReaderProps) {
  const { settings, run, toast } = useStore();
  const video = useRef<HTMLVideoElement>(null);
  const hls = useRef<Hls | null>(null);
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
  const [seeking, setSeeking] = useState(false);
  const [delay, setDelay] = useState(0);
  const [subSize, setSubSize] = useStored("taille-st", 1);
  const [kept, setLook] = useStored<Partial<Look>>("allure-st", {});
  const look = { ...LOOK, ...kept };
  const [menu, setMenu] = useState<"" | "audio" | "sub" | "look" | "speed">("");
  const [cast, setCast] = useState<{ state: "prepare" | "ready" | "play"; progress?: number; tv?: boolean; paused?: boolean; busy?: boolean } | null>(null);
  const tvButton = useRef<HTMLButtonElement>(null);
  const casting = useRef({ sent: "", picked: false, hold: 0 });
  const pos = usePosition(item, file, 10_000, undefined, Boolean(remoteUrl));
  const duration = info?.duration || (Number.isFinite(video.current?.duration) ? video.current!.duration : 0);
  const idle = useIdle(2600, paused || Boolean(menu) || !info?.hasVideo);

  const load = useCallback(async (m: Mode, a: number, t: number) => {
    const v = video.current;
    if (!v) return;
    const me = ++turn.current;
    setWaiting(true);
    setError("");
    setMode(m);
    setAudio(a);
    try {
      if (remoteUrl) {
        offsetRef.current = 0;
        setOffset(0);
        setTarget(null);
        hls.current?.destroy();
        hls.current = null;
        if (remoteHls && Hls.isSupported()) {
          const player = new Hls({ enableWorker: true });
          hls.current = player;
          await new Promise<void>((resolve, reject) => {
            let settled = false;
            const timeout = window.setTimeout(() => {
              if (settled) return;
              settled = true;
              reject(new Error("Le flux HLS met trop de temps à répondre."));
            }, 20_000);
            const finish = (error?: Error) => {
              if (settled) return;
              settled = true;
              clearTimeout(timeout);
              if (error) reject(error);
              else resolve();
            };
            player.once(Hls.Events.MEDIA_ATTACHED, () => player.loadSource(remoteUrl)); // une seule fois : la reprise rattache la vidéo
            player.on(Hls.Events.MANIFEST_PARSED, () => finish());
            let tries = 0, was = 0;
            player.on(Hls.Events.ERROR, (_event, data) => {
              if (!data.fatal) return;
              const why = new Error(`Flux HLS indisponible (${data.details}).`);
              if (!settled) { finish(why); return; }
              // coupure en pleine lecture : reprendre où on en était, sinon l'image reste figée
              if (v.currentTime > was + 10) { was = v.currentTime; tries = 0; }
              if (++tries > 4) setError(why.message);
              else window.setTimeout(() => {
                if (hls.current !== player) return;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR) player.recoverMediaError(); else player.startLoad();
              }, 2000 * (tries - 1));
            });
            player.attachMedia(v);
          });
        } else if (remoteHls && !v.canPlayType("application/vnd.apple.mpegurl")) {
          throw new Error("Ce flux HLS n'est pas pris en charge par ce lecteur.");
        } else {
          v.src = remoteUrl;
        }
        if (t > 0) v.currentTime = t;
        await v.play();
        return;
      }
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
  }, [item.id, file.id, remoteUrl, remoteHls]);

  const online = async (lang: string, asked: boolean) => {
    if (remoteUrl) {
      setSeeking(true);
      const p = await run(api.findRemoteSubtitle(item.id, file.season, file.episode, lang, asked));
      setSeeking(false);
      if (!p) { if (asked && p === null) toast("Aucun sous-titre sûr pour cette vidéo sur OpenSubtitles."); return; }
      setExtra((x) => [...x.filter((y) => y.id !== p.id), { id: p.id, title: `${cap(names.of(lang)!)}, OpenSubtitles` }]);
      // trouvé tout seul : remplace ceux d'ani-cli, pas un choix fait entre-temps
      setSub((s) => (asked || !s || s === "remote" ? p.id : s));
      return;
    }
    setSeeking(true);
    // hors ligne, la recherche automatique reste muette
    const p = await run(api.findSubtitle(item.id, file.id, lang, asked).catch((e: Error) => { if (!asked && /^Pas de réponse/.test(e.message)) return undefined; throw e; }));
    setSeeking(false);
    if (!p) { if (asked && p === null) toast("Aucun sous-titre sûr pour cette vidéo sur OpenSubtitles."); return; }
    setExtra((x) => [...x.filter((y) => y.id !== p.id), { id: p.id, title: `${cap(names.of(lang)!)}, OpenSubtitles` }]);
    setSub((s) => (asked ? p.id : s || p.id));
  };

  useEffect(() => {
    let live = true;
    if (remoteUrl) {
      const i: VideoInfo = { duration: 0, audio: [], subs: [], hasVideo: true, direct: true, copyVideo: false };
      setInfo(i);
      if (remoteSubtitle) {
        setExtra([{ id: "remote", title: "Anglais, ani-cli" }]);
        setSub("remote");
        const wantSub = lang2(settings.subLang);
        if (wantSub && wantSub !== "en" && settings.openSubtitlesKey) void online(wantSub, false);
      } else if (lang2(settings.subLang) && settings.openSubtitlesKey && !(lang2(settings.subLang) === "fr" && DUBBED.test(file.label) && !/vost/i.test(file.label))) void online(lang2(settings.subLang), false);
      const p = file.position;
      const start = p && !p.done && p.value > 5 ? p.value : 0;
      void load("direct", 0, start);
      return () => { live = false; turn.current++; hls.current?.destroy(); hls.current = null; if (video.current) { video.current.removeAttribute("src"); video.current.load(); } };
    }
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
      // rien dans ma langue, ni en sous-titres ni en audio : on cherche en ligne, sans déranger si rien n'est trouvé
      const dubbed = wantSub === "fr" && DUBBED.test(file.path.split("/").at(-1)!) && !/vost/i.test(file.path);
      if (i.hasVideo && wantSub && settings.openSubtitlesKey && !dubbed && !i.audio.some((t) => lang2(t.lang) === wantSub) && !i.subs.some((t) => t.text && lang2(t.lang) === wantSub)) void online(wantSub, false);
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
    const load = sub === "remote" ? api.remoteSubtitle(remoteSubtitle!, remoteReferer, remoteOrigin) : remoteUrl && sub.startsWith("f") ? api.remoteSubtitleFile(sub) : api.subtitle(item.id, file.id, sub);
    void run(load).then((t) => { if (live) { setSubBusy(false); if (t !== undefined) setCues(parseVtt(t)); else setSub(""); } });
    return () => { live = false; };
  }, [sub]);

  const now = () => cast?.state === "play" ? time : target ?? offsetRef.current + (video.current?.currentTime ?? 0);
  const seek = (t: number, force = false) => {
    const v = video.current;
    if (!v || !info) return;
    t = Math.max(0, Math.min(t, duration - 1));
    if (cast && !force) {
      if (cast.state !== "play") return;
      setTime(t);
      casting.current.hold = Date.now() + 3000; // la télé met un instant à suivre
      clearTimeout(seekTimer.current);
      seekTimer.current = window.setTimeout(() => void run(api.castSeek(t)), 250);
      return;
    }
    if (mode === "direct") { v.currentTime = t; setTime(t); return; }
    // un chargement encore en cours ne doit plus toucher à la position demandée
    turn.current++;
    // en flux, chaque saut relance ffmpeg : on attend la fin du geste
    setTarget(t);
    setTime(t);
    clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => void load(mode, audio, t), 250);
  };
  const startCast = async () => {
    const v = video.current;
    if (!v || cast) return;
    const start = now();
    v.pause();
    setMenu("");
    casting.current = { sent: castKey, picked: false, hold: 0 };
    setCast({ state: "prepare", progress: 0 });
    await run(api.castStart(item.id, file.id, { title: item.files.length > 1 || remoteUrl ? `${item.title}, ${file.label}` : item.title, start, audio, subs: castSubs() }, remoteUrl).catch((e) => { setCast(null); throw e; }));
  };
  const castSubs = () => {
    const chosen = subs.find((s) => s.id === sub), name = chosen?.name ?? "";
    // le décalage réglé ici suit sur la télé
    return { cues: cues.map((c) => ({ ...c, start: c.start - delay, end: c.end - delay })), name, lang: lang2(chosen?.lang ?? "") || (/^Français/.test(name) ? "fr" : /^Anglais/.test(name) ? "en" : "") };
  };
  const castKey = useMemo(() => JSON.stringify([cues, delay]), [cues, delay]);
  const castPick = (b: Element | null) => { const r = b?.getBoundingClientRect(); if (r) void run(api.castPick(r.x + r.width / 2, r.y + r.height / 2)); };
  // dès que la vidéo est prête et la recherche de sous-titres finie : la liste des télés ; ensuite, chaque changement de sous-titres suit
  useEffect(() => {
    if (!cast || cast.state === "prepare" || seeking || subBusy) return;
    const t = setTimeout(async () => {
      const c = casting.current;
      if (c.sent !== castKey) { c.sent = castKey; await run(api.castSubs(castSubs())); }
      if (!c.picked) { c.picked = true; castPick(tvButton.current); }
    }, 400);
    return () => clearTimeout(t);
  }, [cast?.state, castKey, seeking, subBusy]);
  const onCast = useRef((_d: { state: string; progress?: number; time?: number; tv?: boolean; paused?: boolean; busy?: boolean; error?: string }) => {});
  onCast.current = (d) => {
    if (d.time !== undefined && d.time >= 5 && duration && (d.tv || d.state === "end")) pos.save({ value: Math.round(d.time), total: Math.round(duration), done: d.time / duration > 0.92 });
    if (d.state !== "end") { setCast({ state: d.state as "prepare", progress: d.progress, tv: d.tv, paused: d.paused, busy: d.busy }); if (d.state === "play" && d.time !== undefined && Date.now() > casting.current.hold) setTime(d.time); return; }
    setCast(null);
    pos.flush();
    if (d.error) toast(d.error, true);
    if (d.time !== undefined) seek(d.time, true);
  };
  useEffect(() => {
    const off = bridge.on((name, d) => { if (name === "tele") onCast.current(d); });
    return () => { off(); void api.castStop(); };
  }, []);
  const toggle = () => { const v = video.current; if (cast) { if (cast.state === "play") void run(api.castPlay(Boolean(cast.paused))); return; } if (!v) return; if (v.ended && mode !== "direct" && !remoteUrl) void load(mode, audio, now() / duration > 0.92 ? 0 : now()); /* flux coupé : reprendre ici, pas au début du flux */ else { if (v.paused) void v.play().catch(() => {}); else v.pause(); } };
  const record = (flush = false) => {
    const t = now();
    if (!duration || t < 5) return;
    pos.save({ value: Math.round(t), total: Math.round(duration), done: t / duration > 0.92 });
    if (flush) pos.flush();
  };
  const onError = () => {
    const v = video.current;
    if (!v?.getAttribute("src")) return;
    if (remoteUrl) {
      const me = turn.current;
      const mediaError = v.error;
      const detail = mediaError?.message || ({
        1: "Lecture interrompue.",
        2: "Erreur réseau pendant la lecture.",
        3: "Impossible de décoder la vidéo.",
        4: "Format ou source vidéo non pris en charge.",
      }[mediaError?.code ?? 0] ?? "Le lecteur ne donne pas de détail.");
      setWaiting(false);
      setError(`Lecture du flux impossible : ${detail}`);
      if (remoteUrl.startsWith("app://local/torrent/")) {
        void api.torrentPlaybackError(remoteUrl).then((cause) => {
          if (cause && me === turn.current) setError(`Lecture du torrent impossible : ${cause}`);
        }).catch(() => {});
      }
      return;
    }
    if (!info) return;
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
  // pendant les réglages, un exemple quand personne ne parle
  const shownText = text.length || menu !== "look" ? text : ["Voici à quoi ressemblent\ntes sous-titres."];
  // « timeupdate » ne passe que 4 fois par seconde : trop lent pour des sous-titres
  useEffect(() => {
    if (paused || !cues.length) return;
    const t = setInterval(() => { if (target === null) setTime(now()); }, 80);
    return () => clearInterval(t);
  }, [paused, cues, target]);

  // sur la télé, seuls la lecture, la position et les sous-titres se commandent d'ici
  const waitTv = Boolean(cast) && cast!.state !== "play", choosing = Boolean(cast) && cast!.state !== "prepare" && !cast!.tv && !cast!.busy && casting.current.picked;
  const castText = !cast ? "" : cast.state === "prepare" ? "Préparation pour la télé" : cast.busy ? "Changement des sous-titres…" : cast.tv ? "Lecture sur la télé" : seeking || subBusy ? "Recherche des sous-titres…" : cast.state === "play" ? "La télé n'est plus connectée" : "Choisis ta télé";
  const still = cast?.state === "play" ? Boolean(cast.paused) : paused;
  const mine = lang2(settings.subLang), first = (l: string) => Number(Boolean(mine) && lang2(l) === mine);
  const subs = [...(info?.subs ?? []).map((s, i) => ({ id: s.id, name: trackName(s, i), text: s.text, lang: s.lang })).sort((a, b) => first(b.lang) - first(a.lang)), ...extra.map((e) => ({ id: e.id, name: e.title, text: true, lang: "" }))];
  const external = async () => { if (await run(api.openExternal(item.id, file.id).then(() => true))) onClose(); };
  return (
    <div className={`player${idle ? " idle" : ""}`} onClick={(e) => { if (menu && !(e.target as Element).closest(".menu")) setMenu(""); }}>
      <video ref={video} className={info && !info.hasVideo ? "hidden" : ""} onClick={() => (menu ? setMenu("") : toggle())} onDoubleClick={toggleFull}
        onTimeUpdate={() => { if (target === null && !video.current!.seeking) { setTime(now()); if (!video.current!.paused) record(); } }}
        onPlay={() => setPaused(false)} onPause={() => { setPaused(true); if (target === null) record(true); }}
        onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)} onCanPlay={() => setWaiting(false)} onError={onError}
        onEnded={() => { if (duration && now() / duration > 0.92) { pos.save({ value: Math.round(duration), total: Math.round(duration), done: true }); pos.flush(); if (onNext) onNext(); } }} />
      {info && !info.hasVideo && <div className="listen"><Cover item={item} /><h1>{file.label}</h1><p>{item.title}{item.creator ? `, ${item.creator}` : ""}</p></div>}
      {!cast && shownText.length > 0 && <div className={`subs ${look.edge} ${look.font}${look.low < 20 ? " bas" : ""}`} style={{ "--s": subSize, bottom: `${look.low}%`, color: look.color, "--fond": `rgb(0 0 0 / ${look.back}%)`, fontWeight: look.bold === "oui" ? 600 : 400 } as React.CSSProperties}>{shownText.map((t, i) => <p key={i}>{t}</p>)}</div>}
      {waiting && !error && <div className="spin" role="status" aria-label="Chargement" />}
      {error && <div className="oops"><p>{error}</p><button onClick={external}><ExternalLink size={16} /> Ouvrir avec une autre app</button></div>}
      {cast && <div className="cast">
        <Tv size={40} strokeWidth={1.5} />
        <h2 role="status">{castText}</h2>
        <span className="bar" role="progressbar" aria-label="Préparation" aria-valuenow={Math.round((cast.progress ?? 0) * 100)} hidden={cast.state !== "prepare"}><i style={{ width: `${(cast.progress ?? 0) * 100}%` }} /></span>
        <span className="row">
          {choosing && <button className="primary" onClick={(e) => castPick(e.currentTarget)}>Ouvrir la liste</button>}
          <button onClick={async () => { const played = cast.state === "play"; const t = await run(api.castStop()); setCast(null); pos.flush(); if (played && t) seek(t, true); }}>{cast.state === "play" ? "Arrêter" : "Annuler"}</button>
        </span>
      </div>}
      <header className="r-top">
        <button className="icon" onClick={onClose} aria-label="Fermer le lecteur" title="Fermer le lecteur"><ArrowLeft size={20} /></button>
        <span className="film"><b>{item.title}</b>{(item.files.length > 1 || remoteUrl) && <small>{file.label}</small>}</span>
      </header>
      <footer className="r-bot">
        <div className="ctl">
          <div className="row">
            <button className="icon" aria-label={muted ? "Remettre le son" : "Couper le son"} disabled={Boolean(cast)} onClick={() => setMuted(!muted)}>{muted || !volume ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
            <input className="vol" type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Volume" disabled={Boolean(cast)} style={{ "--p": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties} onChange={(e) => { setMuted(false); setVolume(Number(e.target.value)); }} />
          </div>
          <div className="row mid">
            <button className="icon" aria-label="Reculer de 10 secondes" disabled={waitTv} onClick={() => step(-10)}><RotateCcw size={20} /></button>
            <button className="icon play" aria-label={still ? "Lecture" : "Pause"} disabled={waitTv} onClick={toggle}>{still ? <Play size={24} fill="currentColor" /> : <Pause size={24} fill="currentColor" />}</button>
            <button className="icon" aria-label="Avancer de 10 secondes" disabled={waitTv} onClick={() => step(10)}><RotateCw size={20} /></button>
            {onNext && <button className="icon" aria-label="Suivant" title="Suivant" onClick={onNext}><SkipForward size={20} /></button>}
          </div>
          <div className="row end">
            {(info?.audio.length ?? 0) > 1 && <Pop icon={<Languages size={18} />} label="Audio" off={Boolean(cast)} on={menu === "audio"} toggle={() => setMenu(menu === "audio" ? "" : "audio")}>
              {info!.audio.map((t, i) => <button key={i} aria-pressed={audio === i} onClick={() => { setMenu(""); const t0 = now(); void load(info!.direct && i === 0 ? "direct" : mode === "direct" ? (info!.copyVideo ? "copy" : "h264") : mode, i, t0); }}>{trackName(t, i)}</button>)}
            </Pop>}
            {info?.hasVideo && <Pop icon={<Captions size={18} />} label="Sous-titres" on={menu === "sub" || menu === "look"} wide={menu === "look"} toggle={() => setMenu(menu === "sub" || menu === "look" ? "" : "sub")}>
              {menu === "look" ? <span className="sub-look">
                <header><button className="icon" aria-label="Revenir aux sous-titres" title="Revenir aux sous-titres" onClick={() => setMenu("sub")}><ArrowLeft size={16} /></button><b>Allure des sous-titres</b></header>
                <Slide label="Taille" min={0.6} max={3} step={0.1} value={subSize} show={`${Math.round(subSize * 100)} %`} onChange={setSubSize} />
                <Slide label="Hauteur" min={2} max={85} value={look.low} show={`${look.low} %`} onChange={(low) => setLook({ ...look, low })} />
                <span className="hues" role="group" aria-label="Couleur">{COLORS.map(([c, l]) => <button key={c} aria-label={l} title={l} aria-pressed={look.color === c} style={{ background: c }} onClick={() => setLook({ ...look, color: c })} />)}<input type="color" aria-label="Autre couleur" title="Autre couleur" value={look.color} onChange={(e) => setLook({ ...look, color: e.target.value })} /></span>
                <Choice label="Fond" value={look.back} onChange={(back) => setLook({ ...look, back })} options={[["0", "Aucun"], ["55", "Léger"], ["90", "Noir"]]} />
                <Choice label="Bord" value={look.edge} onChange={(edge) => setLook({ ...look, edge })} options={[["sans-bord", "Aucun"], ["ombre", "Ombre"], ["contour", "Contour"]]} />
                <Choice label="Police" value={look.font} onChange={(font) => setLook({ ...look, font })} options={[["sans", "Simple"], ["ronde", "Ronde"], ["serif", "Livre"]]} />
                <Choice label="Gras" value={look.bold} onChange={(bold) => setLook({ ...look, bold })} options={[["oui", "Oui"], ["non", "Non"]]} />
                <button className="link" onClick={() => { setLook({}); setSubSize(1); }}>Remettre par défaut</button>
              </span> : <>
                {subBusy && <p>Lecture des sous-titres. Sur un gros fichier, ça peut prendre une minute la première fois.</p>}
                <button aria-pressed={!sub} onClick={() => setSub("")}>Aucun</button>
                {subs.map((s) => <button key={s.id} disabled={!s.text} title={s.text ? "" : "Sous-titres en images : ouvre ce film avec une autre app pour les voir."} aria-pressed={sub === s.id} onClick={() => setSub(s.id)}>{s.name}{!s.text && " (images)"}</button>)}
                <hr />
                <button aria-label="Choisir un fichier de sous-titres…" onClick={async () => { const p = await run(api.pickSubtitle()); if (p) { setExtra((x) => [...x.filter((y) => y.id !== p.id), p]); setSub(p.id); } }}><FolderOpen size={14} /> Choisir un fichier…</button>
                {settings.openSubtitlesKey && <button disabled={seeking} onClick={() => void online(lang2(settings.subLang) || "fr", true)}><Search size={14} /> {seeking ? "Recherche en ligne…" : "Chercher sur OpenSubtitles"}</button>}
                <button disabled={Boolean(cast)} title={cast ? "La télé choisit l'allure de ses sous-titres." : undefined} onClick={() => setMenu("look")}><Settings2 size={14} /> Taille, couleur, position…</button>
                {sub && <div className="tune"><span>Décalage</span><button className="icon" aria-label="Sous-titres plus tôt" onClick={() => setDelay((d) => +(d + 0.25).toFixed(2))}><Minus size={14} /></button><b>{(-delay || 0).toLocaleString("fr")} s</b><button className="icon" aria-label="Sous-titres plus tard" onClick={() => setDelay((d) => +(d - 0.25).toFixed(2))}><Plus size={14} /></button></div>}
              </>}
            </Pop>}
            <Pop icon={<Gauge size={18} />} label="Vitesse" off={Boolean(cast)} on={menu === "speed"} toggle={() => setMenu(menu === "speed" ? "" : "speed")}>{[0.75, 1, 1.25, 1.5, 1.75, 2, 3].map((s) => <button key={s} aria-pressed={speed === s} onClick={() => { setSpeed(s); setMenu(""); }}>{s.toLocaleString("fr")}×</button>)}</Pop>
            {bridge.mac && info?.hasVideo && <button ref={tvButton} className={cast ? "icon on" : "icon"} aria-label="Regarder sur la télé" title="Regarder sur la télé" disabled={Boolean(cast)} onClick={() => void startCast()}><Tv size={18} /></button>}
            {info?.hasVideo && <button className="icon" aria-label="Image dans l'image" title="Image dans l'image" disabled={Boolean(cast)} onClick={() => void (document.pictureInPictureElement ? document.exitPictureInPicture() : video.current?.requestPictureInPicture().catch(() => {}))}><PictureInPicture2 size={18} /></button>}
            <button className="icon" aria-label="Plein écran" title="Plein écran" onClick={toggleFull}><Maximize size={18} /></button>
          </div>
        </div>
        <div className="seek">
          <span>{clock(time)}</span>
          <input type="range" min={0} max={duration || 1} step={1} value={Math.min(time, duration || 1)} aria-label="Position" disabled={waitTv} aria-valuetext={`${clock(time)} sur ${clock(duration)}`} style={{ "--p": `${duration ? (time / duration) * 100 : 0}%` } as React.CSSProperties} onChange={(e) => seek(Number(e.target.value))} />
          <span>-{clock(duration - time)}</span>
        </div>
      </footer>
    </div>
  );
}
function Pop({ icon, label, on, toggle, wide, off, children }: { wide?: boolean; off?: boolean; icon: React.ReactNode; label: string; on: boolean; toggle(): void; children: React.ReactNode }) {
  return <span className="menu"><button className="icon" aria-label={label} title={label} aria-expanded={on} disabled={off} onClick={toggle}>{icon}</button>{on && <span className={wide ? "menu-list wide" : "menu-list"}>{children}</span>}</span>;
}
