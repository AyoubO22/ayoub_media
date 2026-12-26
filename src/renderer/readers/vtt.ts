export interface Cue { start: number; end: number; text: string }
const at = (s: string) => s.replace(",", ".").split(":").reduce((t, x) => t * 60 + Number(x), 0);
export function parseVtt(src: string): Cue[] {
  const out: Cue[] = [];
  const normalized = src.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  // ani-cli peut fournir un fichier ASS/SSA au lieu du WebVTT/SRT habituel.
  for (const line of normalized.split("\n")) {
    if (!/^Dialogue:/i.test(line)) continue;
    const fields = line.slice(line.indexOf(":") + 1).split(",");
    if (fields.length < 10) continue;
    const start = fields[1].trim(), end = fields[2].trim();
    const text = fields.slice(9).join(",").replace(/\{\\[^}]*\}/g, "").replace(/\\N|\\n/g, "\n").replace(/\\h/g, " ").trim();
    if (text) out.push({ start: at(start), end: at(end), text });
  }
  if (out.length) return out;
  for (const block of normalized.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    const m = lines[i]?.match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const text = lines.slice(i + 1).join("\n").replace(/<[^>]+>|\{\\[^}]*\}/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&lrm;|&rlm;/g, "").replace(/&amp;/g, "&").trim();
    if (text) out.push({ start: at(m[1]), end: at(m[2]), text });
  }
  return out;
}
