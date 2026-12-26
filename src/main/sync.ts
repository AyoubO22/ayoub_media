// Lire en écoutant : état, modèle vocal et lancement de l'analyse, un livre à la fois.
import { powerSaveBlocker, utilityProcess, type UtilityProcess } from "electron";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { readerFor } from "../shared/kinds.ts";
import { CHUNK, STRANGER, chunkName, langOf, stranger, type BookText, type SyncData, type SyncState } from "../shared/sync.ts";
import { epubOverlay } from "./archive.ts";
import * as ff from "./ffmpeg.ts";
import { download } from "./http.ts";
import type { Library } from "./library.ts";
import type { Job, Report } from "./voix.ts";

const MODEL = { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin", sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe" };

export class Sync {
  private running: { item: string; file: string; state: SyncState; stop: AbortController; child?: UtilityProcess } | null = null;
  private errors = new Map<string, string>();
  private o: { lib: () => Library; here: string; userData: string; filePath(item: string, file: string): Promise<string>; send(name: string, data: unknown): void };
  constructor(o: Sync["o"]) { this.o = o; }

  private get model() { return path.join(this.o.userData, "models", "ggml-base.bin"); }
  private out(item: string, file: string) { return path.join(this.o.lib().dir, "sync", `${item}-${file}.json`); }
  private audio(item: string) { return this.o.lib().get(item).files.filter((f) => readerFor(f.path) === "audio"); }
  private async kept(file: string, now = file) {
    const s = await stat(now);
    return path.join(this.o.userData, "cache", "voix", createHash("sha1").update(`${file}|${s.size}|${s.mtimeMs}`).digest("hex"));
  }

  /** L'audio déjà écouté suit un fichier déplacé. */
  async moved(from: string, to: string) {
    if (readerFor(to) !== "audio") return;
    const [a, b] = await Promise.all([this.kept(from, to), this.kept(to)]);
    if (existsSync(a) && !existsSync(b)) await rename(a, b);
  }

  /** Synchronisation à utiliser : celle de l'éditeur si le livre n'a pas d'audio à part. */
  async data(item: string, file: string): Promise<SyncData | null> {
    const audio = this.audio(item).map((f) => f.id);
    if (!audio.length) {
      const o = await epubOverlay(await this.o.filePath(item, file));
      return o && { audio: o.audio.map((_, n) => `${file}~${n}`), complete: true, sections: Object.fromEntries(Object.entries(o.sections).map(([k, l]) => [k, l.map(({ n, ...s }) => ({ ...s, a: `${file}~${n}` }))])) };
    }
    try {
      const d = JSON.parse(await readFile(this.out(item, file), "utf8")) as SyncData;
      return d.audio.join() === audio.join() ? d : null; // les fichiers audio ont changé depuis
    } catch { return null; }
  }

  async state(item: string, file: string): Promise<SyncState> {
    if (this.running?.item === item && this.running.file === file) return this.running.state;
    const audio = this.audio(item);
    const d = await this.data(item, file);
    if (!audio.length) return { state: d ? "integre" : "sans", usable: Boolean(d), part: 1 };
    if (d?.complete) {
      const found = Object.values(d.sections).flat().length, all = Object.values(d.counts ?? {}).reduce((n, x) => n + x, 0);
      const seconds = found < all / 5 ? (await Promise.all(audio.map((f) => ff.probe(f.path).then((p) => p.duration, () => 0)))).reduce((n, x) => n + x, 0) : 0;
      if (!stranger(d, seconds)) return { state: "pret", usable: true, part: 1 };
      return { state: "pause", usable: false, part: 1, model: !existsSync(this.model), error: STRANGER };
    }
    let have = 0, all = 0;
    for (const f of audio) {
      try {
        all += Math.ceil((await ff.probe(f.path)).duration / CHUNK);
        have += new Set((await readdir(await this.kept(f.path)).catch(() => [])).filter((n) => n.endsWith(".json")).map((n) => parseInt(n))).size;
      } catch { /* disque débranché */ }
    }
    return { state: have ? "pause" : "absent", usable: Boolean(d), part: all ? Math.min(1, have / all) : 0, model: !existsSync(this.model), error: this.errors.get(file) };
  }

  private tell(patch: Partial<SyncState>) {
    const r = this.running;
    if (!r) return;
    r.state = { ...r.state, ...patch };
    this.o.send("sync", { item: r.item, file: r.file, state: r.state });
  }

