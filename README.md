# Millemedia

Films, séries, anime, mangas, livres et jeux vidéo dans une seule app Mac, avec tes notes, tes avis et des lecteurs intégrés.

- **Bibliothèque** : recherche dans les catalogues, pochettes, note sur 5 par demi-étoiles, avis, dates, statut, favoris, étiquettes, bande-annonce et plateformes officielles où regarder en ligne, journal en calendrier à spirale, statistiques en bulles et en graphiques, dix palettes de couleurs. Vue Cover Flow ou grille.
- **Disque dur** : l'app analyse un disque ou un dossier, regroupe les épisodes et les tomes, et rattache les fichiers aux fiches. Rien n'est déplacé ni copié.
- **Vidéo** : mkv, mp4, avi, HEVC, AC3, DTS… choix de la langue, sous-titres internes ou `.srt`/`.ass`, reprise, épisode suivant.
- **Anime** : lancement des épisodes avec `ani-cli`.
- **Sous-titres en ligne** : pour tes films, séries et anime sans sous-titres dans ta langue, recherche sur OpenSubtitles avec ta clé, par empreinte du fichier puis par titre vérifié.
- **Sur la télé** : un bouton du lecteur envoie la vidéo à une télé compatible AirPlay ; la lecture, la position et les sous-titres se commandent depuis le Mac.
- **Épisodes** : prochain épisode à voir, avancement par saison, nouveaux épisodes et prochaines sorties sur l'accueil, suites d'anime (TVmaze et AniList), titres français avec une clé TheTVDB. L'app vérifie quand elle est ouverte.
- **Audiolivres** : chapitres, vitesse, minuterie, reprise ; l'écoute continue pendant que tu navigues ou que tu lis.
- **Lire en écoutant** : la phrase lue est surlignée dans l'EPUB et la page suit la voix ; un clic sur une phrase y emmène l'audio. Les EPUB déjà synchronisés marchent tout de suite. Pour les autres, le Mac écoute l'audiolivre une fois (Whisper, sans rien envoyer en ligne ; modèle de 148 Mo téléchargé à la première analyse).
- **Suivi de lecture** : part lue, temps passé, temps restant estimé, jours d'affilée.
- **Livres** : PDF et EPUB en lecture continue, avec teinte, taille, police, interligne et largeur de colonne, repères de chapitres, recherche, aperçu en tirant le curseur, et lire en écoutant.
- **Recherche Z-Library** : cherche des EPUB et ouvre le livre choisi dans le lecteur intégré. Nécessite `brew install heartleo/tap/zlib-cli` puis `zlib login` dans Terminal.
- **Mangas** : PDF, CBZ, CBR ou dossier d'images, comme un livre ouvert sur deux pages, page par page ou en défilement, de droite à gauche si besoin, avec aperçu en tirant le curseur et vue de toutes les pages.
- **Mac** : fichiers à lâcher depuis le Finder, menu du clic droit, séries avec un nouvel épisode sur l'icône du Dock.
- **PlayStation** : connexion sur la page de Sony, puis tous les jeux joués avec le temps de jeu, les trophées et les platines, remis à jour toutes les 6 heures. Les jetons de connexion restent sur le Mac (`playstation.json`, lisible par ton seul compte).
- **Imports** : Goodreads, Letterboxd, MyAnimeList, Steam, CSV.

Limites : les livres et vidéos protégés par DRM (Kindle, Apple Books, Netflix…) ne s'ouvrent pas. Les sous-titres en images (PGS, VobSub) demandent une autre app, comme IINA ou VLC, qu'on peut ouvrir depuis la fiche.

## Installer

Sur GitHub, onglet **Actions**, ouvre la dernière exécution « App Mac » réussie et télécharge `Millemedia-puce-Apple` (Mac M1 et suivants) ou `Millemedia-Intel`. Ouvre le `.dmg` et glisse l'app dans Applications.

L'app n'est pas signée par un compte développeur Apple payant : au premier lancement, macOS la bloque. Va dans Réglages Système → Confidentialité et sécurité, puis « Ouvrir quand même ».

Ensuite, l'app se met à jour toute seule : dans Réglages → Mises à jour, colle une clé GitHub limitée à ce dépôt, avec le seul droit « Contents : Read-only ». Chaque envoi sur `main` dont tous les essais réussissent publie une release ; l'app prend la dernière, vérifie son empreinte et l'installe quand tu la quittes.

Ou depuis le code, avec Node 22.18 ou plus récent :

```sh
npm install
npm start        # lancer
npm run dist     # fabriquer le .dmg dans release/
```

## Tes données

Une fiche par fichier markdown, dans `~/Millemedia` (modifiable dans les Réglages) :

```
items/film/dune.md      en-tête (titre, note, dates, fichiers…) puis ton avis
covers/dune-xxxx.jpg
sync/…json              calage texte et voix des livres analysés
```

Les annotations faites dans le livre en 3D restent dans les données de l'app, dans le même dossier que les réglages.

Les clés d'API et la liste des disques sont à part, dans `~/Library/Application Support/Millemedia/settings.json`.

Si tu avais « Ayoub Media », l'ancien nom de l'app, installe Millemedia à la main une première fois : l'ancienne app ne la trouve pas toute seule. Ses réglages sont repris au premier lancement et tes fiches restent dans `~/Ayoub Media`.

## Développer

`npm run typecheck`, `npm test`, et `npm run e2e` (essai complet dans l'app, demande Playwright). Code repris d'autres projets : voir [THIRD_PARTY.md](THIRD_PARTY.md).
