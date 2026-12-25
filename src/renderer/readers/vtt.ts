export interface Cue { start: number; end: number; text: string }
const at = (s: string) => s.replace(",", ".").split(":").reduce((t, x) => t * 60 + Number(x), 0);
export function parseVtt(src: string): Cue[] {
  const out: Cue[] = [];
  for (const block of src.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    const m = lines[i]?.match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const text = lines.slice(i + 1).join("\n").replace(/<[^>]+>|\{\\[^}]*\}/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&lrm;|&rlm;/g, "").replace(/&amp;/g, "&").trim();
    if (text) out.push({ start: at(m[1]), end: at(m[2]), text });
  }
  return out;
}
