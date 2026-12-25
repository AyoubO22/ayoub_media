// Fait correspondre le texte d'un livre et les mots reconnus dans l'audio.
// Les suites de mots uniques des deux côtés servent de repères ; entre deux repères, on cherche la plus longue suite commune.
import type { BookText, Seg, SyncData, Token } from "../shared/sync.ts";

const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae");

export interface Heard { w: string; t: number }
/** Recolle les morceaux de mots de la reconnaissance vocale et les redécoupe comme le texte du livre. */
export function heardWords(tokens: Token[], base: number): Heard[] {
  let text = "";
  const at: number[] = [], time: number[] = [];
  for (const [x, ms] of tokens) { at.push(text.length); time.push(ms); text += x; }
  const out: Heard[] = [];
  let k = 0;
  for (const m of text.matchAll(WORD)) {
    while (k + 1 < at.length && at[k + 1] <= m.index) k++;
    out.push({ w: plain(m[0]), t: base + time[k] / 1000 });
  }
  return out;
}

/** Plus longue suite croissante, sur la seconde valeur. */
function increasing(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [], prev = new Int32Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pairs[tails[m]][1] < pairs[i][1]) lo = m + 1; else hi = m; }
    if (lo) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out: [number, number][] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.push(pairs[i]);
  return out.reverse();
}

/** Pour chaque mot du texte, le numéro du mot entendu, ou -1. */
export function matchWords(a: string[], b: string[]): Int32Array {
  const ids = new Map<string, number>();
  const num = (l: string[]) => Int32Array.from(l, (w) => { let n = ids.get(w); if (n === undefined) ids.set(w, (n = ids.size)); return n; });
  const A = num(a), B = num(b);
  const out = new Int32Array(a.length).fill(-1);

  const unique = (S: Int32Array, from: number, to: number, k: number) => {
    const seen = new Map<string, number>();
    for (let i = from; i + k <= to; i++) { const key = S.subarray(i, i + k).join(); seen.set(key, seen.has(key) ? -1 : i); }
    return seen;
  };
  const small = (a0: number, a1: number, b0: number, b1: number) => {
    const n = a1 - a0, m = b1 - b0, W = m + 1;
    const L = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i * W + j] = A[a0 + i] === B[b0 + j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (A[a0 + i] === B[b0 + j] && L[i * W + j] === L[(i + 1) * W + j + 1] + 1) { out[a0 + i] = b0 + j; i++; j++; }
      else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) i++; else j++;
    }
  };
  const go = (a0: number, a1: number, b0: number, b1: number, edge: "" | "debut" | "fin") => {
    // au bord, le texte continue bien plus loin que l'audio déjà analysé : ne pas aller y chercher des hasards
    const room = 3 * (b1 - b0) + 200;
    if (edge === "fin") a1 = Math.min(a1, a0 + room);
    if (edge === "debut") a0 = Math.max(a0, a1 - room);
    if (a1 <= a0 || b1 <= b0) return;
    if ((a1 - a0) * (b1 - b0) <= 400_000) { small(a0, a1, b0, b1); return; }
    for (const k of [6, 4, 3, 2]) {
      const inB = unique(B, b0, b1, k);
      const pairs: [number, number][] = [];
      for (const [key, i] of unique(A, a0, a1, k)) { const j = inB.get(key); if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]); }
      if (!pairs.length) continue;
      const marks = increasing(pairs.sort((x, y) => x[0] - y[0]));
      let i0 = a0, j0 = b0, first = true;
      for (const [i, j] of marks) {
        if (i < i0 || j < j0) { // repères qui se chevauchent : prolonger seulement
          if (i - i0 === j - j0) while (i0 < i + k && j0 < j + k) out[i0++] = j0++;
          continue;
        }
        go(i0, i, j0, j, first && a0 === 0 ? "debut" : "");
        for (let q = 0; q < k; q++) out[i + q] = j + q;
        i0 = i + k; j0 = j + k; first = false;
      }
      go(i0, a1, j0, b1, a1 === a.length ? "fin" : "");
      return;
    }
  };
  go(0, a.length, 0, b.length, "");
  return out;
}

export interface Part { id: string; duration: number }
export function alignBook(book: BookText, parts: Part[], heard: Heard[], complete: boolean): SyncData {
  const words: string[] = [];
  const list = book.sections.flatMap(({ index, sentences }) => sentences.map((text, i) => {
    const from = words.length;
    for (const m of text.matchAll(WORD)) words.push(plain(m[0]));
    return { index, i, n: 0, from, to: words.length, s: -1, e: -1, good: false };
  }));
  list.forEach((x, n) => { x.n = n; });
  const map = matchWords(words, heard.map((h) => h.w));
  const PACE = 0.33; // secondes par mot, faute de mieux
  for (const x of list) {
    let n = 0, first = -1, last = -1;
    for (let k = x.from; k < x.to; k++) if (map[k] >= 0) { n++; if (first < 0) first = k; last = k; }
    // un mot banal isolé, ou des mots éparpillés dans l'audio, ne prouvent rien
    if (n < Math.min(2, x.to - x.from) || n / (x.to - x.from) < 0.4 || map[last] - map[first] > 2 * (last - first) + 4) continue;
    x.good = true;
    x.s = heard[map[first]].t - (first - x.from) * PACE;
    x.e = heard[map[last]].t + (x.to - last) * PACE;
  }
  // une phrase reconnue toute seule au milieu de rien est un hasard
  const good = list.filter((x, k) => x.good && (list.length < 8 || [-3, -2, -1, 1, 2, 3].some((d) => list[k + d]?.good)));
  const kept = new Set(good);
  for (const x of list) if (!kept.has(x)) { x.good = false; x.s = x.e = -1; }
  for (let g = 0; g < good.length; g++) {
    const x = good[g], next = good[g + 1];
    if (g && x.s < good[g - 1].s) x.s = good[g - 1].s;
    if (!next) continue;
    // titres, chiffres et mots mal entendus : les phrases manquées entre deux reconnues se partagent le temps
    const lost = list.slice(x.n + 1, next.n);
    if (!lost.length || lost.length > 8) continue;
    const start = Math.min(x.e, next.s), total = lost.reduce((s, y) => s + y.to - y.from, 0), span = next.s - start;
    if (!total || span / total < 0.08 || span / total > 2.5) continue;
    let t = start;
    for (const y of lost) { y.s = t; t += (span * (y.to - y.from)) / total; y.e = t; y.good = true; }
  }
  const starts: number[] = [];
  let sum = 0;
  for (const p of parts) { starts.push(sum); sum += p.duration; }
  const sections: SyncData["sections"] = {};
  const timed = list.filter((x) => x.good);
  timed.forEach((x, k) => {
    const s = Math.max(0, x.s);
    let p = starts.length - 1;
    while (p > 0 && starts[p] > s + 0.05) p--;
    const next = timed[k + 1];
    // pas de trou entre deux phrases qui se suivent, sauf vrai silence
    let e = next && next.s - x.e < 3 ? next.s : x.e;
    e = Math.min(Math.max(e, s + 0.2), starts[p] + parts[p].duration);
    const seg: Seg = { i: x.i, a: parts[p].id, s: +Math.max(0, s - starts[p]).toFixed(2), e: +(e - starts[p]).toFixed(2) };
    (sections[x.index] ??= []).push(seg);
  });
  return { audio: parts.map((p) => p.id), sections, counts: Object.fromEntries(book.sections.map((s) => [s.index, s.sentences.length])), complete };
}
