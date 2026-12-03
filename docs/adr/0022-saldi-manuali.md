# 0022 — Saldi inseriti a mano

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 1b, blocco 1b-1](../piani/fase-1b.md) · [ADR 0017](0017-storico-transazioni.md) ·
  [ADR 0004](0004-multi-tenancy-rls.md)

## Contesto
Alcune coin non si possono leggere da nessuna rete: gli indirizzi di Monero sono privati per costruzione (servirebbe
la view key e un servizio che scandisca la chain). L'utente (2026-12-03) vuole inserirne a mano la quantità e
seguirne il valore, con la data di acquisto, così il grafico del portafoglio nel tempo resta giusto.

## Decisione
- **Un wallet "Manual entries" per workspace**, nel namespace `manual` (indirizzo fisso `entries`), creato con la
  prima voce. Compare dove compaiono i wallet: totale, wallet, coin, selettore in alto.
- **Ogni voce è una transazione datata** di quel wallet (`manual-<id>`, tipo `receive`, alle 12 UTC del giorno
  indicato, o adesso se è oggi) con il suo movimento. Dopo ogni modifica l'API scrive uno snapshot con i totali e
  segna lo storico completo fino a quel momento: il valore nel tempo si ricostruisce all'indietro come per gli
  altri wallet (ADR 0017) e prima della data di acquisto vale zero.
- **Coin ammesse:** un elenco in `core` (`MANUAL_COINS`), per ora Monero (`monero:418015bb9ae982a1975da7d79277c270`,
  dall'hash del blocco genesi come per Bitcoin; `slip44:128`; 12 decimali). La migrazione 0044 aggiunge rete e
  coin; i prezzi arrivano da DefiLlama e CoinGecko (`coingecko:monero`).
- **Worker:** non fa snapshot dei wallet `manual` (uno snapshot vuoto nasconderebbe le voci); prezza sempre le coin
  manuali; dopo una voce l'API chiede un aggiornamento, che ora riempie anche i prezzi passati mancanti.
- Solo owner e admin aggiungono o tolgono voci; nel registro delle attività resta la coin, non la quantità.

## Alternative scartate
- **Tabella a parte sommata nei totali:** andava insegnata a totale, wallet, coin e grafico uno per uno; come
  transazioni di un wallet le riusano tutti.
- **View key di Monero e un servizio di scansione:** più dati automatici, ma una chiave sensibile da custodire e un
  servizio esterno che vede i movimenti.

## Conseguenze
- Le voci compaiono anche nell'Activity come ricezioni del wallet "Manual entries".
- Vendite o uscite parziali non ci sono ancora: si cancella una voce e se ne inserisce una nuova.
- Un'altra coin manuale è una riga di `MANUAL_COINS` più la sua rete nella tabella `chains`.

## Quando rivederla
- Se servono vendite, prezzo di acquisto e PnL (insieme al PnL degli altri wallet).
- Se una coin entra fra le reti lette davvero: le sue voci manuali vanno spostate o cancellate.
