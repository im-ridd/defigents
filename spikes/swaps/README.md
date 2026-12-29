# Confronto degli swap (ricerca 24)
Prototipo usa e getta: chiede a tutti i servizi, nello stesso momento, il prezzo degli stessi scambi. Solo preventivi, nessun ordine e nessun
fondo. Risultati in [docs/research/24](../../docs/research/24-swap-e-aggregatori-onchain.md).

`compare.mjs` usa gli adapter del progetto, quindi va copiato in `apps/worker/` e lanciato da lì (poi si toglie):

    OUT=out.jsonl SIZES=120,1000,5000,25000 ROUNDS=3 PAUSE=240 node --env-file=../../.env bench.mjs

`LIFI=1` aggiunge LI.FI, che senza chiave ha un tetto basso di richieste. `python -I summary.py out.jsonl` fa i conti. I dati restano in
`output/`, fuori da git.
