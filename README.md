# Millemedia

Films, séries, anime, mangas, livres et jeux vidéo dans une seule app Mac, avec tes notes, tes avis et des lecteurs intégrés.

[![App Mac](https://github.com/AyoubO22/ayoub_media/actions/workflows/mac.yml/badge.svg)](https://github.com/AyoubO22/ayoub_media/actions/workflows/mac.yml)

## Installer

1. Depuis la page [Releases](https://github.com/AyoubO22/ayoub_media/releases/latest), télécharge `Millemedia-puce-Apple.dmg` (Mac M1 et suivants) ou `Millemedia-Intel.dmg`.
2. Ouvre-le et glisse l'app dans Applications.
3. Au premier lancement, macOS la bloque, car elle n'est pas signée par un compte développeur Apple payant. Va dans Réglages Système → Confidentialité et sécurité, puis « Ouvrir quand même ».

Ensuite, l'app se met à jour toute seule : elle prend la dernière release, vérifie son empreinte et l'installe quand tu la quittes.

## Ce qu'elle fait

**Ta bibliothèque**
- Recherche dans les catalogues, note sur 5 par demi-étoiles, avis, dates, statut, favoris et étiquettes.
- Journal en calendrier, statistiques, vue Cover Flow ou grille, dix palettes de couleurs.
- Prochain épisode à voir, avancement par saison et prochaines sorties.
- Analyse d'un disque ou d'un dossier : les épisodes et les tomes sont regroupés et rattachés aux fiches. Rien n'est déplacé ni copié.
- Import depuis Goodreads, Letterboxd, MyAnimeList, Steam ou un CSV.
- Jeux PlayStation avec temps de jeu, trophées et platines, mis à jour toutes les 6 heures.

**Regarder**
- mkv, mp4, avi, HEVC, AC3, DTS… avec choix de la langue, reprise et épisode suivant.
- Sous-titres internes, `.srt` ou `.ass`, et recherche sur OpenSubtitles avec ta clé.
- Streaming avec `ani-cli` pour les anime et Torrentio pour les films et séries.
- Sur une télé AirPlay, commandée depuis le Mac, ou avec l'[app pour télé Samsung](#app-pour-télé-samsung).

**Lire et écouter**
- PDF et EPUB en lecture continue, avec teinte, taille, police, interligne et recherche.
- Mangas en PDF, CBZ, CBR ou dossier d'images, sur deux pages ou en défilement, de droite à gauche si besoin.
- Audiolivres avec chapitres, vitesse et minuterie.
- **Lire en écoutant** : la phrase lue est surlignée dans l'EPUB et la page suit la voix. Le Mac analyse l'audiolivre une fois avec Whisper, sans rien envoyer en ligne (modèle de 148 Mo à télécharger).
- Suivi de lecture : part lue, temps passé, temps restant.
- Recherche Z-Library, après `brew install heartleo/tap/zlib-cli` puis `zlib login`.

**Ce qu'elle ne fait pas** : ouvrir les livres et vidéos protégés par DRM (Kindle, Apple Books, Netflix…), ni afficher les sous-titres en images (PGS, VobSub). Pour ces derniers, la fiche peut ouvrir la vidéo dans IINA ou VLC.

## Tes données

Une fiche par fichier markdown, dans `~/Millemedia` (modifiable dans les Réglages) :

```text
items/film/dune.md      en-tête (titre, note, dates, fichiers…) puis ton avis
covers/dune-xxxx.jpg
sync/…json              calage du texte et de la voix des livres analysés
```

Les réglages sont dans `~/Library/Application Support/Millemedia/settings.json`. Tes clés et ta connexion PlayStation y sont chiffrées, avec une clé gardée dans le Trousseau du Mac. L'app n'envoie aucune statistique et ne contacte que les services que tu utilises.

Si tu avais « Ayoub Media », l'ancien nom de l'app, installe Millemedia à la main une première fois. Tes réglages sont repris et tes fiches restent dans `~/Ayoub Media`.

## Développer

Il faut Node 22.18 ou plus récent.

```bash
npm install
npm start            # lancer l'app
npm run typecheck
npm test
npm run e2e          # essai complet dans l'app, demande Playwright
npm run dist         # fabriquer le .dmg dans release/
```

L'app est en Electron, React et TypeScript :

```text
src/main/       fichiers, catalogues, lecture vidéo, mises à jour
src/renderer/   l'interface
src/shared/     le code commun
src/tele/       la lecture sur télé
src/samsung/    l'app pour télé Samsung
```

Chaque envoi sur `main` dont tous les essais réussissent publie une release, que les apps installées prennent toutes seules.

## App pour télé Samsung

Pour les télés de 2018 et plus récentes. Elle montre les films, séries et anime du Mac, à la télécommande. La télé lit les fichiers directement sur le Mac, qui convertit seulement ce qu'elle ne sait pas lire.

`npm run tv` fabrique `dist-tv/Millemedia.wgt`. Samsung demande de le signer avec un certificat lié à la télé, créé avec un compte Samsung gratuit.

1. Sur la télé : ouvre **Apps**, tape `12345`, active **Developer mode**, entre l'adresse du Mac, puis redémarre la télé.
2. Sur le Mac : crée un certificat **Samsung** (pas « Tizen ») dans Tizen Studio, avec la télé connectée.
3. Signe et installe :
   ```bash
   tizen package -t wgt -s <profil> -- dist-tv/app
   sdb connect <adresse de la télé>
   tizen install -n Millemedia.wgt -- dist-tv/app
   ```
4. Dans Millemedia sur le Mac : Réglages → Comptes → Télé Samsung → **Activer**. Ouvre l'app sur la télé et accepte le code.

Le Mac doit rester allumé, avec Millemedia ouverte, sur le même réseau.

## Licence

[MIT](LICENSE). Code repris d'autres projets : [THIRD_PARTY.md](THIRD_PARTY.md). La lecture des torrents doit une correction à [yaibnmo](https://github.com/yaibnmo).
