# Code tiers repris dans ce dépôt

- `src/renderer/vendor/cover-flow/` : https://github.com/keeeeeb/cover-flow-ui (licence MIT, fichier LICENSE dans ce dossier).
- `src/main/importers.ts` et une partie de `src/main/catalogs.ts` : adaptés de https://github.com/brockbenton/ownshelf (licence MIT ci-dessous).
- L'app embarque whisper.cpp (licence MIT, © The ggml authors) via `@fugood/node-whisper-*` (licence MIT, © mybigday). Le modèle `ggml-base` (OpenAI Whisper, licence MIT) est téléchargé depuis huggingface.co/ggerganov/whisper.cpp.
- L'app embarque ffmpeg (GPL) via le paquet npm `ffmpeg-static`.

## ownshelf

The MIT License (MIT)

Copyright (c) 2026 Brock Benton

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Folio (livres en 3D)

https://github.com/proclus381/folio — pas de licence publiée. Son code n'est pas dans ce dépôt ; il est récupéré pendant la fabrication (voir `folio/LISEZMOI.md`). Usage personnel : demander l'accord de l'auteur avant toute publication ou distribution de l'app.

## pdf-lib

https://github.com/Hopding/pdf-lib — licence MIT, © 2019 Andrew Dillon.

## psn-api

https://github.com/achievements-app/psn-api — la façon de se connecter à PlayStation et de lire les trophées vient de cette documentation. Aucun code n'en est repris.

## TVmaze et TheTVDB

Horaires des épisodes fournis par l'API TVmaze (https://www.tvmaze.com). Metadata provided by TheTVDB. Please consider adding missing information or subscribing (https://thetvdb.com).
