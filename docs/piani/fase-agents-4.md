# Agents 4 — strategie e bot — piano breve

- **Stato:** sviluppo finito il 2026-12-23 (confermato dall'utente il 2026-12-17). Le strategie restano **in prova**,
  solo per l'operatore; pubblicarne una è rimandato senza data, per scelta dell'utente. ADR:
  [0044](../adr/0044-strategie-e-bot.md).
- **Base:** [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (strategie curate, blocchi del
  motore, numeri degli indicatori, ciclo di vita), [ADR 0042](../adr/0042-esecuzione-di-agents.md) (motore, risk
  engine, contabilità per bot, backtest e paper, avvisi), [ADR 0013](../adr/0013-deploy-vps-e-backup.md) (backup),
  [ADR 0034](../adr/0034-contesto-di-mercato.md) (funding orario in `market_metrics`).
- **Obiettivo:** l'operatore scrive una strategia come **definizione** fatta di blocchi, la prova in **backtest** con
  i costi veri, la fa girare in **paper** e poi **live** sui suoi wallet con pochi fondi, e la **pubblica**. L'utente
  la sceglie dalla scheda **Bots**, imposta pochi parametri e un budget, la avvia (paper o live con la passkey) e ne
  segue risultati, ordini e stato, con pausa, stop e kill switch.
- **Fuori da questa fase:** funding spot contro perp e perp contro perp (Agents 5, con Pacifica), task degli
  airdrop (Agents 6), grid, ingressi scalati (ordini di sicurezza), TWAP, copia di Smart Money (dopo SM-3).
- **Scelte dell'utente del 2026-12-17:** ok a tutte le proposte qui sotto e in "Decisioni prese"; backup **sul VPS**
  con un pulsante per scaricarli (anche sul telefono); le strategie andranno ampliate per le **fasi di mercato**
  (oggi un ribasso forte, probabilmente vicino a un minimo; poi laterale e rialzo), ognuna con le strategie più
  adatte.

## Scelte (confermate)
1. **Prima piattaforma: i perp di Hyperliquid.** Lì ci sono già ordini nativi, uscite gestite, riconciliazione,
   guardia della liquidazione e candele (3-10c). Gli swap restano per Agents 5 e oltre (o per una DCA spot, dopo
   questa fase).
2. **Un pacchetto nuovo, `packages/strategies`**, puro come `core` (da cui dipende soltanto): indicatori,
   condizioni, definizioni, il passo della strategia, il simulatore del backtest e le strategie curate. Lo
   importano motore, worker e API; il signer no.
3. **Il bot decide alla chiusura della candela** (15m, 1h, 4h, 1d); le uscite le seguono le uscite gestite della
   3-7a a ogni prezzo, con lo stop nativo sempre presente. Niente ingressi al tick in questa fase.
4. **Un bot = un wallet e un mercato.** Un wallet serve un bot live alla volta (ADR 0040; dal 2026-12-22 più bot in
   paper insieme); con un bot attivo il wallet
   rifiuta ordini manuali nuovi. Close, Protect e Flatten restano e **mettono in pausa il bot**, che non riapre da
   solo.
5. **Mandato del bot senza toccare il signer.** È un mandato `orders` come quelli di oggi, creato all'avvio con la
   passkey:
   - il mercato del bot, con prezzo massimo d'acquisto e minimo di vendita a ±50% dal prezzo all'avvio;
   - lati ammessi dalla strategia, leva massima della strategia, margine isolato;
   - massimo per ordine = budget × leva; totale = budget × leva × 30 (il giro di un mese di trading);
   - scadenza 30 giorni.

   Quando il prezzo esce dalla fascia, il totale finisce o mancano 7 giorni alla scadenza, il bot **smette di
   aprire** (le uscite sono reduce-only e passano sempre), arriva un avviso e l'utente rinnova con un tocco e la
   passkey. Nessun riavvio del signer, quindi nessuno sblocco dell'operatore per questa fase.
6. **Autonomia:** solo `autonomo` dentro budget e mandato. `manuale` e `semi-auto` (il bot propone, l'utente
   approva) chiedono avvisi con un'azione: rimandati.

## Blocchi
1. **4-1 — ADR 0044 e backup del database.** ✅ Fatto il 2026-12-17 e attivo sul VPS: primo backup (118 MB cifrati, 16 s) ripristinato
   sul PC con `restore-test.sh`, conteggi uguali alla produzione.
   - [ADR 0044](../adr/0044-strategie-e-bot.md) (strategie, bot, mandato del bot, backtest, dati storici, fasi di
     mercato) con le scelte confermate qui.
   - Backup del database, **prima della 4-7**: ordini e risultati dei bot stanno solo nel database, e il VPS ha i
     dischi in RAID0. Fatto (aggiornamento dell'[ADR 0013](../adr/0013-deploy-vps-e-backup.md)):
     - lo script notturno di sempre (ruoli e database cifrati con `age` verso la chiave dell'operatore, 14 giorni sul
       VPS); il cron lo installa il deploy quando trova `age` e la chiave pubblica;
     - riquadro "Database backups" nella pagina Admin: stato, notti disponibili, download di Database e Roles con
       la passkey (l'API monta la cartella in sola lettura e serve solo i nomi dello script);
     - avviso Telegram all'operatore se l'ultimo backup completo ha più di 26 ore o non c'è (`operator.backup.stale`,
       al più una volta al giorno);
     - la copia automatica sul PC resta, facoltativa ([deploy](../deploy.md), sezione 3).
2. **4-2 — Indicatori** (`packages/strategies/src/indicators`). ✅ Fatto il 2026-12-17: dodici indicatori nel
   registro, confrontati con TA-Lib 0.8.4 su 1000 candele di BTC (4h) e di ETH (1h) di Hyperliquid; scarto massimo
   misurato 1,5e-11 relativo (MACD), tolleranza dei test 1e-9; lo stato di ogni indicatore si salva in JSON e si
   riprende identico. Convenzioni fissate: EMA e MACD come TA-Lib (seme = media semplice; la EMA veloce del MACD
   parte dalla candela in cui parte la lenta), RSI e ATR di Wilder con il seme come TA-Lib, RSI = 50 su una serie
   ferma (TA-Lib dà 0), Bollinger con la deviazione standard della popolazione calcolata sulla finestra, Donchian che
   include la candela corrente, Supertrend come `ta.supertrend` di TradingView (direzione 1 = rialzo), VWAP di
   sessione UTC (giorno o settimana da lunedì) sul prezzo tipico, media del volume come `volume-sma`. Strumento:
   [`tools/talib-reference`](../../tools/talib-reference/README.md).
   - Registro estendibile; calcolo **incrementale** (stato + candela → stato e valore), in `number` a doppia
     precisione (eccezione dell'ADR 0040, solo qui).
   - SMA, EMA, WMA, RSI, MACD, Bollinger, ATR, Donchian, Supertrend, VWAP, variazione percentuale, media del volume.
   - **Test contro TA-Lib**: valori di riferimento calcolati una volta con TA-Lib (Python in Docker, script fuori
     dal workspace) su serie di candele salvate, con tolleranza dichiarata e le convenzioni fissate (primo valore di
     EMA e RSI). TA-Lib non entra in CI né nelle dipendenze.
3. **4-3 — Definizione, condizioni, dimensione, passo della strategia.** ✅ Fatto il 2026-12-17
   (`packages/strategies/src/{definition,conditions,strategy}`), con queste convenzioni:
   - la definizione è un oggetto validato da Zod (`strategyDefinitionSchema`), con `id` e `version`; le percentuali
     sono punti base interi come nel resto del trading. `compileStrategy` la controlla contro il registro degli
     indicatori (nomi, uscite, serie) e calcola il **riscaldamento** in candele del timeframe principale (filtro
     compreso: per la EMA 50 giornaliera su 4h, 305 candele + 1 per l'incrocio);
   - **candele del filtro costruite da quelle principali** (es. 1d da sei 4h, allineate alla mezzanotte UTC): il
     giorno si chiude con la sua ultima candela da 4h, quindi niente sguardi in avanti; il primo giorno parziale si
     scarta;
   - **condizioni:** `above` / `below` (soglie = confronto con un numero), `crosses-above` / `crosses-below`
     (toccare conta come il lato di prima), `for` N candele, `and` / `or` / `not`, `regime` del mercato o di BTC
     (falso finché non è noto). Si valutano tutte a ogni candela, senza scorciatoie, perché i contatori dei `for`
     restino giusti; finché un valore letto è in riscaldamento non si decide nulla;
   - **parametri esposti:** mercato tra quelli della strategia, budget tra un minimo e un massimo, rischio
     basso/medio/alto (ognuno con un fattore sulla dimensione e la sua leva, mai sopra quella della strategia),
     lati long / short / entrambi tra quelli che hanno un ingresso;
   - **dimensione:** fissa, quota del budget, rischio fisso allo stop, scalata sull'ATR; base = il minore tra budget
     e capitale del bot (dopo le perdite si apre più piccolo), tetto = base × leva al prezzo peggiore accettato
     (quello che il mandato del bot permetterà per ordine); sotto il minimo del mercato non apre;
   - **uscite** costruite con lo stesso `buildTicket` degli ordini manuali: stop obbligatorio (percentuale o multipli
     di ATR), take profit fino a 4 scalini (in R, percentuale o ATR; le quote sommano 100), trailing in percentuale o
     in ATR (con attivazione), pareggio dopo un guadagno (tra 0,11% e 50%), uscita dopo N candele (al più 30
     giorni). Il trailing in ATR si ricalcola a ogni candela e diventa l'intento `trail` con la distanza nuova in
     prezzo; lo stop si sposta solo in favore, come nella 3-7a;
   - **passo:** `bindStrategy(compilata, { params, instrument, bot }).step(stato, evento)`. Eventi: `bar` (candela
     chiusa, regime, conti del bot: posizione, capitale, risultato del giorno e totale, dati dall'esecutore) e
     `position-closed` (per le perdite di fila). Intenti: `open` (ticket completo + leva), `close` (reduce-only a
     mercato, motivo `exit` o `reverse`), `trail`. Un segnale opposto con una posizione aperta la chiude e apre
     l'altro lato nello stesso passo; un ingresso fermato dice perché (`blocked`, in parole). Lo stato è JSON puro:
     i test verificano che passarlo da JSON a ogni candela dia le stesse decisioni;
   - **protezioni nel passo:** perdita del giorno e totale (quota del budget), pausa di N candele dopo M perdite di
     fila, ordini al minuto; le chiusure non si fermano mai.
   - **Limite noto:** le quote dei take profit sommano 100 come nel ticket manuale, quindi niente "metà al take
     profit e il resto al trailing"; si allarga `buildTicket` quando una strategia lo chiede.
   - **Definizione** validata con Zod e versionata: mercato e timeframe (più uno superiore per i filtri),
     indicatori con i loro parametri, condizioni d'ingresso e d'uscita, dimensione, uscite, protezioni, **parametri
     esposti** con i limiti (es. budget, mercato tra quelli ammessi, rischio basso/medio/alto, solo long o long e
     short).
   - **Condizioni:** confronti, incroci, soglie, "per N candele", albero `and` / `or` / `not`, e il **regime di
     mercato** come blocco (es. niente long in ribasso).
   - **Dimensione:** importo fisso, percentuale del budget, **rischio fisso** (perdita allo stop come percentuale
     del budget), scalata sull'ATR; leva massima.
   - **Uscite** tradotte nelle uscite gestite della 3-7a: take profit a scalini, stop, trailing (percentuale o
     multipli di ATR, convertiti in prezzo a ogni candela), stop a pareggio, uscita a tempo.
   - **Protezioni:** perdita massima del giorno e totale, pausa dopo N perdite di fila, ordini al minuto; oltre i
     tetti nessuna posizione nuova.
   - **Passo** `step(stato, evento) → { stato, intenti }`, puro e sincrono (ADR 0042): lo stesso codice per
     backtest, paper e live. Prezzi e quantità degli intenti escono come decimali esatti, arrotondati a tick e lotto.
4. **4-4 — Candele per mercato e funding storico.** ✅ Fatto il 2026-12-17, con queste convenzioni:
   - **capacità nuove in `core`** (`trading/market-candles.ts`): `MarketCandleProvider` (candele con il volume,
     intervalli 15m, 1h, 4h, 1d, fonte `hyperliquid` o `binance`) e `FundingHistoryProvider` (funding all'ora), con
     le suite di contratto in `@defigents/providers/testing`. Adapter: `HyperliquidCandles` (la stessa classe del
     grafico del ticket, ora con il volume), `HyperliquidFundingHistory`, e in `adapters-market`
     `BinancePerpCandles` e `BinanceFundingHistory` (il perp in USDT della stessa moneta: `BTC` → `BTCUSDT`,
     `kPEPE` → `1000PEPEUSDT`);
   - **`market_candles`**: ipertabella globale (mercato CAIP del perp di Hyperliquid, intervallo, fonte, inizio,
     OHLCV), chunk di 90 giorni, scritta solo da `app.record_market_candles` di `defigents_refdata`, che tiene
     solo candele chiuse, allineate al loro intervallo e con i prezzi coerenti. La lettura per il backtest prende
     per ogni candela quella di Hyperliquid e, dove manca, quella di Binance, e dice la fonte di ognuna;
   - **job del worker** (coda della storia): `refresh-market-candles` ogni 15 minuti e `refresh-funding-history`
     ogni ora, per BTC ed ETH (`STRATEGY_MARKETS`; i mercati dei bot si aggiungono nella 4-6). Ogni serie va
     avanti fino all'ultima candela chiusa e poi indietro fino all'inizio della fonte, poche pagine a giro, così il
     primo riempimento si spalma su qualche ora; una serie che non ha niente di più vecchio non si richiede fino al
     riavvio. Profondità: 15m un anno, 1h tre anni, 4h e 1d tutta la storia (Binance dal 2019);
   - **funding**: ogni ora si rilegge l'ultima settimana (le ore lette dal vivo come previsione prendono il tasso
     pagato) e si va indietro fino alla prima ora pagata. Hyperliquid paga all'ora e il tasso sta all'ora in cui è
     maturato (quella prima del pagamento, come la lettura dal vivo); Binance paga ogni 8 ore e ogni pagamento si
     spalma sulle sue 8 ore, all'ora come nella serie dell'ADR 0034;
   - **regime per la storia**: `regimeSeries` in `core` applica la regola di `marketRegime` a ogni giorno con
     somme correnti (stessi numeri, verificato giorno per giorno nei test) e `regimeAt` dà il regime noto a un
     certo momento, cioè quello della chiusura del giorno prima: niente sguardi in avanti;
   - **nel motore** `CandleFeed` (`apps/engine/src/candle-feed.ts`): alla chiusura di ogni candela dei mercati
     seguiti (più 1,5 s) legge via REST le candele chiuse dall'ultima vista, quindi anche quelle perse dopo un
     riavvio o un'interruzione, a pagine; se la piattaforma non l'ha ancora chiusa riprova dopo 5 s. **Cambio
     rispetto al piano:** niente websocket delle candele: un timer sulla chiusura è altrettanto pronto e la risposta
     REST è comunque la verità, quindi non serve un secondo flusso da tenere vivo. Si collega ai bot nella 4-6;
   - `barOf` in `strategies` converte una candela (decimali esatti) nella barra degli indicatori.
   - **Misurato sul database di sviluppo** (2026-12-17): le candele giornaliere di Hyperliquid partono dal
     2020-08-19, ma fino al 2022 sono identiche a quelle di Binance (scarto 0): la piattaforma le ha prese da lì;
     dal 2023 lo scarto mediano tra le chiusure delle due fonti è di 1–5 punti base (massimo ~50 su ETH nel 2023).
     Il primo giro completo ha letto ~64.000 candele in 68 secondi.
5. **4-5 — Backtest con i costi.** ✅ Fatto il 2026-12-17 (4-5a simulatore, 4-5b catalogo e job, 4-5c pagina
   operatore), con queste convenzioni:
   - **costi** (`HYPERLIQUID_BASE_COSTS`, fascia base): taker 0,045%, maker 0,015%; slippage in punti base =
     mezzo spread (2) + impatto × ampiezza della candela in punti base × √(quantità / volume, al massimo 1), più 3
     punti per gli stop (escono a mercato). Ogni esecuzione paga la commissione taker (anche i take profit, che su
     Hyperliquid scattano a mercato); quella maker resta nel modello per gli ordini limite;
   - **esecuzione**: ogni intento deciso alla chiusura esegue all'apertura della candela dopo; se il prezzo di
     esecuzione supera il prezzo peggiore del ticket l'ordine non si riempie e si conta (`unfilled`). Nella candela:
     prima l'uscita a tempo (all'apertura), poi gli intenti, poi il funding, poi stop, liquidazione e take profit
     (stop prima del take profit; una candela che apre oltre lo stop esce all'apertura). Trailing e breakeven si
     aggiornano con il massimo/minimo della candela e valgono **dalla candela dopo**; dal 2026-12-24 il trailing si
     sposta solo a favore anche qui, come nel live ([ADR 0044](../adr/0044-strategie-e-bot.md));
   - **funding**: per ogni ora coperta dalla candela, dimensione × apertura × tasso (il long paga se il tasso è
     positivo); le ore senza tasso si contano e il report le dice;
   - **liquidazione** isolata con la formula di Hyperliquid (mantenimento = 1 / (2 × leva massima)): si perde il
     margine, senza commissione. A fine periodo la posizione aperta si chiude all'ultima chiusura (`end`);
   - **metriche** (`metricsOf`): Sharpe e Sortino sui rendimenti giornalieri × √365, profit factor nullo senza
     perdite. I rapporti sono numeri (arrotondati a 6 decimali): sono statistiche, non importi; gli importi restano
     stringhe decimali. **Per fase**: rendimenti delle candele cucite per fase del regime (della moneta del mercato,
     noto alla chiusura del giorno prima), operazioni per fase d'ingresso; "unknown" sono i primi 200 giorni senza
     regime;
   - **taratura e verifica**: di default la verifica è l'ultimo 30% del periodo (inizio arrotondato al giorno);
     ogni parte gira da sola con tutto il budget e con le candele di riscaldamento prima del suo inizio, così la
     verifica non eredita le posizioni della taratura;
   - **catalogo** (`STRATEGY_CATALOG` in `strategies`): `trend-following` v1 in bozza (4h, filtro giornaliero, EMA
     20/50, stop 2,5 ATR, trailing 3 ATR, rischio 1% del budget, leva 3, BTC ed ETH, budget 50–5000 USDC, rischio
     low/medium/high). Le definizioni stanno nel repository; `strategy_versions` con la pubblicazione arriva più avanti;
   - **`strategy_runs`**: tabella globale scritta solo da `app.record_strategy_run` del ruolo `defigents_strategist`
     (`NOLOGIN`): una riga `running` all'avvio, poi `done` con il report o `failed` con l'errore, una volta sola;
   - **job** `run-backtest` sulla coda della storia (un tentativo) e riga di comando `pnpm --filter
     @defigents/worker backtest` (stampa il riepilogo, `--json` per il report, `--save` per registrarlo). Nella
     pagina Admin la sezione **Strategies → Backtests** lancia un backtest, elenca gli ultimi 30 (si aggiorna ogni 5
     s mentre uno gira) e ne mostra il dettaglio: figure, curva del capitale giornaliera, tabella per fase e note
     sui dati (fonti delle candele, buchi, ore senza funding, ordini non riempiti, ingressi bloccati);
   - **misurato sul database di sviluppo** (BTC, 2020-01-01 → 2026-12-01, rischio medio): taratura +13,7%
     (drawdown 8,8%, Sharpe 0,49, 87 operazioni), verifica +12,3% (drawdown 6,9%, Sharpe 1,04, 38 operazioni), in
     1,4 s. Sono numeri di una bozza da tarare, non un risultato da mostrare.
   - Lo stesso passo della strategia su candele storiche, con un esecutore simulato:
     - commissioni della fascia reale di Hyperliquid (taker e maker);
     - slippage in punti base, che cresce con la quantità rispetto al volume della candela;
     - funding a ogni ora dallo storico;
     - **ritardo di un evento**: l'ingresso deciso alla chiusura esegue all'apertura della candela dopo, mai al
       prezzo che ha deciso;
     - stop e take profit toccati nella stessa candela: si assume il caso peggiore (lo stop).
   - Metriche: rendimento, massimo drawdown, Sharpe e Sortino, percentuale di operazioni vincenti, profit factor,
     numero di operazioni, esposizione, commissioni e funding pagati, curva del capitale; le stesse **per fase di
     mercato** (ribasso, laterale, rialzo).
   - **Contro l'overfitting:** periodo di taratura e periodo di verifica separati; il catalogo mostra quello di
     verifica.
   - Si lancia da riga di comando per lo sviluppo e dalla pagina operatore (job del worker); i risultati vanno in
     `strategy_runs` (tabella globale, scritta dal ruolo dedicato).
6. **4-6 — Bot nel motore, in paper.** ✅ Fatto il 2026-12-17 (4-6a libri, 4-6b tabelle e motore, 4-6c API e
   pagina Admin), con queste convenzioni:
   - **stessi libri del backtest:** cassa, posizione, commissioni, funding e operazioni chiuse stanno in `BotLedger`
     (`packages/strategies`), usato sia dal simulatore sia dal paper; i report del backtest sono rimasti identici
     byte per byte (BTC ed ETH, rischio basso e alto). La contabilità è "a prezzo d'ingresso": un bot ha un solo
     ingresso per posizione, quindi coincide con il costo medio;
   - **esecutore paper** (`PaperBook`, `PaperBot`): l'ingresso deciso alla chiusura si riempie al prezzo dal vivo
     (mid del flusso di Hyperliquid) con lo slippage del modello del backtest calcolato sulla candela appena chiusa;
     stop, take profit, trailing, pareggio, uscita a tempo e liquidazione seguono il prezzo dal vivo a ogni secondo
     (stessa logica del backtest su una candela di un solo punto). Una candela che il motore non ha seguito (era
     fermo) si controlla sul suo massimo e minimo come nel backtest;
   - **funding:** alla fine di ogni ora si matura sulla posizione tenuta in quel momento (come paga Hyperliquid) e
     si paga appena la piattaforma pubblica il tasso (`fundingHistory`, letto al più una volta al minuto per
     mercato); un'ora senza tasso dopo un giorno si conta e si lascia;
   - **risk engine:** ogni ingresso passa da `riskRefusals` con i limiti del bot (un ordine e la posizione al più
     budget × leva, le perdite della strategia, la fascia di prezzo e l'età del dato del motore); un rifiuto è un
     evento del bot con il motivo in parole. Le chiusure non si fermano mai: senza prezzo dal vivo usano la chiusura
     della candela;
   - **tabelle** (migrazioni 0132-0133, RLS forzata): `bots` (strategia e versione, mercato, parametri, `mode`
     paper/live e `status` running/paused/stopped con il motivo: due colonne invece dei quattro stati dell'ADR, così
     un bot in pausa ricorda se era paper o live), `bot_state` (memoria del passo e libri, JSON), `bot_trades`,
     `bot_equity` (un punto all'ora) e `bot_events` (avviato, aperto, chiuso, fermato dalla strategia, rifiutato,
     non riempito, deciso troppo tardi, errore, fermato). Un indice unico tiene **un bot attivo per wallet**, anche
     in paper (il bot potrà passare al live sullo stesso wallet);
   - **nel motore** (`apps/engine/src/bots`): `BotMarketData`, condiviso da tutti i bot, tiene per ogni mercato e
     timeframe le candele del riscaldamento (dal database della 4-4, poi quelle della piattaforma via `CandleFeed`,
     letto ogni secondo ma solo quando una candela è dovuta) e le giornaliere per il regime; `WalletBots` gira nel
     compito `manage` di ogni wallet (ogni secondo): rilegge i bot ogni 15 s (subito dopo un'azione dell'API),
     esegue le candele chiuse, segue il prezzo, paga il funding, scrive il punto dell'ora e salva subito dopo ogni
     candela, riempimento o evento (al più ogni 30 s mentre una posizione si muove);
   - **riavvio:** il bot riparte dallo stato salvato, ripassa le candele perse (controllando le uscite su massimo e
     minimo) e **non piazza un ingresso deciso più di 10 minuti prima** (evento "missed"); le uscite decise in
     ritardo si eseguono comunque. Le candele prima dell'avvio del bot servono solo al riscaldamento;
   - **fermare un bot** (API, senza passkey): stato `stopped`; il motore chiude la posizione paper al prezzo dal
     vivo (motivo `stopped`). Un bot che non può più girare (strategia o mercato spariti, parametri non validi) lo
     ferma il motore con il motivo;
   - **API** `/tenants/:id/agents/bots` (elenco con strategie e wallet liberi, avvio in paper, dettaglio con curva,
     operazioni ed eventi, stop). Finché le strategie sono bozze (la pubblicazione è la 4-8) **si avviano solo nei
     workspace dell'operatore**; gli altri vedono il catalogo vuoto. Nella pagina **Admin → Strategies → Paper
     bots** l'operatore avvia, segue e ferma i bot; la scheda Bots degli utenti resta la 4-9;
   - un bot paper **non blocca** gli ordini manuali del wallet (non tocca il conto): il blocco vale per i bot live
     (4-7). La pausa di Agents ferma anche i bot paper dalla 4-7;
   - i mercati di `STRATEGY_MARKETS` del worker ora vengono dal catalogo (BTC sempre, per il regime);
   - **limiti noti:** dopo un fermo del motore più lungo di ~40 giorni (oltre le candele tenute in memoria) gli
     indicatori ripartono con un buco; le ore di funding perse mentre il motore era fermo si maturano sulla
     posizione e sul prezzo del momento della ripresa (al più 24 ore).
   Il piano di partenza:
   - Tabelle del tenant con RLS forzata: `bots` (wallet, strategia e versione fissa, parametri, budget, stato
     `paper` / `live` / `paused` / `stopped`, motivo) e `bot_state` (stato salvato del passo, dopo ogni passo che
     produce intenti e a intervalli). Un vincolo impedisce due bot attivi sullo stesso wallet.
   - Il motore carica i bot dei wallet che ha in lease, li sveglia a ogni candela chiusa, passa gli intenti al risk
     engine e poi all'**esecutore paper** (fill simulati sui prezzi veri, con gli stessi costi del backtest).
   - Dopo un riavvio: stato salvato, candele mancanti, poi operatività (ADR 0042).
   - **Contabilità per bot:** realizzato (costo medio) + non realizzato al mark − commissioni ± funding; un punto
     del capitale ogni ora per la curva.
7. **4-7 — Bot live.** ✅ Fatto il 2026-12-17 (4-7a libri, mandato, avvisi e tabelle, 4-7b motore, 4-7c API e
   pagina Admin), con queste convenzioni:
   - **libri dai fill della piattaforma:** il wallet è del solo bot sul suo mercato, quindi i libri si ricostruiscono
     a ogni lettura (ogni 5 s, e subito alla chiusura di una candela) da tutti i fill del wallet su quel mercato
     dall'avvio del bot, più il funding (`marketTrips` di core: giri chiusi e giro aperto). Capitale = budget + netto
     dei giri chiusi + giro aperto al mark (commissioni e funding compresi). Le operazioni chiuse prendono il motivo
     dall'ordine che le ha chiuse: chiusura del bot (uscita, inversione, stop), stop e take profit nativi, uscite del
     motore (trailing, pareggio, tempo), Flatten, guardia, liquidazione; un ordine non del bot è `manual`;
   - **ordini:** l'ingresso va al gestore degli ordini di Agents 3 con `origin = 'bot'`, `bot_id` e il mandato del
     bot, insieme al suo stop nativo; le uscite gestite (trailing) aspettano l'ingresso come quelle dell'utente. Il
     trailing che la strategia sposta a ogni candela si scrive nella memoria dell'uscita (`engine_state.distance`):
     l'ordine resta com'era scritto. Una chiusura è un ordine a mercato reduce-only al mark con 100 bps di slippage,
     rimandato ogni 10 s finché la posizione non è chiusa (al più 4 volte, poi errore con avviso). In
     un'**inversione** l'ingresso opposto aspetta che la posizione sia chiusa (al più 10 minuti, poi "missed");
   - **limiti:** il risk engine usa i limiti del bot ridotti a quelli della piattaforma (500 USDC a ordine, 2000 di
     esposizione, leva 20): il bot rifiuta prima del signer. I limiti di perdita fermano solo le aperture, con
     l'avviso una volta al giorno;
   - **mandato** (scelta 5, `trade_mandates.bot_id`): un mandato `orders` come quelli manuali, quindi **nessun
     cambiamento al signer**. Fascia ±50% dal prezzo letto al momento (senza cache), lati dalla strategia, leva
     della strategia, un ordine = budget × leva, totale = 30 volte, 30 giorni. Il motore conta il "consumato" come
     somma degli ingressi inviati (prezzo limite × quantità, come il signer). Il bot **smette di aprire** solo
     quando il mandato non copre l'ingresso (scaduto, fuori fascia, totale esaurito); a 7 giorni dalla scadenza, o
     con meno di un ingresso rimasto nel totale, arriva solo l'**avviso di rinnovo** (una volta all'ora al più);
   - **avvio live** (passkey): wallet attivo e non in pausa, trading abilitato, nessun Flatten in corso, **nessuna
     posizione sul mercato** e fondi sulla piattaforma (perp + USDC spot) almeno pari al budget; bot, mandato,
     evento, audit e avviso nella stessa transazione;
   - **pausa** (senza passkey), **ripresa** (passkey: un mandato nuovo attorno al prezzo di adesso, il vecchio
     revocato), **rinnovo del mandato** (passkey). **Kill switch** (`POST …/stop` con `closePosition`): stato
     `stopped`, mandato revocato, e il motore annulla gli ingressi del bot e, se chiesto, tutti i suoi ordini e
     chiude la posizione a mercato; senza chiusura la posizione resta con le sue uscite. Il motore lo chiude del
     tutto (`finished`) quando ha finito, o dopo 3 minuti con un avviso d'errore;
   - **ordini manuali:** con un bot live attivo (anche in pausa) il wallet rifiuta gli ordini che aprono rischio
     (`BOT_ACTIVE`); Close e Protect sul mercato del bot, l'annullamento di un suo ordine e Flatten lo mettono in
     pausa nella stessa transazione, e non riparte da solo. La pausa di Agents o del wallet mette in pausa i bot
     (anche paper) senza avviso proprio; un Flatten anche dal motore, con l'avviso;
   - **riconciliazione:** se la posizione della piattaforma sul mercato differisce da quella dei fill del bot per
     più di 2 minuti, il bot va in pausa con l'avviso (`unknown-position`);
   - **avvisi** (`agents.bot`, solo per i bot live): avviato, fermato, in pausa, ripreso, errore, limite di perdita,
     mandato da rinnovare, posizione sconosciuta (dalla 4-8 anche la strategia ritirata);
   - **pagina Admin → Strategies → Bots:** modalità paper o live all'avvio, pausa, ripresa, rinnovo e stop con la
     scelta sulla posizione; il mandato in vigore sotto il bot;
   - **limiti noti:** il "consumato" del mandato è una stima del motore dagli ordini inviati: può scostarsi di poco
     da quello del signer, che resta l'unico a decidere; un bot con più di un ingresso nello stesso giro non esiste
     ancora (le strategie ne hanno uno), e i libri lo darebbero come un solo giro.
   Il piano di partenza:
   - Avvio live con la passkey: scrive bot e mandato (scelta 5) nella stessa transazione; il motore usa il gestore
     degli ordini di Agents 3, con `trade_orders.origin = 'bot'` e l'id del bot su ordini e fill.
   - Il risk engine aggiunge i limiti del bot (perdita del giorno e totale, esposizione, budget) a quelli di oggi.
   - **Kill switch per bot:** ferma il bot e, a scelta dell'utente, chiude la posizione o la lascia con le sue
     uscite. Pausa e ripresa (la ripresa chiede la passkey, ADR 0039). "Pause all" e Flatten di Agents fermano anche
     i bot.
   - **Avvisi:** bot avviato e fermato, errore, limite di perdita raggiunto, kill switch, mandato da rinnovare
     (fascia di prezzo, totale, scadenza), strategia ritirata.
   - Riconciliazione: una posizione sul mercato del bot che il bot non conosce lo mette in pausa con l'avviso.
8. **4-8 — Catalogo e ciclo di vita.** ✅ Fatto il 2026-12-23, con queste convenzioni:
   - **si avanza di uno stato alla volta**, con un clic dell'operatore, e non si torna indietro: una correzione è una
     versione nuova. Le regole sono pure, in `packages/strategies/src/lifecycle`:

     | Passaggio | Cosa serve |
     | --- | --- |
     | `draft` → `backtest` | niente |
     | `backtest` → `paper` | un backtest completato su ogni mercato della strategia |
     | `paper` → `live` | un bot in paper dell'operatore da 7 giorni; non `paperOnly` (nessuna operazione chiusa: solo un avviso) |
     | `live` → `published` | un bot live da 7 giorni, almeno un'operazione live chiusa, passkey |
     | qualunque → `retired` | niente, neanche la passkey (riduce il rischio); definitivo |

   - **cosa si può avviare:** in `draft` e `backtest` solo backtest; in `paper` bot in paper e in `live` anche live, solo
     nei workspace dell'operatore; in `published` paper e live per tutti; in `retired` niente, backtest compresi;
   - **`paperOnly`** si ferma a `paper`: mai live, mai pubblicata, solo nei workspace dell'operatore. Per andare oltre
     serve una versione nuova senza il flag;
   - **definizione congelata da `paper` in poi:** la tabella ne tiene una copia. Se il file nel repository cambia, avvii e
     passaggi di quella versione si bloccano con l'avviso "Definition changed";
   - la tabella è globale (scritta solo da funzioni del ruolo `defigents_strategist`); all'avvio l'API vi registra le
     versioni del repository, quelle nuove come `draft`. Le tre di oggi partono da `paper`;
   - **risultati** su tutti i bot dell'operatore, fermi compresi; si salvano nel catalogo a ogni passaggio e con "Update
     results" (la 4-9 leggerà quelli salvati);
   - **ritiro:** i bot attivi vanno avanti, e pausa, ripresa e rinnovo del mandato restano possibili. Il motore scrive
     una volta l'evento `retired` in ogni bot; su Telegram solo per i bot live;
   - **Bot lab:** la scheda Strategies mostra stato, risultati, cosa manca al passaggio successivo e i pulsanti per
     avanzare e ritirare. La pagina del bot avvisa della versione ritirata o di una più nuova; "Switch to version N" ferma
     il bot e apre "New bot" già compilato (il live chiede la passkey e la posizione chiusa). Mai in automatico.
   Il piano di partenza:
   - `strategy_versions` (globale): strategia, versione, stato (`draft`, `backtest`, `paper`, `live`, `published`,
     `retired`), parametri esposti, sintesi dei risultati di backtest, paper e live dell'operatore.
   - Le definizioni stanno nel repository; la pagina operatore pubblica e ritira le versioni e mostra i risultati.
   - Una versione ritirata non si avvia più; i bot attivi ricevono l'avviso e restano sulla loro versione finché
     l'utente non li ferma o passa alla nuova (mai in automatico).
9. **4-9 — Scheda Bots** (schizzi a 390 px prima del codice). ✅ Fatta il 2026-12-23. Convenzioni:
   - **dove:** quinta scheda di Agents (`/agents?tab=bots`), pagina di una strategia (`/agents/strategy?id=…&v=…`) e
     pagina di un bot (`/agents/bot?id=…`), aperte a tutti i membri; chi guarda soltanto non vede i pulsanti. Il Bot lab
     passa a `/agents/lab` (dai vecchi indirizzi c'è il rinvio) e usa gli stessi componenti; dalla sua lista la pagina
     del bot ha `&from=lab`, così "indietro" torna lì;
   - **catalogo** (`GET /tenants/:id/agents/strategies`): le versioni pubblicate, solo l'ultima di ogni strategia;
     nei workspace dell'operatore anche quelle in prova, con "Not published" e l'interruttore "Preview / As users see
     it". Se non c'è niente di pubblicato la scheda spiega le prove in corso;
   - **risultati:** quelli salvati con "Update results" o a un cambio di stato, che ora salva anche le curve (nello
     stesso jsonb, senza migrazioni). Agli utenti arrivano solo percentuali, giorni e numero di operazioni, mai importi,
     budget o wallet dell'operatore. Le versioni salvate prima della 4-9 non hanno curve: "Update results" una volta;
   - **risultato di oggi:** dalla mezzanotte UTC, come il limite di perdita giornaliero, sulla curva oraria (può essere
     indietro di un'ora). Live e paper non si sommano mai, neanche nel Bot lab; la Overview mostra il giorno dei soli
     bot live;
   - **avvio:** il live propone un budget i cui ordini stanno nel tetto della piattaforma (500 USDC a ordine: 160 a 3x)
     e avvisa quando budget × leva lo supera, perché il motore rifiuta quell'ingresso, non lo riduce. Avvisa anche se il
     budget supera i fondi del wallet su Hyperliquid;
   - **stop:** un pannello al posto delle due conferme del browser, dove "Annulla" alla seconda fermava comunque il bot
     lasciando la posizione aperta. Si sceglie se chiudere o lasciare la posizione; "Keep it running" non fa niente;
   - la pagina di un bot live mostra anche i suoi ordini e lo stop più vicino della posizione.
    Dal 2026-12-24 anche in paper lo stop mostrato è quello che scatta per primo (iniziale, trailing o a pareggio),
    calcolato con la stessa funzione del motore (`protectiveStop`), e la pagina dice quando segue il prezzo.
   Il piano di partenza:
   - Catalogo delle strategie pubblicate: cosa fanno in parole, mercato, rischio, risultati (backtest di verifica,
     paper, live dell'operatore) con la curva del capitale.
   - Avvio: wallet (solo quelli liberi), parametri esposti, budget, paper o live, avviso sui rischi, passkey per il
     live.
   - I miei bot: stato, risultato del giorno e totale, curva, posizione e ordini del bot, eventi (anche i rifiuti
     del risk engine in parole), pausa, stop, kill switch, rinnovo del mandato.
   - Overview di Agents: bot attivi e risultato del giorno.
10. **4-10 — Prima strategia curata lungo tutto il ciclo.** Divisa in due il 2026-12-23, per scelta dell'utente:
    - **4-10a — Prove (in corso).** `draft` con i test → backtest con i costi → `paper` sui wallet dell'operatore
      (almeno 7 giorni) → `live` sull'operatore con pochi fondi (almeno 7 giorni). Trend following, Breakout e Support &
      resistance sono in `paper` (le ultime due sono `paperOnly` e si fermano lì). Come seguirle: "Le prove" qui sotto.
    - **4-10b — Pubblicazione (rimandata senza data).** La funzione è pronta e coperta dai test (4-8 e 4-9): "Publish"
      nel Bot lab con la passkey, dopo 7 giorni live e un'operazione chiusa; catalogo e avvio per tutti i workspace;
      "Retire" per toglierla (definitivo). Nessuna strategia si pubblica finché non lo decide l'utente; fino ad allora la scheda
      Bots spiega le prove in corso. Prima di farlo si rivedono le condizioni degli ADR 0040 e 0042 per aprire Agents
      fuori dalla cerchia dell'operatore (parere legale, mandati firmati con la passkey, signer su una macchina a parte).
11. **4-11 — Documenti, deploy e prova.** ✅ Documenti e correzioni fatti il 2026-12-23: README, STATO, ADR 0044
    accettato, CLAUDE.md. Due difetti corretti:
    - **candela persa al riavvio:** ripartendo subito dopo la chiusura di un'ora, un bot con un riscaldamento più lungo
      faceva rileggere la serie dal database, ancora indietro, e la candela appena letta spariva per tutti (successo in
      produzione il 2026-12-23: i sei bot a 1h hanno saltato quella delle 10:00 UTC). Ora le candele già lette restano, e
      una che manca finisce nel log del motore;
    - **wallet eliminabile con bot attivi:** ora si rifiuta (`BOT_ACTIVE`) finché i bot non sono fermi.
    Le schermate della 4-9 con i dati di produzione non sono state riviste (scelta dell'utente del 2026-12-23): i dati
    sono stati controllati in sola lettura.
    La prova dell'utente in **paper** è in corso; quella **live** con pochi dollari, kill switch compreso, **non è fatta**:
    la decide l'utente ("Le prove").

Un commit per blocco, `pnpm check` verde a ogni blocco; push e deploy quando c'è qualcosa da provare in produzione.
Le tabelle nuove seguono le regole di CLAUDE.md (RLS forzata per `bots`, `bot_state` e la curva; ruolo dedicato e
`GLOBAL_TABLES` / `GLOBAL_HYPERTABLES` per `market_candles`, `strategy_runs`, `strategy_versions`).

## Le prove (dal 2026-12-23)
**In paper.** Otto bot dal 2026-12-23 alle 00:48 UTC, 1.000 USDC e rischio high: Trend following su BTC ed ETH, Breakout
e Support & resistance su BTC, ETH e SOL. Dalle 13:45 UTC dello stesso giorno ne restano accesi tre, tutti su BTC: Trend
following (mai fermato), Breakout e Support & resistance (riavviati con la correzione della candela persa); gli altri
li ha fermati l'utente.
- **Ogni settimana:** risultato, operazioni chiuse ed eventi `missed`, rifiutati o d'errore di ogni bot; nel log del
  motore, `bot candles missing`. Gli avvisi Telegram valgono solo per i bot live.
- **Confronto con il backtest** sullo stesso periodo e con lo stesso rischio: dalla riga di comando del worker
  (`backtest -- --strategy … --market … --risk high --from … --to …`), **senza** `--save`. Un backtest breve lanciato
  dal Bot lab si salva sempre e, al successivo "Update results", prenderebbe nel catalogo il posto di quello lungo. Il
  backtest chiude la posizione alla fine del periodo e il paper no: qualche differenza è normale; un numero o un verso
  diverso delle operazioni va capito.
- **Quando giudicare:** Breakout fa circa 7 operazioni al mese per mercato, quindi almeno un mese; Trend following circa
  1,5, quindi diversi mesi.

**Con soldi veri (da decidere).** Possibile dal 2026-12-30 alle 00:48 UTC, se un bot di Trend following resta acceso fino
ad allora. Fino a quel momento avvio con la passkey, ordini e stop del bot sulla piattaforma, rinnovo del mandato e kill
switch sono verificati solo dai test automatici.
1. Bot lab: Trend following a `live` (resta solo per l'operatore).
2. Un bot live con 160 USDC e rischio medium: con la volatilità del 2026-12-23 apre circa 27 USDC e perde circa 1,6 USDC
   allo stop, più i costi. Sotto i 100 USDC l'ingresso può restare sotto il minimo della piattaforma (10 USDC).
3. Subito, senza posizione: pausa, ripresa, "Renew mandate", stop.
4. Riavviato, alla prima posizione: stop che la lascia aperta con le sue uscite; alla successiva, stop che la chiude.
   Possono volerci settimane.

## Lavori rimandati (nessuno blocca la fase)
- Catalogo: Sortino, profit factor, esposizione, commissioni e funding (oggi solo nel dettaglio dei backtest).
- Pagina del bot: "prezzo fuori dalla fascia" e "totale quasi esaurito" del mandato (oggi solo Telegram e log).
- Il tempo in pausa conta nei 7 giorni di prova.
- Fuori dal piano, da decidere: filtro del Log per bot; avviso se si preleva da Hyperliquid con un bot live attivo.

## Strategia più frequente (2026-12-22, bozza)
Il paper bot di trend following non ha operato per giorni: fa circa 1,5 operazioni al mese per mercato. L'utente vuole
un bot più attivo. Scritta la bozza `breakout` v1 (candele da 1h, filtro a 4h, circa 7 operazioni al mese per mercato):
bene nel 2020–2023, male nella verifica del 2026. Metodo e numeri:
[ricerca 06](../research/06-strategia-breakout-1h.md). L'utente ha scelto di provarla **solo in paper**.

Chiesta poi una strategia ancora più veloce: provate undici idee su candele da 15 minuti e 1 ora, **nessuna regge i
costi** ([ricerca 07](../research/07-strategie-veloci.md)), quindi non se ne pubblica nessuna. Per avere più operazioni:
- `breakout` v1 anche su SOL, a parametri invariati (circa 22 operazioni al mese sui tre mercati);
- **più bot in paper insieme** sullo stesso wallet (fino a 20); un solo bot live per wallet, come prima;
- `paperOnly` nella definizione: Breakout non può partire con soldi veri.

Chiesti poi ingressi calcolati su supporti e resistenze e una sezione a parte per provare i bot:
- strategia `support-resistance` v1, **solo in paper**: rottura del punto di svolta più vicino, nel verso del trend a 4h
  ([ricerca 08](../research/08-supporti-e-resistenze.md)); nuovo indicatore `swing-levels`;
- **Bot lab** (`/agents/bots`, dalla 4-9 `/agents/lab`; dal [riordino](riordino-app.md) si chiama **Lab**, con una pagina per prova; solo per l'operatore; dal menu dell'account o dalla Overview di Agents): schede Bots,
  Strategies e Backtests, tolte dalla pagina Admin. "New bot" può avviare in paper un bot su ogni mercato della strategia;
- pagina di ogni bot (`/agents/bots/bot?id=…`, dalla 4-9 `/agents/bot?id=…`): candele con i prezzi a cui entrerebbe, o la posizione con stop e uscita, e
  le operazioni fatte. I prezzi li calcola l'API (`strategyPlan`) dalla memoria della strategia e dal prezzo di adesso:
  servono solo a chi guarda, il bot decide sempre alla chiusura della candela.

## Decisioni prese (2026-12-17)
- **Backup del database:** sul VPS, scaricabili dalla pagina Admin (blocco 4-1). Rischio che resta: un guasto del
  VPS (RAID0) porta via i backup non scaricati.
- **Prima strategia curata: trend following** su BTC o ETH (scelto dall'utente del bot), candele 4h con il filtro
  del trend sul giornaliero, long e short, stop iniziale e trailing in multipli di ATR, rischio fisso per
  operazione. Le altre (mean reversion, breakout, DCA spot, strategie per il ribasso e per i minimi) vengono dopo,
  per fase di mercato.
- **Profondità del backtest:** Hyperliquid più le candele del perp di Binance per gli anni prima.
- **Paper non obbligatorio** per gli utenti.
- **Mandato del bot:** fascia ±50%, totale = 30 giri del budget, scadenza 30 giorni, avviso di rinnovo a 7 giorni.

## Dopo Agents 4
- **Strategie per fase di mercato:** il catalogo cresce con strategie pensate per il ribasso, i minimi, il laterale
  e il rialzo, ognuna con i risultati del backtest per fase.

## Cosa non si potrà verificare
- Che una strategia guadagni in futuro: backtest e paper dicono come si sarebbe comportata, non come andrà. Il
  catalogo lo scrive accanto ai risultati.
- Il live per settimane prima della pubblicazione richiede tempo reale: le prove (4-10a) durano almeno due settimane
  di calendario.
- Il comportamento sulla mainnet in condizioni estreme (come in Agents 3): stop nativo sempre presente e limiti di
  perdita prudenti.
- Le candele di Binance e quelle di Hyperliquid differiscono di poco (base tra le due piattaforme): il backtest lo
  dichiara, e il periodo che le due coprono insieme si confronta.

## Ancora aperto da Agents 3
- Prova dal vivo di un limit o di uno stop loss su uno swap fino all'esecuzione, del prelievo da Hyperliquid e
  degli swap su Solana.
