# Smart Money 2 — capire come si muovono — piano breve

- **Stato:** confermato dall'utente il 2026-12-06: prima il feed a storie, poi il posizionamento, poi il contesto
  di mercato; copy simulato dopo il test in avanti del 19/12; news più avanti con l'agente (studio airdrop e Radar).
  Preferenza: altri dati gratuiti utili sono benvenuti. Decisioni in
  [ADR 0033](../adr/0033-smart-money-storie-posizionamento-contesto.md).
- **Perché:** dopo SM-1 (piano [fase-smart-money](fase-smart-money.md)) la sezione mostra molti dati ma il feed è
  una lista di transazioni: dice cosa è successo, non cosa significa. L'utente vuole capire **dove va la smart
  money** e **se conviene seguirla**.
- **Budget:** zero. Tutte le fonti sotto sono pubbliche e senza chiave, provate dal VPS il 2026-12-06.

## Blocchi
1. **SM-2a — Il feed come racconto.** *Fatto il 2026-12-06* (provato su una copia locale delle mosse vere di un
   trader seguito in produzione: le soglie sono state corrette, vedi ADR 0033).
   - In `core`, funzioni pure: le mosse di un trader su una coin vicine nel tempo (entro 4 ore) diventano una
     **storia** — aperto, aumentato, ridotto, chiuso, girato, aperto e chiuso — con valore, prezzo medio,
     risultato realizzato, variazione della posizione e peso sul conto. Gli swap EVM dello stesso hash diventano
     una storia "scambiato X per Y".
   - **Importanza:** sono importanti aperture, chiusure, giri e swap sopra l'1% del conto (o 50.000 $), e gli
     aumenti o le riduzioni oltre il 25% della posizione o del conto; invii e ricezioni mai. Il resto si vede con
     un interruttore.
   - **Riassunto delle ultime 24 ore:** per coin, quanti trader hanno aumentato o ridotto l'esposizione e di quanto
     (long in più e short in più si sommano col segno), le coin più mosse, chi ha aperto o chiuso di più.
   - Per le posizioni ancora aperte, come è andata da allora (prezzo di adesso dalle posizioni lette).
   - API `GET /smart-money/stories` (storie per pagina di giorni + riassunto); il feed mostra le storie, le
     transazioni restano a un tocco ("Tutte le transazioni").
2. **SM-2b — Posizionamento.** *Fatto il 2026-12-06* (dettagli nell'ADR 0033, punto 4: storico solo per i
   migliori candidati, i seguiti al volo).
   - Per ogni coin: quanti seguiti e quanti dei migliori candidati analizzati sono long o short, esposizione netta,
     variazione a 24 ore e 7 giorni. Le posizioni dei migliori candidati (fino a 100) si leggono da Hyperliquid
     ogni 15 minuti (peso 2 a lettura: ~13 al minuto) e si salvano in una serie oraria.
   - Vista "Posizionamento" nella sezione e posizionamento della coin nella pagina della coin.
3. **SM-2c — Contesto di mercato.** *Fatto il 2026-12-06* (decisioni in
   [ADR 0034](../adr/0034-contesto-di-mercato.md): una serie unica `market_metrics`; la Fed da Polymarket si
   vede solo dal VPS). Una scheda "Market" con dati pubblici, salvati in serie:
   - **Hyperliquid** (`metaAndAssetCtxs`, `predictedFundings`): prezzo, funding, open interest, volume per coin;
     funding a confronto con Binance e Bybit;
   - **Binance Futures** (pubblico): rapporto long/short dei **top trader** e di tutti i conti, open interest
     storico, rapporto acquisti/vendite dei taker;
   - **Bybit**: rapporto long/short dei conti;
   - **Fear & Greed** (alternative.me);
   - **Deribit DVOL**: volatilità implicita di BTC ed ETH (il "VIX" delle crypto);
   - **DefiLlama stablecoin**: offerta totale di stablecoin, cioè soldi che entrano o escono;
   - **Polymarket**: probabilità di mercato sulle decisioni della Fed (taglio dei tassi);
   - un'etichetta del **regime** (rialzo, ribasso, laterale) calcolata da prezzo e tendenza: la ricerca SM-0 ha
     visto che i risultati dei trader dipendono molto da questo.
   - Fuori: ETF (DefiLlama non li dà gratis), CoinGecko (budget già stretto).
