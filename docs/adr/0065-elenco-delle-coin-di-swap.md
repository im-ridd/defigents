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
- **Ricevere e mandare sono due cose diverse** (S-4d). Relay consegna quasi ogni token delle sue reti, ma a un indirizzo di deposito accetta solo
  poche coin per rete: le altre, scrive la sua documentazione, non vengono scambiate e possono non tornare indietro. Il worker legge anche quell'elenco
  (`depositAddressOnly`) e ogni coin porta i servizi che la accettano (`taken_by`). Le altre si possono solo ricevere: lo controllano la
  pagina, l'API e l'adapter.
- **Un elenco non dice cosa si scambia davvero** (S-4d). Il 2026-12-29 NEAR Intents non aveva un prezzo per 31 delle sue 156 coin, tra cui la coin di TON.
  Il worker le prova tutte nei due versi, con un preventivo da circa 100 $ contro USDC su Arbitrum e, se rifiutato, contro USDC su Solana: non apre
  nulla. Sono circa 400 domande in meno di due minuti, ogni 4 ore. Se più di una prova su dieci resta senza risposta, vale l'elenco di prima.
  Relay limita di più le richieste: le sue coin sono state provate una volta sola, il 2026-12-29, e le 7 che non consegna sono scritte nel codice.
- **Si propone solo una coppia che un servizio scambia:** lo stesso servizio deve accettare la prima coin e consegnare la seconda. Non si provano le
  coppie una per una, perché sarebbero migliaia: tra coin che funzionano, 230 coppie a caso su 240 avevano un prezzo.
- **Token fuori dagli elenchi** (S-4d): circa cento dei più usati sono scritti a mano (`popular-tokens.ts`), con il contratto controllato su CoinGecko
  e su Relay; gli altri si cercano su Relay per nome (solo i verificati) o per contratto (tutti). Quello scelto si salva come lo descrive il
  servizio, mai come lo manda la pagina, e resta finché il servizio lo riconosce.
- **Un nome non basta a riconoscere un token.** Un token che nessuno garantisce (`verified`) non ha logo, si trova solo con il contratto e porta un avviso
  fino alla conferma. L'avviso compare anche quando due token hanno lo stesso nome sulla stessa rete: tra i verificati di Relay ci sono molte
  copie, anche con lo stesso logo.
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
Con le reti che chiedono un memo (S-4c), se un elenco porta un token falso, o prima di aprire Swap ad altri utenti: un token cercato da uno entra
nell'elenco di tutti.
