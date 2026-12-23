# Spike: raccolta del funding fra piattaforme (Agents 5)

Prototipo usa e getta, solo dati pubblici e nessuna chiave. Risultati in
[docs/research/09-funding-fra-piattaforme.md](../../docs/research/09-funding-fra-piattaforme.md).

1. `node src/fetch.ts <piattaforma>`: 90 giorni di funding (Hyperliquid impiega circa 6 minuti per il suo limite).
2. `node src/prices.ts <piattaforme...>`: prezzi giornalieri (Pacifica circa 2 minuti e mezzo).
3. `node src/books.ts`: costo di attraversare i book adesso, per 1.000 dollari.
4. `node src/simulate.ts`: la simulazione. `FEES=maker` per gli ordini limite sempre eseguiti, `SKIP=COIN,COIN` per
   togliere delle coin.
