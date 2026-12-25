# 0021 — Grafici di prezzo dai fornitori

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 3, blocco 3f](../piani/fase-3.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
Il grafico di prezzo della pagina di una coin era ricostruito dai nostri prezzi: uno ogni 15 minuti dal 1° dicembre,
uno al giorno prima (backfill da DefiLlama). Le candele vecchie non avevano massimi e minimi veri, e dove il worker
era spento c'erano buchi. L'utente vuole grafici giusti e completi (2026-12-03), a costo zero.

Prove fatte il 2026-12-03:
- Binance (`api.binance.com/api/v3/klines`, pubblica, senza chiave) ha candele vere per BTC, ETH, SOL, STEEM,
  HIVE, BNB, POL, AVAX e TRX in USDT, fino a 1000 per richiesta. TON non si scambia più: l'ultima candela è di
  giugno 2026, quindi una candela vecchia va trattata come "non supportato".
- DefiLlama (`coins.llama.fi/chart`, gratis) dà prezzi a intervalli scelti (1h, 1d…) per qualsiasi token che
  conosce, fino a 500 punti per richiesta e più token per richiesta; non dà massimi e minimi.

## Decisione
- **Una capacità nuova, `CandleProvider`** (`core`): candele di un intervallo (`1h` o `1d`) da una data in poi,
  per un gruppo di asset. Due adapter con contract test e fixture registrate, in `adapters-prices`:
  - **Binance**: candele vere per le coin note che hanno un mercato in USDT (simbolo dell'asset → coin di `core`
    → mercato). Una richiesta per mercato, anche se più asset sono la stessa coin. Le serie la cui ultima candela
    ha più di due giorni non valgono (coin non più scambiata).
  - **DefiLlama**: per tutto il resto (token, stablecoin), fino a dieci token e 500 punti in tutto per richiesta; ogni punto diventa una
    candela con apertura, massimo, minimo e chiusura uguali, e le candele larghe del grafico prendono massimo e
    minimo dai punti orari.
- **Il worker scarica, l'API legge** (come per prezzi e rendimenti, ADR 0008): ogni 15 minuti il worker aggiorna
  le candele degli asset non spam con un prezzo e visti negli ultimi 7 giorni, prima Binance poi DefiLlama.
  Le candele valgono solo se l'ultima chiusura è entro un quinto (in più o in meno) del nostro prezzo dell'asset: un token che
  si chiama come una coin ma non lo è finisce su DefiLlama.
  - Orarie: le ultime 750 ore (31 giorni) la prima volta, poi solo quelle nuove.
  - Giornaliere: gli ultimi 1000 giorni da Binance (500 da DefiLlama) la prima volta, poi solo quelle nuove.
- **Prezzo dal vivo** (richiesta dell'utente del 2026-12-03): ogni minuto il worker rilegge da Binance la candela
  ancora aperta (oraria e giornaliera) delle coin che ha; la pagina della coin rilegge il grafico ogni 30 secondi
  mentre è in vista e mostra come prezzo l'ultima chiusura, con l'indicazione "Live". Circa 20 chiamate al minuto,
  gratis. Uno stream in tempo reale (WebSocket di Binance inoltrato alla pagina) resta possibile più avanti, se il
  minuto non bastasse.
- **Tabella globale `price_candles`** (hypertable, intervalli `1h` e `1d`): l'app la legge soltanto; il worker
  scrive con `app.upsert_price_candles`, funzione `SECURITY DEFINER` di `defigents_refdata` (ADR 0008). Una
  candela già salvata viene sostituita: l'ultima è ancora aperta e cambia fino alla chiusura.
- **Il grafico** usa le candele orarie per gli intervalli sotto il giorno (1D, 7D, 30D) e le giornaliere per gli
  altri (90D, 1Y, All), aggregate negli intervalli del grafico (prima apertura, massimo, minimo, ultima chiusura).
  Senza candele per l'asset si torna ai nostri prezzi, come prima. Sotto il grafico si legge la fonte.
- I prezzi in USDT di Binance valgono come dollari: lo scarto dell'USDT (decimi di punto) è sotto la risoluzione
  di un grafico.

## Alternative scartate
- **Chiamare i fornitori dall'API a ogni apertura (con cache in Valkey):** più semplice da scrivere, ma l'API
  diventerebbe un client dei fornitori, e le scelte dei fornitori devono stare solo nel worker (CLAUDE.md).
- **CoinGecko come fonte principale:** chiave obbligatoria anche per il piano gratuito, 10.000 chiamate al mese,
  candele di 4 ore sopra i 2 giorni e di 4 giorni sopra il mese; resta una possibile terza fonte.
- **Salvare tutti gli intervalli del grafico (2h, 12h, 3d…):** si ricavano dalle orarie e dalle giornaliere con
  una query; due intervalli bastano.

## Conseguenze
- Le candele riguardano solo il grafico della coin; il valore del portafoglio nel tempo usa ancora `prices`. Le
  candele potranno migliorarlo (prezzi più fitti per il passato) in un passo successivo.
- Circa 20 chiamate a Binance e qualche decina a DefiLlama ogni 15 minuti; la prima lettura di un asset ne costa
  qualcuna in più.
- Un'altra borsa (OKX, Kraken) si aggiunge come adapter, senza toccare il resto.
- Aggiunta del 2026-12-04 (Fase 8a): le coin tenute su un exchange hanno le candele dei mercati in USDT di quello
  stesso exchange (HTX, Binance, Bybit, OKX; pacchetto `exchanges`), dopo Binance per le coin principali e prima di
  DefiLlama. HTX non accetta un'ora di inizio e i suoi giorni partono alla mezzanotte di UTC+8: le candele
  giornaliere si ricavano da quelle di 4 ore (al massimo 333 giorni).
- Aggiunta del 2026-12-04 (richiesta dell'utente: "sempre lo storico prezzi esterno"):
  - **storico completo:** a ogni giro il worker legge, per 20 asset, una finestra di candele giornaliere prima
    della più vecchia salvata, finché nessun fornitore ne ha di più vecchie; le candele devono chiudere vicino
    all'apertura della più vecchia (stessa coin, senza salti). Prima si leggevano solo 1000 giorni (Binance) o
    500 (DefiLlama), e prima di quelli c'erano solo i nostri prezzi, dal primo movimento nel wallet;
  - **Binance per ogni token che quota:** non solo le coin di `core`, ma qualsiasi ticker con un mercato in USDT
    il cui ultimo prezzo è entro il 5% di quello del token (LTC e DOT su BNB Chain, coin degli exchange). Le
    stablecoin in dollari restano a DefiLlama;
  - **buchi riempiti:** nel grafico della coin le nostre letture riempiono le ore in cui il fornitore non ha
    candele (DefiLlama ha pochi punti orari per i token piccoli: prima comparivano candele piatte);
  - **finestre per asset** (correzione del 2026-12-04): ogni asset riparte dalla sua candela più recente; prima
    una coin non più scambiata trascinava indietro la finestra di tutte, e con Binance allargato a ogni token la
    rilettura di ogni minuto riscriveva 137 mila candele (Postgres al 150% di CPU). La rilettura di ogni minuto segue
    solo i mercati con una candela recente; lo storico completo passa prima per le coin principali, 30 per giro;
  - **variazione 24h dai fornitori:** il prezzo di 24 ore fa è l'apertura della candela oraria di quel momento
    (Binance, l'exchange o DefiLlama); le nostre letture solo per gli asset senza candele.
- Aggiunta del 2026-12-25 (il giro di ogni minuto era al limite del suo minuto: 226 letture per 113 mercati, una dopo
  l'altra, a circa 250 ms di risposta dal server):
  - **sei letture insieme**, al massimo 20 al secondo: 2.400 dei 6.000 punti di peso al minuto che Binance concede per
    IP (una lettura di candele ne costa 2). Accorciare solo la pausa fra le chiamate non bastava: il tempo se ne andava
    nell'attesa delle risposte;
  - **un giro alla volta**: se il precedente è ancora in corso il nuovo si salta e libera il posto nella coda, che
    serve anche allo storico dei wallet e alle prove del Lab;
  - la candela giornaliera si legge ancora ogni minuto: i grafici da 90 giorni in su mostrano come prezzo la sua
    chiusura.

## Quando rivederla
- Se Binance non fosse raggiungibile dal server o limitasse le richieste: un'altra borsa come primo adapter.
- Se servono candele più fini di un'ora (grafico 1D a 5 minuti).
- Quando le candele serviranno anche al valore del portafoglio nel tempo.
