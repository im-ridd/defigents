# 0065 — Elenco delle coin di Swap: letto dai servizi, salvato da noi

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-29).
- **Data:** 2026-12-29
- **Base:** piano [Swap S-4](../piani/fase-swap-4.md) · [ADR 0056](0056-swap-con-indirizzo-di-deposito.md) ·
  [ADR 0008](0008-worker-e-dati-globali.md)

## Contesto
La pagina Swap aveva nove coin scritte nel codice. NEAR Intents e Relay ne scambiano centinaia e cambiano l'elenco più volte al mese: scriverle a
mano vuol dire restare indietro, oppure offrire coin che nessuno scambia più. Un errore qui costa soldi: un token sbagliato con lo stesso nome,
decimali sbagliati (l'importo diventa mille volte più grande) o un indirizzo di un'altra rete.

## Decisione
- **Il worker legge i due elenchi pubblici una volta al giorno** e a ogni avvio (`refresh-swap-coins`, nessuna chiave) e li unisce. Un servizio che non risponde
  tiene le coin che aveva; se non risponde nessuno, non cambia niente e il job risulta fallito.
- **Una coin è la sua rete più il suo contratto** (CAIP-19), mai il nome.
- **I decimali si scrivono una volta sola.** Se un servizio ne dichiara altri, lì quella coin non si offre e il log lo dice. Anche la funzione del
  database rifiuta di cambiarli.
- **Le coin del codice vincono** su nome, decimali e rete, e ci sono sempre, anche con la tabella vuota.
- **Una coin tolta non si cancella:** non si offre più, ma restano nome e decimali, e il nome che le dava ogni servizio, per mostrare e seguire gli
  scambi già aperti.
- **Solo reti di cui sappiamo controllare gli indirizzi:** tutte le EVM, Bitcoin, Litecoin, Dogecoin, Solana, Tron e TON; con S-4c anche
  Sui, Aptos, Cardano, Zcash (solo indirizzi trasparenti), Bitcoin Cash e Dash. L'API rifiuta anche come
  destinazione il contratto di qualunque token dell'elenco.
- **Tabella globale `swap_coins`,** in sola lettura per l'app; si scrive con `app.save_swap_coins` di `defigents_refdata`. Il worker ne tiene una copia
  in memoria, perché serve a ogni preventivo.
- **Il costo si misura sul prezzo di mercato:** Kraken, poi le fonti dell'app. Solo se mancano entrambi vale il valore in dollari dichiarato dal
  servizio con il preventivo migliore: è la parola di chi vende, ma basta a vedere uno scambio in forte perdita.
- **Il confronto del Lab resta sulle coin del codice,** per non moltiplicare le richieste.

## Alternative scartate
- **Chiedere gli elenchi a ogni apertura della pagina:** più lento, e un servizio fermo svuoterebbe la pagina.
- **Riconoscere le coin dal simbolo:** due token diversi possono chiamarsi uguale.
- **Salvare e servire noi i loghi delle coin:** centinaia di file da tenere aggiornati. Il browser li carica già da fuori nel resto dell'app.

## Conseguenze
- Le coin nuove compaiono da sole entro un giorno, senza pubblicare niente. Ci fidiamo quindi degli elenchi dei due servizi su quali token esistono.
- Molte coin le ha un solo servizio: niente confronto, e a volte un prezzo peggiore. Per questo c'è l'avviso sul costo.
- Una rete nuova si aggiunge solo scrivendola in `packages/adapters-deposit-swaps/src/networks.ts`, con il controllo del suo indirizzo. Fanno
  eccezione le reti EVM di Relay, che entrano da sole.

## Quando rivederla
Con le reti che chiedono un memo (S-4c), con la ricerca di un token qualsiasi (S-4d), o se un elenco porta un token falso.