4. **SM-2d — Segnali di mercato** (chiesto dall'utente il 2026-12-06: "a + b"). *Fatto il 2026-12-06*: regole in
   `core/market/signals.ts`, tabella `market_signals`, job orario "Market signals", schede "Today" e "Do the signals
   work?" nella scheda Market. Il primo giro sui dati veri ha acceso 16 segnali: la folla di Binance è long oltre il
   70% su tutte e cinque le maggiori, quindi "folla long" scatterà quasi sempre in questa fase; la misura dirà se la
   soglia va alzata o resa relativa (rispetto alla media della coin).
   - **Regole spiegabili in `core`**, una funzione pura sulla lettura del mercato, ognuna con una direzione attesa
     (su o giù) e i numeri che l'hanno fatta scattare:
     - *folla long* (quota dei conti long ≥ 70%: giù) e *folla short* (≤ 35%: su), sulle coin maggiori;
     - *trader migliori contro la folla* (almeno 3 trader migliori, loro long ≤ 40% e folla ≥ 60%: giù; il contrario: su);
     - *funding estremo* su Hyperliquid (≥ +50% all'anno: giù; ≤ −30%: su), sulle 40 coin più scambiate;
     - *open interest e prezzo* (prezzo ±3% e open interest ±5% in un giorno nella stessa direzione per i nuovi long,
       opposta per i nuovi short);
     - *paura o avidità estreme* (Fear & Greed ≤ 20: su; ≥ 80: giù, misurato su BTC);
     - *tendenza* (regime di BTC ed ETH: rialzo su, ribasso giù).
   - **A — Riassunto del giorno** in cima alla scheda Market: due o tre frasi sul contesto (regime, umore, soldi,
     volatilità, Fed) e i segnali attivi adesso, in parole.
   - **B — Misura:** il worker, dopo ogni lettura oraria, salva i segnali attivi in una tabella globale, **uno per
     segnale, coin e giorno** (vince il primo dell'ora, con il prezzo di quel momento). La resa si calcola leggendo:
     prezzo dopo 1, 3 e 7 giorni dalla serie di Hyperliquid; per ogni regola quante volte, quante volte ha
     indovinato la direzione e il rendimento medio nella direzione attesa. I campioni giornalieri si sovrappongono
     (un segnale che dura una settimana conta sette volte): lo si dice accanto ai numeri.
   - Le soglie sono una prima scelta, da rivedere con i risultati; nessun consiglio d'investimento.
5. **SM-2e — Riordino della sezione** (chiesto dall'utente il 2026-12-06: "senza ripetere dati e più intuitiva,
   soprattutto su mobile"). *Fatto il 2026-12-06*: componente `Sheet` (dialog nativo, dal basso sui telefoni),
   schede `overview`, `coins`, `traders` nuove; in Traders anche il modulo "Follow a wallet" e i filtri di Discover
   sono passati in un pannello, le spiegazioni delle lenti dietro la "i". Da cinque schede a quattro, ogni dato in un solo posto:
   - **Overview** (scheda d'apertura): una striscia di tessere sull'umore del mercato (tendenza, Fear & Greed a
     mezzo quadrante, stablecoin, volatilità, Fed) che sostituisce sia "Today" sia "The market today", con i
     dettagli in un pannello al tocco; i **segnali di adesso raggruppati per coin** (i primi quattro, il resto e la
     resa delle regole in un pannello); **trader migliori contro folla** sulle cinque maggiori, con l'avviso ambra
     quando sono su lati opposti; **le ultime 24 ore dei seguiti** (il riepilogo esce dal feed) con le prime tre
     storie e il link al feed.
   - **Feed**: com'era, senza il riepilogo.
   - **Coins**: Positioning e "Most traded perps" in un'unica lista ordinabile (più scambiate, dove si muovono i
     trader migliori, funding estremo, con segnali). Ogni riga: prezzo e variazione, barra long/short dei trader
     migliori, freccia dei segnali. Al tocco un **pannello dal basso** con chi la tiene (e il tasto Follow), trader
     migliori contro folla, funding per piattaforma, open interest, esposizione dei trader migliori in 7 giorni e i
     segnali attivi. "Più affollate" diventa "con segnali": la folla si legge solo sulle cinque maggiori.
   - **Traders**: Discover e Following insieme, con un selettore *Following | Discover* (parte da Following se si
     segue qualcuno).
   - Regole grafiche: verde long o su, rosso short o giù, ambra avviso; pannelli dal basso invece di righe che si
     aprono; numeri corti e spiegazioni dietro un'icona "i"; barra delle schede fissa (lo era già).
   - I vecchi link `?tab=` portano alla scheda nuova (positioning → coins, market → overview, discover e following
     → traders). Nessun cambio di API: la scheda Coins unisce `market` e `positioning` nel browser.
   - Due giri: prima Overview e Coins, poi Traders e la pulizia grafica; screenshot a 390 px a ogni giro.
6. **SM-2f — Ritocchi dopo l'uso** (chiesti dall'utente il 2026-12-06). *Fatto il 2026-12-06*:
   - "Load older" a volte non caricava niente: con "What matters" tre giorni di sole mosse piccole davano una pagina
     vuota. Ora la pagina legge i tre giorni prima della mossa più vecchia successiva, fino a dieci volte, finché
     ha una storia.
   - Feed e wallet seguiti insieme nella scheda **Following**: in alto una striscia con "All", ogni trader seguito
     (valore del conto, PnL a 7 giorni; un tocco mostra solo le sue mosse) e "+" per seguirne un altro; sotto il
     feed. **Discover** torna una scheda sua. Schede: Overview · Following · Discover · Coins.
   - Meno sotto-selezioni: le scelte del feed (Main moves, All moves, Every transaction; fonte; tipo e valore)
     stanno in un solo pulsante con pannello.
   - Coins dice cosa mostra: "Where the best traders bet", per ogni coin "80% short · 12 traders" in parole,
     ordinamento predefinito "Biggest bets" (soldi netti su un lato).
   - Grafico dell'esposizione: area verde sopra lo zero (long) e rossa sotto (short), con la cifra di oggi e di
     una settimana fa in parole.
   - Scatti passando da una scheda all'altra: le schede restano montate una volta aperte e le altre si preparano
     quando la pagina è ferma; l'animazione non ricostruisce più la scheda; i link ai trader nelle liste non fanno
     più il prefetch di Next (decine di richieste quando la lista entra in vista); i formati delle percentuali
     non si ricreano a ogni numero. Misura sulla build di produzione con CPU rallentata 4 volte: prima apertura di
     Discover da circa 2 s a circa 0,4 s, ritorno su una scheda già vista circa 50 ms.
7. **SM-2g — Tocchi persi e meno bottoni** (chiesto dall'utente il 2026-12-06: nell'app installata, dopo un po',
   soprattutto passando da Coins a Following, i tocchi dentro la pagina non aprivano più niente; si cambiava ancora
   scheda e la barra in basso funzionava).
   - I pannelli (`Sheet`) esistono solo mentre sono aperti, in un portale sul `body`: mai dentro una scheda nascosta o
     che scorre di lato, e chiusi prima di sparire. Sui telefoni la pagina dietro non si blocca più con
     `overflow: hidden` (resta solo con il mouse, dove serve contro la rotella): era un sospetto dei tocchi persi.
     La causa esatta non si è potuta riprodurre sul telefono: verifica dell'utente dopo il deploy.
   - **Coins** senza ordinamento: sempre "Biggest bets", con la cifra "Net" sotto il prezzo.
   - **Discover**: le lenti (Steady, Hot this month, Nansen) non sono più una seconda riga orizzontale sotto le
     schede, ma la prima scelta del pannello dei filtri, ognuna con la sua spiegazione; il pulsante porta il nome
     della lente scelta.
8. **SM-2h — Più contesto di mercato** (chiesto dall'utente il 2026-12-06 dopo il confronto con coinperps: sì a
   liquidazioni, OKX, Coinbase premium, opzioni, funding su più piattaforme, vault di Hyperliquid, stablecoin per
   rete; no a Polymarket sulle crypto; "senza appesantire troppo l'app"). **Confermato dall'utente il 2026-12-07.** Fonti provate dal VPS
   il 2026-12-06, tutte pubbliche e senza chiave:
   - **2h-1 — OKX e funding ovunque** (solo REST, una chiamata per fonte dove si può). *Fatto il 2026-12-07*:
     - OKX: open interest di tutti i perp (77 KB), quota dei conti long e acquisti/vendite aggressivi per le coin
       maggiori (rubik), funding delle coin seguite;
     - funding da Binance (`premiumIndex`, tutte le coin), Bybit (`tickers`, anche l'open interest), Bitget, Gate
       (1,3 MB: solo ogni ora), Aster, dYdX e Lighter, sempre portato all'ora come oggi;
     - nel pannello della coin: open interest **totale** (Binance + Bybit + OKX + Hyperliquid) con la quota di
       ciascuna, la barra "OKX accounts" fra le folle, il funding di ogni piattaforma in ordine con la **differenza
       massima** fra due piattaforme (base per il delta neutral della Fase 7).
   - **2h-2 — Coinbase premium e opzioni.** *Fatto il 2026-12-07* (segnali `coinbase-premium` oltre ±0,1% e
     `options-skew` da +8 punti in su, paura, o da −4 in giù, avidità):
     - premium di BTC ed ETH ogni ora: Coinbase BTC-USD contro Binance BTCUSDT corretto per USDT-USD;
     - Deribit (una chiamata per BTC e una per ETH, ~650 KB): rapporto put/call sull'open interest e **skew a
       25 delta** a circa 30 giorni, calcolato in `core` (Black-Scholes sul `mark_iv` delle opzioni);
     - due tessere nella striscia dell'Overview ("US demand", "Options"), con il dettaglio nel pannello.
   - **2h-3 — Liquidazioni.** *Fatto il 2026-12-07* ([ADR 0035](../adr/0035-flussi-sempre-aperti-liquidazioni.md);
     anche OKX via WebSocket invece che REST, Binance sul nuovo indirizzo `/market/ws`, segnali `long-liquidations` e
     `short-liquidations`). Piano di partenza: Binance (`!forceOrder@arr`) e Bybit (`allLiquidation` delle coin seguite) via
     WebSocket in un servizio leggero del worker che si riconnette da solo, OKX via REST ogni 5 minuti; si salvano
     solo i **totali per coin e ora** (long liquidati, short liquidati, in USD) in `market_metrics`. Binance manda
     al massimo una liquidazione al secondo per coin: nei crolli il totale è per difetto, lo si dice. Tessera
     "Liquidations 24h" nell'Overview e riga nel pannello della coin. Hyperliquid non ha un flusso pubblico.
     Un ADR per il primo collegamento sempre aperto del worker.
   - **2h-4 — Vault di Hyperliquid:** la lista dei vault (14 MB, una volta al giorno, tenuti solo i maggiori)
     diventa una lente "Vaults" in Discover con rendimento e cadute come per i trader; un vault si segue come un
     wallet. *Fatto il 2026-12-08* (vault aperti da 100.000 $ di depositi, analizzati per primi; nome, depositi,
     APR e leader nella scheda e nella pagina del trader; note nell'[ADR 0032](../adr/0032-wallet-seguiti-smart-money.md)).
   - **Stablecoin per rete** (DefiLlama, gratis): la variazione a 7 giorni per rete nel dettaglio della tessera
     delle stablecoin. *Fatto il 2026-12-08* (le otto reti maggiori, lette al più due volte al giorno).
   - **Segnali nuovi**, misurati come gli altri e con soglie da rivedere: ondata di liquidazioni dei long (su) o
     degli short (giù), premium di Coinbase forte, skew estremo (paura dei professionisti).
   - Leggerezza: niente schede nuove, solo tessere, righe del pannello e una lente; letture orarie nel job che c'è
     già (le liquidazioni sono l'unico flusso continuo); nel database solo totali orari.
   - **Fuori:** flussi degli ETF (Farside blocca i programmi con Cloudflare; SoSoValue vuole una chiave con
     registrazione), volumi dei perp DEX e ponti di DefiLlama (ora a pagamento), Polymarket sulle crypto (scelta
     dell'utente), Coinglass, CryptoQuant, Glassnode (a pagamento).
9. **Dopo il 19/12 — SM-3: punteggio rivisto e copy simulato** (vecchi SM-2 e SM-3 del primo piano), con i
   risultati del test in avanti.

Ogni blocco si chiude con `pnpm check` verde, screenshot a 390 px e desktop **cliccando dalla barra delle sezioni**
(il link sbagliato di SM-1d si vedeva solo così), un commit e, con l'ok dell'utente, il deploy.

## Fuori
- News e X: con l'agente (studio airdrop e Radar).
- Avvisi (push o Telegram) sulle mosse importanti: con la fase Alert.
