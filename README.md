# Millemedia

Films, séries, anime, mangas, livres et jeux vidéo dans une seule app Mac, avec tes notes, tes avis et des lecteurs intégrés.

- **Bibliothèque** : recherche dans les catalogues, pochettes, note sur 5 par demi-étoiles, avis, dates, statut, favoris, étiquettes, bande-annonce et plateformes officielles où regarder en ligne, journal en calendrier à spirale, statistiques en bulles et en graphiques, dix palettes de couleurs. Vue Cover Flow ou grille.
- **Disque dur** : l'app analyse un disque ou un dossier, regroupe les épisodes et les tomes, et rattache les fichiers aux fiches. Rien n'est déplacé ni copié.
- **Vidéo** : mkv, mp4, avi, HEVC, AC3, DTS… choix de la langue, sous-titres internes ou `.srt`/`.ass`, reprise, épisode suivant.
- **Anime** : lancement des épisodes avec `ani-cli`.
- **Sous-titres en ligne** : pour tes films, séries et anime sans sous-titres dans ta langue, recherche sur OpenSubtitles avec ta clé, par empreinte du fichier puis par titre vérifié.
- **Sur la télé** : un bouton du lecteur envoie la vidéo à une télé compatible AirPlay ; la lecture, la position et les sous-titres se commandent depuis le Mac.
- **App pour télé Samsung** (2018 et plus récentes) : les films, séries et anime du Mac, avec le même visuel, à la télécommande. La télé lit les fichiers directement sur le Mac, qui convertit seulement ce qu'elle ne sait pas lire. Les titres sans fichier se regardent en streaming, comme sur le Mac : ani-cli pour les anime, Torrentio pour les films et séries. Elle doit être acceptée une fois sur le Mac, avec un code.
- **Épisodes** : prochain épisode à voir, avancement par saison, nouveaux épisodes et prochaines sorties sur l'accueil, suites d'anime (TVmaze et AniList), titres français avec une clé TheTVDB. L'app vérifie quand elle est ouverte.
- **Audiolivres** : chapitres, vitesse, minuterie, reprise ; l'écoute continue pendant que tu navigues ou que tu lis.
- **Lire en écoutant** : la phrase lue est surlignée dans l'EPUB et la page suit la voix ; un clic sur une phrase y emmène l'audio. Les EPUB déjà synchronisés marchent tout de suite. Pour les autres, le Mac écoute l'audiolivre une fois (Whisper, sans rien envoyer en ligne ; modèle de 148 Mo téléchargé à la première analyse).
- **Suivi de lecture** : part lue, temps passé, temps restant estimé, jours d'affilée.
- **Livres** : PDF et EPUB en lecture continue, avec teinte, taille, police, interligne et largeur de colonne, repères de chapitres, recherche, aperçu en tirant le curseur, et lire en écoutant.
- **Recherche Z-Library** : cherche des EPUB et ouvre le livre choisi dans le lecteur intégré. Nécessite `brew install heartleo/tap/zlib-cli` puis `zlib login` dans Terminal.
- **Mangas** : PDF, CBZ, CBR ou dossier d'images, comme un livre ouvert sur deux pages, page par page ou en défilement, de droite à gauche si besoin, avec aperçu en tirant le curseur et vue de toutes les pages.
- **Mac** : fichiers à lâcher depuis le Finder, menu du clic droit, séries avec un nouvel épisode sur l'icône du Dock.
- **PlayStation** : connexion sur la page de Sony, puis tous les jeux joués avec le temps de jeu, les trophées et les platines, remis à jour toutes les 6 heures. Les jetons de connexion restent sur le Mac, chiffrés.
- **Imports** : Goodreads, Letterboxd, MyAnimeList, Steam, CSV.

Limites : les livres et vidéos protégés par DRM (Kindle, Apple Books, Netflix…) ne s'ouvrent pas. Les sous-titres en images (PGS, VobSub) demandent une autre app, comme IINA ou VLC, qu'on peut ouvrir depuis la fiche.

## Installer

Depuis la page **Releases**, télécharge `Millemedia-puce-Apple.dmg` (Mac M1 et suivants) ou `Millemedia-Intel.dmg`. Ouvre-le et glisse l'app dans Applications.

L'app n'est pas signée par un compte développeur Apple payant : au premier lancement, macOS la bloque. Va dans Réglages Système → Confidentialité et sécurité, puis « Ouvrir quand même ».

Ensuite, l'app se met à jour toute seule. Chaque envoi sur `main` dont tous les essais réussissent publie une release ; l'app prend la dernière, vérifie son empreinte et l'installe quand tu la quittes.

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

Les réglages sont à part, dans `~/Library/Application Support/Millemedia/settings.json`. Tes clés et ta connexion PlayStation y sont chiffrées ; la clé de chiffrement est dans le Trousseau du Mac. L'app n'envoie aucune statistique : elle ne contacte que les services que tu utilises.

Si tu avais « Ayoub Media », l'ancien nom de l'app, installe Millemedia à la main une première fois : l'ancienne app ne la trouve pas toute seule. Ses réglages sont repris au premier lancement et tes fiches restent dans `~/Ayoub Media`.

## Développer

`npm run typecheck`, `npm test`, et `npm run e2e` (essai complet dans l'app, demande Playwright).

## Licence

[MIT](LICENSE). Code repris d'autres projets : [THIRD_PARTY.md](THIRD_PARTY.md). La lecture des torrents doit une correction à [yaibnmo](https://github.com/yaibnmo).

## App pour télé Samsung

`npm run tv` fabrique `dist-tv/Millemedia.wgt`. Samsung demande de le signer avec un certificat lié à la télé, créé avec un compte Samsung gratuit.

1. Sur la télé : ouvre **Apps**, tape `12345`, active **Developer mode**, entre l'adresse du Mac, puis redémarre la télé.
2. Sur le Mac : crée un certificat **Samsung** (pas « Tizen ») dans Tizen Studio, avec la télé connectée.
3. Signe et installe : `tizen package -t wgt -s <profil> -- dist-tv/app`, `sdb connect <adresse de la télé>`, `tizen install -n Millemedia.wgt -- dist-tv/app`.
4. Dans Millemedia sur le Mac : Réglages → Comptes → Télé Samsung → **Activer**. Ouvre l'app sur la télé et accepte le code.

Le Mac doit rester allumé, avec Millemedia ouverte, sur le même réseau.
