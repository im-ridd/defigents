# 0035 — Flussi sempre aperti nel worker: le liquidazioni

- **Stato:** Accettato (2026-12-07, blocco SM-2h-3 del [piano](../piani/fase-smart-money-2.md))
- **Data:** 2026-12-07
- **Base:** [ADR 0034](0034-contesto-di-mercato.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
Le liquidazioni (posizioni chiuse a forza) dicono quando la folla viene spazzata via: un'ondata di long liquidati
è vendita forzata, che spesso finisce vicino a un minimo. Nessuna fonte gratuita le dà come totali: Binance,
Bybit e OKX le mandano una per una su un **WebSocket pubblico** (Hyperliquid non ha un flusso pubblico). Finora il
worker faceva solo lavori a tempo (BullMQ) con chiamate HTTP; questo è il primo collegamento che resta aperto.

Provato il 2026-12-07 (da casa e dal VPS):
- Binance: `wss://fstream.binance.com/market/ws/!forceOrder@arr`. Il vecchio indirizzo `/ws/...` si collega ma
  non manda più nulla. Al massimo una liquidazione al secondo per coin (l'ultima): nei crolli il totale è per
  difetto.
- Bybit: `allLiquidation.<simbolo>` su `wss://stream.bybit.com/v5/public/linear`, un argomento per coin; `Buy`
  vuol dire un long liquidato.
- OKX: canale `liquidation-orders` di tutti gli swap su `wss://ws.okx.com/ws/v5/public` (la porta 8443 sta per
  chiudere); quantità in contratti, la loro misura viene dalla lista pubblica degli strumenti. **A ogni nuovo
  collegamento OKX rimanda liquidazioni di ore prima.**

## Decisione
1. **Capacità `LiquidationStream`** in `core` (`listen(listener) → stop`): ogni piattaforma è un adapter in
   `adapters-market`, con i messaggi registrati come fixture (`record-fixtures --only=liquidation-messages`) e i
   test con un socket finto. Le coin sono quelle descritte da Hyperliquid (`MarketScope`, come le altre fonti),
   sotto il nome di Hyperliquid.
2. **`StreamSocket` in `providers`**: si ricollega da solo con una pausa che cresce da 1 secondo a 1 minuto (e
   riparte da capo dopo un collegamento durato), manda il ping dove serve (Bybit, OKX) e considera morto un
   collegamento muto (1 minuto con il ping, 15 minuti per Binance che non lo ha). Usa il `WebSocket` di Node 24:
   nessuna dipendenza nuova.
3. **Nel database solo totali orari**: `liquidations-long` e `liquidations-short` in USD per piattaforma, coin e
   ora in `market_metrics`. Il worker somma in memoria (`LiquidationTally`, in `core`) e **ogni minuto aggiunge**
   quello che ha contato al totale dell'ora, con una funzione nuova `app.add_market_metrics` (proprietario
   `defigents_refdata`, come `app.record_market_metrics`). Se la scrittura fallisce, quanto contato aspetta il
   minuto dopo.
4. **Si scartano le liquidazioni vecchie di più di 5 minuti all'arrivo** (o avanti di più di un minuto): così le
   repliche di OKX non contano due volte.
5. I flussi partono con le code della Smart Money nello stesso processo del worker (uno solo, ADR 0008) e si
   chiudono con lui, scrivendo prima quello che resta.
6. La pagina legge le somme delle ultime 24 ore (`marketSumsBetween`): tessera "Liquidations 24h" in Overview,
   sezione nel pannello della coin, e due segnali misurati come gli altri (`long-liquidations` su,
   `short-liquidations` giù: in un giorno almeno l'1% dell'open interest di Binance, Bybit e OKX e almeno il
   triplo dell'altro lato; soglie da rivedere con i risultati).

## Alternative considerate
- **OKX via REST ogni 5 minuti** (come nel piano): l'API dà solo le ultime liquidazioni, con il rischio di perderne
  o di contarle due volte. Il canale WebSocket è uguale agli altri due e con il filtro dei 5 minuti non duplica.
- **Tenere il totale dell'ora in memoria e scriverlo con "l'ultima lettura vince"**: un riavvio azzererebbe l'ora
  in corso. Aggiungere ogni minuto perde al massimo un minuto.
- **Un servizio a parte** per i flussi: un container in più da gestire sul VPS per tre collegamenti leggeri.
- **Fornitori a pagamento** (Coinglass): fuori dal budget.

## Conseguenze
- Tre collegamenti sempre aperti dal worker; in un mercato calmo poche decine di messaggi al minuto.
- Due worker accesi insieme conterebbero tutto due volte: il worker resta uno solo (come già per i limiti dei
  fornitori in memoria).
- Un riavvio perde al massimo l'ultimo minuto; un buco di collegamento, quello che è successo nel frattempo.
- I totali di Binance sono per difetto nei momenti di panico: lo si dice nella pagina.

## Quando rivederla
- Se servono altri flussi continui (prezzi in tempo reale, ordini dei trader seguiti), valutare un servizio
  dedicato.
- Se Binance cambia di nuovo gli indirizzi o i limiti, o se Hyperliquid apre un flusso pubblico di liquidazioni.
