# 0025 — Kaspa

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 1b, blocco 1b-5](../piani/fase-1b.md) · [ADR 0017](0017-storico-transazioni.md) ·
  [ADR 0023](0023-dogecoin.md)

## Contesto
L'utente (2026-12-03) vuole leggere Kaspa. È una rete UTXO (un DAG di blocchi) senza staking. L'API REST della
community (`api.kaspa.org`, senza chiave, provata il 2026-12-03) dà saldo, numero di transazioni e transazioni
complete dell'indirizzo, con indirizzo e importo di ogni moneta spesa, a pagine per tempo del blocco. I saldi dei
grandi indirizzi superano 2^53 sompi.

## Decisione
- **Famiglia `kaspa`**, rete `kaspa:mainnet` (CAIP-2 non ha ancora un namespace per Kaspa), coin `slip44:111111`
  (KAS, 8 decimali). Gli indirizzi (`kaspa:q…` chiavi, `kaspa:p…` script) si salvano **senza** il prefisso
  `kaspa:` (i due punti non sono ammessi negli identificativi CAIP-10) e in minuscolo; il checksum (CashAddr, 40
  bit) si verifica nel pacchetto `kaspa`.
- **Un fornitore**, `api.kaspa.org`, con `preciseIntegers`; una chiamata ogni 300 ms.
- **Storico** come per Bitcoin (ADR 0017): entrate meno uscite dell'indirizzo, la commissione a parte quando tutte
  le monete spese sono sue. Pagine dalla più recente all'indietro per tempo del blocco (una pagina piena si
  ferma prima del suo tempo più vecchio, che si rilegge con la successiva); le nuove una volta l'ora, rileggendo
  l'ultima ora. Contano solo le transazioni accettate dalla rete.
- Prezzi da DefiLlama e CoinGecko (`kaspa`); Binance non quota KAS, quindi le candele vengono da DefiLlama; logo
  dal CDN di CoinGecko (migrazione 0047).

## Alternative scartate
- **Salvare l'indirizzo con `kaspa:`:** avrebbe richiesto di cambiare le regole degli identificativi per una rete.
- **Un nodo Kaspa via RPC (wRPC):** nessun indice per indirizzo senza un indicizzatore nostro.

## Conseguenze
- Un solo fornitore: se l'API non risponde, Kaspa resta all'ultimo saldo letto.
- Gli indirizzi molto attivi (centinaia di migliaia di transazioni) richiedono molti passi di storico.

## Quando rivederla
Se l'API pubblica mette limiti o chiavi, o se CAIP definisce un namespace per Kaspa.
