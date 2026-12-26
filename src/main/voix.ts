// Processus à part : écoute l'audio (Whisper), puis cale le texte du livre dessus. S'il plante, l'app continue.
import { spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { CHUNK, STRANGER, chunkName, langOf, stranger, type BookText, type Token } from "../shared/sync.ts";
import { alignBook, heardWords, type Heard, type Part } from "./align.ts";

export interface Job {
  native: string; ffmpeg: string; model: string; gpu: boolean; book: BookText; out: string;
  parts: (Part & { path: string; dir: string })[];
}
export type Report = { part: number; left?: number; usable?: boolean } | { done: true } | { error: string };

interface Segment { tokens?: { text: string; t0: number; tDtw: number }[] }
interface Whisper {
  transcribeData(pcm: Uint8Array, o: object): { promise: Promise<{ segments: Segment[] }> };
  releaseSync(): void;
}

const port = process.parentPort;
const say = (r: Report) => port.postMessage(r);
const save = async (file: string, data: unknown) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(`${file}.tmp`, JSON.stringify(data)); await rename(`${file}.tmp`, file); };

const decode = (ffmpeg: string, file: string, from: number) => new Promise<Buffer>((ok, no) => {
  const p = spawn(ffmpeg, ["-v", "error", "-nostdin", "-ss", String(from), "-i", file, "-t", String(CHUNK), "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"] });
  const parts: Buffer[] = [];
  let err = "";
  p.stdout.on("data", (d) => parts.push(d));
  p.stderr.on("data", (d) => { err = (err + d).slice(-500); });
  p.on("error", no);
  p.on("close", (code) => (code === 0 || parts.length ? ok(Buffer.concat(parts)) : no(new Error(`Audio illisible : ${err.trim() || path.basename(file)}`))));
});

async function work(job: Job) {
  const total = job.parts.reduce((s, p) => s + p.duration, 0);
  const lang = langOf(job.book);
  const heard: Heard[] = [];
  let whisper: Whisper | null = null, base = 0, fresh = 0, began = 0, aligned = 0;
  const align = async (complete: boolean, seconds: number) => {
    const d = alignBook(job.book, job.parts.map(({ id, duration }) => ({ id, duration })), heard, complete);
    // une longue préface n'est pas une erreur : attendre un peu avant de renoncer
    if (stranger(d, seconds) && (complete || seconds > 1500)) { await rm(job.out, { force: true }); throw new Error(STRANGER); }
    await save(job.out, d); aligned = Date.now();
  };
  for (const p of job.parts) {
    for (let n = 0; n * CHUNK < p.duration; n++) {
      const from = n * CHUNK, len = Math.min(CHUNK, p.duration - from), kept = path.join(p.dir, chunkName(n, lang, job.book.lang));
      let tokens: Token[] | null = null;
      try { tokens = JSON.parse(await readFile(kept, "utf8")); } catch { /* pas encore analysé */ }
      if (!tokens) {
        if (!whisper) {
          const { WhisperContext } = createRequire(__filename)(job.native) as { WhisperContext: new (o: object) => Whisper };
          whisper = new WhisperContext({ filePath: job.model, useGpu: job.gpu, useFlashAttn: false, dtwAheadsPreset: "base" });
          began = Date.now();
        }
        const pcm = await decode(job.ffmpeg, p.path, from);
        const tell = (q: number) => {
          const did = fresh + len * q, spent = (Date.now() - began) / 1000;
          say({ part: (base + from + len * q) / total, left: spent > 5 && did > 0 ? ((total - base - from - len * q) * spent) / did / 60 : undefined });
        };
        // moins d'une demi-seconde : rien à entendre
        const r = pcm.length < 16_000 ? { segments: [] } : await whisper.transcribeData(pcm, { language: lang, maxContext: 0, tokenTimestamps: true, includeTokens: true, suppressNst: true, onProgress: (x: number) => tell(x / 100) }).promise;
        tokens = r.segments.flatMap((s) => (s.tokens ?? []).map((t): Token => [t.text, t.tDtw >= 0 ? t.tDtw : t.t0]));
        await save(kept, tokens);
        fresh += len;
        tell(1);
      }
      heard.push(...heardWords(tokens, base + from));
      // le début du livre devient utilisable tout de suite, sans tout recalculer à chaque bloc
      if (fresh && (!aligned || Date.now() - aligned > 60_000)) { await align(false, base + from + len); say({ part: (base + from + len) / total, usable: true }); }
    }
    base += p.duration;
  }
  whisper?.releaseSync();
  await align(true, total);
  say({ done: true });
}
port.once("message", (e) => { work(e.data as Job).catch((err) => say({ error: (err as Error).message })); });
