Le lecteur de livres en 3D vient de Folio (https://github.com/proclus381/folio), avec les changements du dépôt `-folio-app`.

Folio n'a pas de licence : son code n'est donc pas gardé ici. `scripts/folio.mjs` le récupère à une version fixe pendant la fabrication, applique `folio.patch`, puis ajoute les fichiers de ce dossier.
`folio.patch`, `formats.js` et `native.js` viennent tels quels de `-folio-app` ; `start.js` et `ajouts.css` relient Folio à cette app.

Usage personnel. Avant de publier ou de distribuer l'app, demander l'accord de l'auteur de Folio.
