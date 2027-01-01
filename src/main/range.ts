/** Le morceau de fichier demandé par un en-tête « Range » ; `null` s'il est hors du fichier. */
export function byteRange(header: string | null | undefined, size: number): { start: number; end: number; part: boolean } | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0, end = size - 1;
  if (!m || (!m[1] && !m[2])) return { start, end, part: false };
  if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(end, +m[2]); } else start = Math.max(0, size - +m[2]);
  return start > end ? null : { start, end, part: true };
}
