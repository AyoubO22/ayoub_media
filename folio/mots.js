// Les mots de l'interface de Folio, en français. Seuls les textes exactement connus changent, jamais ceux du livre.
export const MOTS = {
  'Back to the shelf': 'Fermer le livre', 'All books': 'Tous les livres', Search: 'Chercher', Bookmark: 'Marque-page', 'About this book': 'À propos de ce livre', 'Light and room': 'Lumière et pièce', Settings: 'Réglages',
  'Previous page': 'Page précédente', 'Next page': 'Page suivante', 'Go to a page': 'Aller à une page', Page: 'Page', 'Printed on this page': 'Numéro imprimé sur cette page', Tools: 'Outils', 'Pages and tools': 'Pages et outils',
  Undo: 'Annuler', Redo: 'Rétablir', 'Reading glass': 'Loupe', Close: 'Fermer', Copy: 'Copier', Copied: 'Copié', 'Could not copy': 'Copie impossible', 'Find in this book': 'Chercher dans ce livre', 'These words': 'Ces mots',
  'What was found': 'Résultats', 'The one before': 'Précédent', 'The next one': 'Suivant', 'End the search': 'Terminer la recherche', 'The ones before': 'Résultats précédents',
  Pen: 'Stylo', Pencil: 'Crayon', Eraser: 'Gomme', 'Yellow highlighter': 'Surligneur jaune', 'Pink highlighter': 'Surligneur rose', Highlighter: 'Surligneur', Yellow: 'Jaune', Pink: 'Rose', Green: 'Vert', Blue: 'Bleu', Orange: 'Orange', Violet: 'Violet', Red: 'Rouge', Black: 'Noir', 'Blue-black': 'Bleu-noir', Graphite: 'Graphite',
  Colour: 'Couleur', Lead: 'Mine', Thickness: 'Épaisseur', Strength: 'Intensité', 'How much it follows your pressure': 'Sensibilité à la pression', Steadiness: 'Stabilité', Tip: 'Pointe', 'Round tip': 'Pointe ronde', 'Chisel tip': 'Pointe biseautée', 'Keep to the lines of text': 'Suivre les lignes du texte', 'As it came': "Comme à l'origine",
  '2H, hard and pale': '2H, dure et pâle', '4B, soft and dark': '4B, tendre et foncée',
  'The end': 'Fin du livre', 'Front cover': 'Couverture', 'Contents and marks': 'Sommaire et annotations', 'The book itself': 'Le livre', 'No bookmarks or marks yet': "Pas encore de marque-page ni d'annotation", 'Copy the highlighted words': 'Copier les passages surlignés', "The bookmark's name": 'Nom du marque-page',
  Contents: 'Sommaire', Bookmarks: 'Marque-pages', Marks: 'Annotations', Pages: 'Pages', Title: 'Titre', Author: 'Auteur', Binding: 'Reliure', 'Bound in': 'Reliure', Paper: 'Papier', Cloth: 'Toile', Leather: 'Cuir', Cover: 'Couverture',
  'Reads right to left, as manga does': 'Se lit de droite à gauche, comme un manga', 'Right to left': 'De droite à gauche', 'Export the PDF with its marks': 'Exporter le PDF avec les annotations',
  'Books wear as you read them': "Les livres s'usent à la lecture", 'The other side’s print shows through more strongly': "Le verso se voit davantage à travers la page", 'Binding for new books': 'Reliure des nouveaux livres',
  Plaster: 'Plâtre', 'The colour of the book': 'La couleur du livre', 'Dark pages': 'Pages sombres', Wall: 'Mur', Board: 'Étagère', Lights: 'Lumières', Daylight: 'Lumière du jour', Warmth: 'Chaleur', Brightness: 'Luminosité', 'Time of day': 'Heure du jour', 'Follow the clock': "Suivre l'heure", Minutes: 'Minutes', 'Five more minutes': 'Cinq minutes de plus', 'On the left': 'À gauche', 'On the right': 'À droite', Side: 'Côté',
  Candle: 'Bougie', 'Oil lamp': 'Lampe à huile', "Banker's lamp": 'Lampe de banquier', Fireside: 'Coin du feu', 'Sunny window': 'Fenêtre au soleil', 'Rainy window': 'Fenêtre sous la pluie', dim: 'faible', bright: 'forte', calm: 'calme', lively: 'vive',
  'Book wove': 'Papier de livre', Bright: 'Blanc', Antique: 'Ancien', Laid: 'Vergé', Bible: 'Papier bible', Newsprint: 'Papier journal', Coated: 'Couché',
  Open: 'Ouvrir', Read: 'Lire', Save: 'Enregistrer', 'On no shelf': 'Sur aucune étagère', 'Its own colour': 'Sa propre couleur',
};
const SUITES = [
  [/^Back to page (.+), where you were reading$/, 'Revenir à la page $1, où tu lisais'], [/^Go to page (.+)$/, 'Aller à la page $1'], [/^Bookmark, page (.+)$/, 'Marque-page, page $1'], [/^Your marks on page (.+)$/, 'Tes annotations page $1'],
  [/^(\d+) minutes$/, '$1 minutes'], [/^(.+) as it came$/, "$1, comme à l'origine"],
];
function mot(s) {
  const t = s.trim();
  if (!t) return null;
  if (Object.hasOwn(MOTS, t)) return s.replace(t, MOTS[t]);
  for (const [re, fr] of SUITES) if (re.test(t)) return t.replace(re, fr);
  return null;
}
const ATTRS = ['aria-label', 'title', 'placeholder'];
function un(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    const fr = v && mot(v);
    if (fr && fr !== v) el.setAttribute(a, fr);
  }
}
const LIVRE = '.finds, .toc, #panel-name, #bar-name';
function texte(n) {
  if (n.parentElement?.closest(LIVRE)) return;
  const fr = mot(n.data);
  if (fr && fr !== n.data) n.data = fr;
}
function tout(root) {
  if (root.nodeType === 3) return texte(root);
  if (root.nodeType !== 1) return;
  un(root);
  for (const el of root.querySelectorAll('[aria-label], [title], [placeholder]')) un(el);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) texte(w.currentNode);
}
export function traduire() {
  document.documentElement.lang = 'fr';
  tout(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') un(m.target);
      else if (m.type === 'characterData') texte(m.target);
      else m.addedNodes.forEach(tout);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
