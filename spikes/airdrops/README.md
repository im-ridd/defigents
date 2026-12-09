# Spike A0 — airdrop dal canale Telegram

Prototipo usa e getta della [Fase 2](../../docs/piani/fase-2.md), fuori dal workspace e dalle regole di qualità.
Non importare nulla da qui: il codice vero si riscrive pulito.

- `node src/fetch-posts.mjs [mesi]` — legge l'anteprima pubblica del canale (`t.me/s/tavernacacciatori`) all'indietro
  e salva i post in `output/posts.json`.
- `node src/extract.mjs <modello> [quanti]` — classifica ed estrae i campi con Gemini (chiave `GOOGLE_AI_API_KEY`
  nel `.env` della radice) e salva in `output/extract-<modello>.json`.

Nessuna dipendenza: solo `fetch` di Node 24. `output/` non va nel repository.
