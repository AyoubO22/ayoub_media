// Quelles pages se font face. « first » est la page qu'on lit en premier, quel que soit le sens de lecture.
export interface Face { i: number; /** moitié d'une planche double : 0 à gauche, 1 à droite */ half?: 0 | 1 }
export interface Spread { first: Face | null; second: Face | null }

export function spreadsOf(count: number, o: { double: boolean; rtl: boolean; cover: boolean; wide(i: number): boolean }): Spread[] {
  const out: Spread[] = [];
  if (!o.double) {
    for (let i = 0; i < count; i++) out.push({ first: null, second: { i } });
    return out;
  }
  let i = 0;
  // la couverture reste seule, comme sur un vrai livre fermé
  if (o.cover && count > 0 && !o.wide(0)) { out.push({ first: null, second: { i: 0 } }); i = 1; }
  while (i < count) {
    if (o.wide(i)) { out.push(o.rtl ? { first: { i, half: 1 }, second: { i, half: 0 } } : { first: { i, half: 0 }, second: { i, half: 1 } }); i++; }
    else if (i + 1 < count && !o.wide(i + 1)) { out.push({ first: { i }, second: { i: i + 1 } }); i += 2; }
    else { out.push({ first: { i }, second: null }); i++; }
  }
  return out;
}
export const pagesOf = (s?: Spread): number[] => [...new Set([s?.first?.i, s?.second?.i].filter((x): x is number => x !== undefined))];
export const nameOf = (s?: Spread) => { const p = pagesOf(s); return p.length > 1 ? `${p[0] + 1}-${p[1] + 1}` : p.length ? String(p[0] + 1) : ""; };

/** Angle (0 à 180) de chacune des bandes d'une feuille : le bord qu'on tient part devant, la reliure suit. */
export function curl(t: number, strips: number, lag = 0.45): number[] {
  return Array.from({ length: strips }, (_, k) => {
    const x = Math.max(0, Math.min(1, t * (1 + lag) - lag * (1 - k / (strips - 1))));
    return 180 * x * x * (3 - 2 * x);
  });
}
