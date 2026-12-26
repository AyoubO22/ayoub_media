/** Les plateformes proposées dans les réglages. */
export const PLATFORMS = ["Crunchyroll", "ADN", "Netflix", "Prime Video", "Disney+", "Apple TV+", "Canal+"];
/** Le même service sous ses différents noms. */
export function brand(site: string): string {
  const s = site.toLowerCase().replace(/\+/g, " plus").replace(/[^a-z0-9]+/g, " ").trim();
  if (/^(adn|(animation|anime) digital network)/.test(s)) return "adn";
  if (/^amazon( prime)?( video)?$|^prime video/.test(s)) return "prime";
  if (/^(hbo )?max\b/.test(s)) return "max";
  for (const b of ["crunchyroll", "netflix", "disney", "apple tv", "canal", "youtube"]) if (s.startsWith(b)) return b;
  return s;
}
/** La recherche de la plateforme elle-même, quand la page exacte n'est pas connue. */
const SEARCH: Record<string, string> = {
  netflix: "https://www.netflix.com/search?q=", prime: "https://www.primevideo.com/search?phrase=", disney: "https://www.disneyplus.com/browse/search?q=", crunchyroll: "https://www.crunchyroll.com/search?q=",
  adn: "https://animationdigitalnetwork.com/video?search=", "apple tv": "https://tv.apple.com/search?term=", canal: "https://www.canalplus.com/recherche?q=", max: "https://play.hbomax.com/search/result?q=", youtube: "https://www.youtube.com/results?search_query=",
};
export const searchOn = (site: string, title: string): string | undefined => { const s = SEARCH[brand(site)]; return s && s + encodeURIComponent(title); };
export const COUNTRIES: [string, string][] = [["BE", "Belgique"], ["FR", "France"], ["CH", "Suisse"], ["LU", "Luxembourg"], ["CA", "Canada"], ["MA", "Maroc"], ["DZ", "Algérie"], ["TN", "Tunisie"], ["NL", "Pays-Bas"], ["GB", "Royaume-Uni"], ["US", "États-Unis"]];