  async start(item: string, file: string, book: BookText) {
    if (this.running) {
      if (this.running.file === file) return;
      throw new Error(`Une analyse est déjà en cours : « ${this.o.lib().get(this.running.item).title} ». Attends qu'elle finisse ou mets-la en pause.`);
    }
    if (!book.sections.some((s) => s.sentences.length)) throw new Error("Cet EPUB ne contient pas de texte à suivre.");
    const before = await this.state(item, file);
    if (this.running) return;
    const stop = new AbortController();
    this.errors.delete(file);
    this.running = { item, file, stop, state: { state: "encours", usable: before.usable, part: before.part, phase: "analyse" } };
    this.tell({});
    const awake = powerSaveBlocker.start("prevent-app-suspension");
    void this.work(item, file, book, stop.signal)
      .catch((e: Error) => { if (!stop.signal.aborted) { console.error("[voix]", e.message); this.errors.set(file, e.message); } })
      .finally(async () => {
        powerSaveBlocker.stop(awake);
        this.running = null;
        const state = await this.state(item, file).catch(() => null); // la fiche a pu être supprimée
        this.o.send("sync", { item, file, state });
      });
  }

  stop() { this.running?.stop.abort(); this.running?.child?.kill(); }

  private async work(item: string, file: string, book: BookText, signal: AbortSignal) {
    const parts: Job["parts"] = [];
    let missing = false;
    for (const f of this.audio(item)) {
      const p = await this.o.filePath(item, f.id);
      const { duration } = await ff.probe(p), dir = await this.kept(p);
      if (!duration) throw new Error(`Durée inconnue : ${path.basename(p)}`);
      parts.push({ id: f.id, path: p, duration, dir });
      const have = new Set(await readdir(dir).catch(() => [])), lang = langOf(book);
      for (let n = 0; n * CHUNK < duration; n++) missing ||= !have.has(chunkName(n, lang, book.lang));
    }
    if (missing && !existsSync(this.model)) {
      this.tell({ phase: "modele", part: 0 });
      let last = 0;
      await download(MODEL.url, this.model, MODEL.sha256, signal, (part) => { if (part - last > 0.01) { last = part; this.tell({ part }); } });
      this.tell({ phase: "analyse", part: 0 });
    }
    await mkdir(path.dirname(this.out(item, file)), { recursive: true });
    const native = path.join(this.o.here, "../native/whisper.node").replace("app.asar", "app.asar.unpacked");
    const job: Job = { native, ffmpeg: ff.ffmpegPath(), model: this.model, gpu: true, book, out: this.out(item, file), parts };
    // la puce graphique peut faire planter le moteur sur certains Mac : second essai sans elle
    try { await this.child(job, signal); } catch (e) {
      if (signal.aborted || (e as { crash?: boolean }).crash !== true) throw e;
      console.error("[voix] nouvel essai sans la puce graphique");
      await this.child({ ...job, gpu: false }, signal);
    }
  }

  private child(job: Job, signal: AbortSignal) {
    return new Promise<void>((ok, no) => {
      if (signal.aborted) return no(new Error("arrêt"));
      const child = utilityProcess.fork(path.join(this.o.here, "voix.cjs"), [], { serviceName: "Analyse audio", stdio: "pipe" });
      this.running!.child = child;
      let log = "", end = false;
      child.stderr?.on("data", (d) => { log = (log + d).slice(-2000); });
      child.stdout?.resume();
      child.on("message", (r: Report) => {
        if ("part" in r) this.tell({ part: r.part, left: r.left ?? this.running?.state.left, ...(r.usable ? { usable: true } : {}) });
        else { end = true; if ("error" in r) no(new Error(r.error)); else ok(); child.kill(); }
      });
      child.on("exit", (code) => { if (!end) { if (!signal.aborted) console.error("[voix] arrêt inattendu", code, log.slice(-600)); no(Object.assign(new Error("L'analyse de la voix s'est arrêtée toute seule. Relance-la, elle reprendra où elle en était."), { crash: true })); } });
      child.postMessage(job);
    });
  }

  /** Une fiche supprimée emporte sa synchronisation. */
  async forget(item: string, files: string[]) {
    if (this.running?.item === item) this.stop();
    for (const f of files) await rm(this.out(item, f), { force: true });
  }
}
