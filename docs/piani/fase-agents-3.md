# Agents 3 — esecuzione sulle piattaforme — piano breve

- **Stato:** fatto il 2026-12-17 (proposto il 2026-12-15).
- **Base:** [ADR 0042](../adr/0042-esecuzione-di-agents.md) (piattaforme, mandati, ordini, motore),
  [ADR 0039](../adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md) (signer e policy),
  [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (Agents, rilascio 3),
  [ADR 0041](../adr/0041-sblocco-del-signer-della-piattaforma.md) (sblocco dell'operatore).
- **Scelte dell'utente del 2026-12-15:** swap previsti da subito per la gestione dello spot; più perp DEX oltre a
  Hyperliquid; chiave di sola operatività nel signer; testnet di Hyperliquid per gli ordini; funding prima dei task
  degli airdrop; avvisi Telegram da iniziare ora.
- **Obiettivo:** dalla pagina di un wallet gestito l'utente apre e chiude posizioni su Hyperliquid con take profit,
  stop e trailing, e fa swap su EVM e Solana con limit e stop. Ogni ordine è tracciato, riconciliato e coperto da un
  mandato; il motore regge riavvii e disconnessioni; gli avvisi arrivano su Telegram. **Niente strategie
  automatiche** in questa fase: arrivano in Agents 4 sopra queste fondamenta.

## Blocchi
1. **3-1 — Avvisi Telegram** (per tutta l'app; [ADR 0043](../adr/0043-avvisi-telegram.md)). ✅ Scritto il
   2026-12-15, da provare in produzione con il bot vero (`TELEGRAM_BOT_TOKEN` e `TELEGRAM_BOT_USERNAME` nel `.env`
   del VPS). Il signer senza risposta per tre minuti è un avviso in più rispetto al piano.
   - Un bot della piattaforma: l'utente lo crea con BotFather, il token va nel `.env` del VPS.
   - Collegamento: "Connect Telegram" nell'account → codice monouso (10 minuti) → link `t.me/<bot>?start=<codice>`
     → la chat si lega all'utente. Scollegamento dall'app o con `/stop`.
   - Ricezione con long polling dal worker: nessun webhook pubblico da proteggere.
   - Avvisi in una coda nel database (outbox): chi produce l'evento scrive una riga nella stessa transazione, il
     worker la manda e la segna. Chiave anti-doppione e pausa minima tra avvisi uguali; limiti di Telegram
     rispettati.
   - Comandi: `/status` (sola lettura), `/pause` ("Pause all" dell'utente), `/help`. Mai sblocchi né avvii.
   - Primi avvisi: per l'operatore signer bloccato dopo un riavvio, job che falliscono di fila, fornitori senza
     quota; per l'utente invio confermato o fallito, wallet in pausa. Gli avvisi di ordini, mandati, riconciliazione
     e liquidazione arrivano con i loro blocchi.
   - Preferenze per categoria (acceso o spento) nella pagina dell'account.
2. **3-2 — Spike di esecuzione** (in `spikes/execution/`, risultati in
   [docs/research/05-esecuzione.md](../research/05-esecuzione.md)). ✅ Fatto il 2026-12-15, tranne il giro con i
   fondi della testnet (servono USDC finti da un conto che ha depositato sulla mainnet). Proposte: Pacifica come
   seconda piattaforma, KyberSwap (più Velora) come aggregatore EVM, Jupiter `/build`; trailing nativo su
   Hyperliquid.
   - **Hyperliquid, sulla testnet:**
     - firma delle azioni (EIP-712 e codifica dell'azione) con le librerie del signer (`@noble`);
     - id cliente dell'ordine, scadenza dell'ordine, take profit e stop nativi legati alla posizione, TWAP,
       cancellazione programmata, se esiste un trailing nativo;
     - autorizzazione di una chiave di sola operatività, quante se ne possono avere, nonce;
     - deposito da Arbitrum e prelievo; faucet della testnet;
     - flussi websocket (prezzi, libro, ordini e fill dell'account), riconnessione, limiti di richiesta;
     - latenze dal VPS.
   - **Swap:**
     - Jupiter: preventivo e istruzioni, e come il signer riconosce destinatario e minimo ricevuto;
     - aggregatori EVM a confronto (1inch, 0x, KyberSwap, Velora, Odos, LI.FI): chiave e limiti gratuiti, reti,
       calldata decodificabile (destinatario, token, importi, minimo), spender da approvare.
   - **Seconda piattaforma perp** (Pacifica, Lighter, Aster, dYdX, Extended…): chiavi di sola operatività, schema di
     firma, testnet, API, punti. Si sceglie con l'utente.
   - **Prezzo di riferimento** per gli ordini sintetici sugli swap (preventivo dell'aggregatore, prezzo di un
     mercato veloce, nostro prezzo).
3. **3-3 — Dominio degli ordini** (`packages/core/src/trading`, solo funzioni pure e test).
   - Strumento (tick, lotto, nozionale minimo, leva massima), intento, ordine e sua macchina a stati, fill, posizione
     ricavata dai fill (decimali esatti), arrotondamento a tick e lotto.
   - Id cliente deterministico, controlli del risk engine come funzioni pure, controllo dei mandati (lo stesso
     controllo, riscritto, starà nel signer).
   - Capacità `VenueAdapter`, `MarketStream` e `SwapRouteProvider` con le loro suite di contract test in
     `@defigents/providers/testing`.
   - ✅ Fatto il 2026-12-15:
     - `instrument`, `order` (macchina a stati, ricerca per id dopo un timeout), `client-id`, `position`, `risk`, `mandate`, `swap` (scelta delle route come in CRYPTO MANAGER), `venue` (porte e flussi);
     - le suite `describeVenueAdapterContract`, `describeSwapRouteContract` e `describeMarketStreamContract`, provate su adapter di prova in memoria.
   - Un ordine non trovato dopo la sua scadenza (`expiresAfter`) è `expired` con motivo `never-arrived`: il nuovo tentativo è un ordine nuovo, con un id nuovo.
   - Rimandati:
     - le azioni di conto (autorizzazione della chiave, deposito, prelievo) nella porta `VenueAdapter`, alla 3-4 e 3-5;
     - gli intenti composti, ad Agents 5.
4. **3-4 — Signer per Hyperliquid.**
   - Chiave di sola operatività: generata nel signer, cifrata come le altre, legata a wallet e piattaforma.
   - Scopi `venue-deposit`, `venue-withdraw`, `venue-agent`, `venue-order`, `venue-cancel`; testnet solo con la
     configurazione di sviluppo.
   - Mandati: tabella `trade_mandates` (tenant, RLS forzata, sola lettura per il signer), consumo dei mandati in
     una tabella del signer (`SIGNER_TABLES`), tetti della piattaforma nella configurazione del signer.
   - Pausa nuova: cancellazioni e reduce-only passano anche in pausa. Aggiornati test e testi di Agents 2.
   - Secondo token per il motore, con i soli scopi che gli spettano.
   - Test: vettori di firma della testnet, azioni rifiutate (mercato fuori dal mandato, leva, tetti, rete
     sbagliata), ordine reduce-only in pausa.
   - ✅ Fatto il 2026-12-15, non ancora in produzione:
     - firma di Hyperliquid nel signer (msgpack, hash dell'azione, EIP-712), senza dipendenze nuove: i vettori
       dell'SDK Python coincidono;
     - rotte `/venues/agent`, `/sign/venue-order`, `/sign/venue-cancel`, `/sign/venue-withdraw`,
       `/sign/venue-deposit`; il signer riscrive l'azione da ciò che ha controllato e **sceglie lui il nonce**
       (`venue_nonces`, un contatore per indirizzo che firma);
     - chiave di sola operatività: generata nel signer, cifrata con la sua "place" (wallet, piattaforma, rete,
       indirizzo), nome `defigents`; il rinnovo crea sempre una chiave nuova e segna la vecchia `replaced`;
       anche il cambio di passphrase la cifra di nuovo;
     - `trade_mandates` (RLS forzata; l'app crea e può solo revocare), `venue_keys`, `venue_nonces` e
       `venue_signatures` del solo signer; un mandato con i mercati illeggibili non copre nulla;
     - tetti nella configurazione (`SIGNER_MAX_ORDER_NOTIONAL`, `SIGNER_MAX_DAILY_NOTIONAL`,
       `SIGNER_MAX_ORDERS_PER_MINUTE`; senza valori 500 USDC, 2.000 USDC al giorno per wallet, 20 al minuto);
     - testnet solo con `SIGNER_VENUE_NETWORK=testnet`, rifiutata in produzione;
     - `SIGNER_ENGINE_TOKEN`: il motore raggiunge solo ordini e cancellazioni (403 `FORBIDDEN` sul resto);
     - pausa nuova: in pausa passano cancellazioni, ordini reduce-only e prelievi verso il wallet stesso; si
       fermano ordini che aprono, leva, depositi, nuove chiavi e invii. Testi dell'interfaccia aggiornati.
   - Cambiato rispetto al piano:
     - **limiti di prezzo per mercato nel mandato** (`maxBuyPrice`, `minSellPrice`) al posto di un solo prezzo
       peggiore: prezzo limite × quantità limita quanto paga un acquisto, ma non quanto regala una vendita a un
       prezzo basso. Una vendita che apre rischio vuole quindi un prezzo minimo. Aggiornato anche `core`;
     - il mandato tiene l'id del mercato della piattaforma (`venueRef`, su Hyperliquid l'indice dell'asset): è ciò
       che il signer confronta con l'azione;
     - trailing stop e TWAP non sono ancora firmabili: si aggiungono quando il giro con i fondi ne avrà confermato
       la forma (3-7);
     - la leva si controlla quando la si cambia (`updateLeverage`): il signer non conosce la leva del conto,
       quindi il motore la imposta prima del primo ordine su un mercato.
5. **3-5 — Conto Hyperliquid del wallet gestito.**
   - Deposito di USDC da Arbitrum, prelievo verso il wallet stesso, autorizzazione della chiave di sola operatività
     al primo uso. Costruisce e invia il worker, come per gli invii; l'API chiede la passkey.
   - Nella pagina del wallet: la card Hyperliquid con saldo, margine, posizioni (lettura già esistente in
     `packages/hyperliquid`).
   - Prova: testnet; poi l'utente con pochi dollari sulla mainnet.
   - ✅ Fatto il 2026-12-15 e in produzione lo stesso giorno; l'utente ha provato il deposito sulla mainnet (il
     prelievo non ancora):
     - porta `VenueAccounts` in `core` con la sua suite di contratto; adapter `HyperliquidVenueAccounts` (lettura del
       conto, invio a `/exchange` di ciò che ha firmato il signer) su mainnet e testnet; fixture registrate sul conto
       HLP e un rifiuto vero della testnet;
     - job `read-venue-account` e `submit-venue-action` sulla coda di Agents: legge e invia il worker, come per gli
       invii;
     - API con la passkey: abilitare il trading (nuova chiave nel signer, approvata con la chiave del wallet),
       deposito (invio di USDC su Arbitrum al bridge, da 5 USDC, solo mainnet), prelievo verso il wallet stesso
       (passa anche in pausa). Lettura del conto per ogni membro;
     - `agent_operations` con i tipi `venue-deposit` e `venue-withdraw` (migrazione 0111); il Log li mostra;
     - web: card "Hyperliquid" nella pagina del wallet (valore del conto, prelevabile, margine, USDC spot,
       posizioni, stato del trading, Deposit e Withdraw);
     - rete unica: `SIGNER_VENUE_NETWORK` la leggono signer e API.
   - Cambiato rispetto al piano: nessuna tabella dei conti; lo stato del trading lo danno signer e piattaforma
     (ADR 0042, note della 3-5).
6. **3-6 — Motore e ordini manuali su Hyperliquid.** Divisa in due blocchi (confermato dall'utente il 2026-12-15):
   **3-6a** motore, tabelle e riconciliazione; **3-6b** API, scheda Trade e avvisi. Niente testnet: procurarsi i
   fondi finti è scomodo, quindi i test di accettazione diventano test automatici con risposte simulate, più la
   prova vera dell'utente in produzione con pochi dollari. Lo spike gira sulla mainnet all'inizio della 3-6.
   - ✅ **3-6a** fatto il 2026-12-15, non ancora in produzione:
     - tabelle `trade_orders` (l'intento non si modifica dopo l'inserimento), `trade_fills`, `trade_positions`,
       `trade_funding`, `trade_events` (solo aggiunte) con RLS, ed `engine_leases` (globale, si scrive solo con
       `app.engine_claim` / `app.engine_release` del ruolo scheduler); migrazioni 0112 e 0113;
     - `core`: riconciliazione pura (ordini aperti e fill contro i nostri ordini; ricerche per id; attività altrui),
       fill con tipo (trade, liquidazione, ADL) e PnL chiuso, funding e azione della leva nella porta `VenueAdapter`;
     - `packages/hyperliquid`: `HyperliquidVenue` (strumenti, azioni d'ordine, cancellazione per cloid, leva, invio,
       ricerca per cloid, ordini aperti, fill, funding, conto) e `HyperliquidMarketStream` (prezzi medi via
       websocket), con fixture registrate su indirizzi pubblici;
     - `apps/engine`: lease per wallet rinnovato ogni 20 s (dura 60 s; si smette di inviare 15 s prima che scada),
       coda seriale per wallet, invio (controlli di rischio, leva, ordine scritto come inviato prima della firma,
       firma del signer col token del motore, esito; senza risposta l'ordine resta `unknown` e lo risolve la
       ricerca per id, mai un secondo invio), cancellazioni chieste dall'utente, riconciliazione ogni 60 s e dopo
       ogni invio o ritorno del websocket, funding ogni 10 minuti finché c'è una posizione; un ordine o un trade
       non nostro mette in pausa il wallet, scrive l'audit e manda l'avviso `agents.trading.foreign`;
     - limiti degli ordini manuali come i tetti del signer (500 per ordine, 2.000 per mercato, leva 20, 20 ordini
       al minuto), fascia di prezzo del 5% dal prezzo medio, prezzo vecchio più di 15 s rifiutato; i limiti di
       perdita valgono per i bot (Agents 4);
     - peso di Hyperliquid diviso per IP: 900 al worker, 300 al motore;
     - deploy: servizio `engine` nel compose (reti `defigents` e `signer`), `SIGNER_ENGINE_TOKEN` generato dal
       deploy e passato anche al signer, che quindi si riavvia una volta e va sbloccato.
   - ✅ Spike sulla mainnet fatto il 2026-12-16 ([ricerca 05](../research/05-esecuzione.md)): take profit e stop
     agganciati tengono il loro cloid; la chiave di sola operatività non preleva né trasferisce; `scheduleCancel`
     non è disponibile (serve 1 milione di volume); lo stesso cloid mandato due volte fa due ordini. Le risposte
     registrate sono le fixture della suite di contratto di `HyperliquidVenue`.
   - ✅ **3-6b** fatto il 2026-12-16, in produzione lo stesso giorno (3-6a, spike e 3-6b insieme):
     - `core`: `buildTicket` (quantità arrotondata al lotto, prezzo limite valido per la piattaforma oppure prezzo
       peggiore del market a 1% dal mark, take profit e stop come trigger reduce-only con il 5% di margine) e
       `ticketMandate` (mandato monouso: un mercato, un lato, prezzo peggiore e valore dell'ordine);
     - porta `VenueAdapter.marks()` e job del worker `read-venue-markets` (strumenti e mark di Hyperliquid);
     - API: mercati, ordini del wallet, nuovo ordine (passkey; mandato monouso di 10 minuti scritto nella stessa
       transazione degli ordini, dell'audit e dell'avviso), chiusura di una posizione con un market reduce-only e
       cancellazione (senza passkey, anche in pausa: riducono il rischio); il motore lo sveglia un messaggio su
       Valkey (`engine:orders`), e senza lo trova da sé;
     - avviso `agents.trading.order` a ogni ordine nuovo con il suo mandato ("se non sei stato tu, metti in pausa");
     - web: "Trade" nella card Hyperliquid (mercato, long o short, quantità in USDC o nella moneta, market o
       limit, post-only, leva, take profit e stop, riepilogo con prezzo peggiore, valore e margine), ordini aperti
       con Cancel e ultimi ordini chiusi, posizioni con Close e distanza dalla liquidazione; gli ordini si
       rileggono ogni 4 s finché ce n'è uno vivo;
     - guida ai fondi nella card: con il conto vuoto dice di depositare USDC da Arbitrum, con un po' di ETH su
       Arbitrum per il gas, e che Hyperliquid abilita il trading solo su un conto con fondi.
   - Cambiato rispetto al piano: gli ordini restano nella card Hyperliquid e non nella scheda Log (il Log mostra
     invii, depositi e prelievi); l'avviso è per ordine (ogni ordine manuale ha il suo mandato).
   - Test di accettazione (automatici, con risposte simulate): ordine eseguito a metà; motore ucciso durante
     l'invio e riavviato senza ordini doppi; websocket staccato e ripreso con lo stato giusto; riconciliazione che
     trova un ordine aperto fuori dall'app. Fatti nella 3-6a (`apps/engine/test`).
   - **Guidare l'utente sui fondi che servono** (richiesta dell'utente del 2026-12-15): prima di un'azione, dire
     cosa manca e su quale chain. Per Hyperliquid servono USDC su Arbitrum e un po' di ETH su Arbitrum per il gas
     del deposito; lo stesso vale per ogni chain usata (la moneta nativa per le fee, oltre al token da muovere).
     Fatto per Hyperliquid nella 3-6b; da riprendere negli swap (3-8) e nei task degli airdrop (Agents 6).
7. **3-7 — Ordini gestiti dal motore.** Divisa in due blocchi (confermato dall'utente il 2026-12-16): **3-7a**
   uscite gestite, **3-7b** emergenze.
   - Scelte confermate dall'utente il 2026-12-16:
     - il trailing si sposta di almeno lo 0,2% e al più una volta ogni 30 secondi: ogni spostamento costa due azioni
       del budget per indirizzo di Hyperliquid (10.000 iniziali, più una per USDC scambiato);
     - liquidazione (3-7b): avviso al 10% di distanza, riduzione automatica del 25% della posizione al 5%, al più
       una volta ogni 2 minuti; attiva di base, soglie modificabili per wallet;
     - "Flatten" (3-7b) di tutto Agents mette anche in pausa Agents; quello del singolo wallet no; nessuno dei due
       chiede la passkey;
     - obiettivi di latenza: sotto 1 secondo al 95° percentile dall'invio alla risposta della piattaforma (dal VPS
       circa 0,3 s per azione nello spike), sotto 2 secondi dal trigger all'invio per gli ordini del motore.
   - ✅ **3-7a** fatto il 2026-12-16, in produzione dallo stesso giorno; provato dall'utente sulla mainnet lo
     stesso giorno (long BTC, due take profit, stop aggiunto con Protect, break-even all'1%: tutto come previsto,
     controllato nel database di produzione):
     - `core`: tipi d'ordine `trailing` (distanza in punti base o in USDC, prezzo di partenza facoltativo),
       `breakeven` (dopo un guadagno, stop all'entrata più lo 0,1% per le commissioni) e `time-exit`; logica pura
       `manageExit` (quando piazzare o spostare lo stop, quando chiudere), `dependencyOf` (un ordine che aspetta
       la sua entrata), `withCarrierFills` e `orphanedExits` (OCO per qualunque piattaforma);
     - biglietto: take profit fino a 4 scalini (quote intere che fanno 100; l'ultimo prende il resto), uscite
       gestite, e `protectPosition` per aggiungere uscite a una posizione già aperta;
     - tabella `trade_orders`: `managed_by` (l'entrata che un'uscita aspetta, o l'uscita gestita a cui appartiene
       uno stop piazzato dal motore), `engine_state` (memoria del trailing), `triggered_at` e `answered_at` per le
       latenze (migrazioni 0114 e 0115);
     - motore: `ExitManager` ogni secondo (lettura del database solo se il wallet ha uscite gestite, sennò ogni
       5 s); lo stop nuovo va sulla piattaforma prima, il vecchio si cancella solo quando il nuovo è aperto; il
       sender manda da soli gli scalini e gli stop quando la loro entrata è eseguita, e li cancella se l'entrata non
       si è eseguita; la riconciliazione chiude le uscite di una posizione che non c'è più;
     - API: uscite nel nuovo ordine e `POST …/positions/protect` (senza passkey, anche in pausa: riducono il
       rischio); la vista degli ordini dà dove sta lo stop del trailing e le latenze, e nasconde gli stop
       sostituiti; Cancel su un'entrata cancella anche ciò che la aspetta;
     - web: take profit a scalini, stop, "Trailing stop, break-even, closing time" nel Trade; "Protect" accanto a
       Close su ogni posizione; nella lista ordini le uscite gestite con lo stop attuale e i tempi dell'ultimo
       stop ("triggered → sent", "answered in").
   - Cambiato rispetto al piano:
     - lo stop nativo "sotto" è lo stop che l'utente mette nel biglietto: il trailing e il break-even piazzano uno
       stop loro in più, senza toccarlo;
     - con più di un take profit, gli scalini partono dopo l'esecuzione dell'entrata (non si sa se Hyperliquid
       accetta più figli `normalTpsl`); un take profit solo resta agganciato all'entrata come prima;
     - le latenze si vedono nella lista ordini della card, non nel Log.
   - ✅ **3-7b** fatto il 2026-12-16, in produzione lo stesso giorno insieme alla 3-7c:
     - `core`: `emergency.ts` (distanza dalla liquidazione in punti base, `guardStep` che dice se avvisare o
       ridurre, dimensione della riduzione con il minimo della piattaforma, chiusura reduce-only con slippage,
       controllo e confronto delle soglie); avvisi `agents.trading.flatten` e `agents.trading.liquidation`;
     - tabelle `trade_flattens` (richieste di Flatten, una aperta per wallet e piattaforma) e `liquidation_guards`
       (soglie per wallet), colonna `trade_orders.origin`; migrazioni 0116 e 0117;
     - motore: `Flattener` prima di ogni giro d'invio (cancella tutto, chiude ogni posizione con un market
       reduce-only al 3%, ripete dopo 10 s quello che resta, si arrende dopo 3 minuti o 12 chiusure e dice
       perché); `LiquidationGuardian` ogni 2 s accanto alle uscite gestite (un errore delle une non ferma l'altra);
     - API: `POST …/hyperliquid/flatten` e `POST /agents/flatten` (Flatten all: pausa e poi chiusura) senza
       passkey; `GET`/`PUT …/hyperliquid/guard` (passkey solo per proteggere meno); ordini nuovi rifiutati durante
       un Flatten; la lista ordini dice da dove viene un ordine e lo stato dell'ultimo Flatten;
     - web: Flatten nella card Hyperliquid (due tocchi) con lo stato sopra le posizioni, riga e scheda della
       guardia, posizioni in giallo sotto la soglia d'avviso del wallet, badge "Flatten" e "Liquidation guard"
       negli ordini; Flatten all accanto a Pause all nell'Overview.
   - Cambiato rispetto al piano: niente.
   - Da provare in produzione: un Flatten con una posizione piccola; la guardia si vede solo con una posizione
     vicina alla liquidazione (leva alta su pochi dollari).
   - ✅ **3-7c** fatto il 2026-12-16 e in produzione lo stesso giorno, nato dalla prova della 3-7a (deciso con
     l'utente):
     - **Spot ↔ Perp**: un invio normale su Hyperliquid arriva sul saldo spot, gli ordini usano solo il perp.
       Signer: `usdClassTransfer` firmato dalla chiave del wallet (scopo `venue-transfer`, migrazione 0118),
       senza passkey e anche in pausa, perché i fondi non lasciano il conto; API
       `POST …/hyperliquid/class-transfers`; web: pulsante "Spot ↔ Perp" e avviso quando c'è USDC fermo sullo
       spot;
     - **take profit a scalini subito**: nella prova partivano 3 e 4,5 s dopo l'esecuzione dell'entrata (il sender
       aspettava il giro dei 5 s e li mandava uno per volta). Ora la riconciliazione che vede l'entrata eseguita
       chiede subito un giro d'invio, e gli scalini della stessa entrata partono insieme in un'azione sola;
     - **rifiuti del risk engine in parole** (`riskRefusalText`): "leverage" diventa "the account has not enough
       margin for this order: make it smaller or add funds". La dimensione massima nel biglietto arriva con il
       blocco dell'interfaccia.
   - Da provare in produzione: spostare gli USDC dello spot sul perp; un ordine con due take profit (gli scalini
     devono comparire subito dopo l'entrata).
8. **3-8 — Swap manuali.**
   - Adapter Jupiter e dell'aggregatore EVM scelto; scelta della route pura in `core`.
   - Signer: scopi `swap` e `approve` (importo esatto) con il decodificatore di ogni router.
   - Web: "Swap" nella pagina del wallet (preventivo, slippage, minimo ricevuto, fee, passkey).
   - Costruisce, simula e trasmette il worker, come per gli invii; un invio alla volta per wallet e rete.
   - Scelte dell'utente del 2026-12-16:
     - **gli swap li esegue il motore**, anche quelli manuali: l'API scrive l'ordine di swap e il suo mandato
       monouso (passkey), il motore fa approve → attesa della conferma → preventivo nuovo → firma → invio
       tramite il worker. Un solo esecutore per la 3-8 e la 3-9;
     - **tetti in dollari anche sugli swap**: il signer legge in sola lettura `latest_prices` e i decimali di
       `assets` (le scrive solo il worker) e applica gli stessi tetti dei perp (500 per swap, 2.000 al giorno per
       wallet, insieme ai perp). Serve almeno un lato con un prezzo noto, altrimenti rifiuta;
     - **tutte le reti**: Solana (Jupiter) e ogni rete EVM del catalogo servita da KyberSwap o Velora;
     - divisa in **3-8a** route e signer, **3-8b** esecuzione (tabelle, motore, worker, API, avvisi), **3-8c**
       scheda Swap nel web; push e deploy dopo la 3-8c.
   - Il mandato di uno swap dice rete, asset venduto e comprato, quanto vendere al massimo e quanto ricevere
     almeno per quella quantità (in unità base, proporzionale): il signer confronta tutto con numeri interi, senza
     decimali né prezzi.
   - ✅ **3-8a** (2026-12-16, non ancora in produzione): pacchetto `adapters-swaps` (Jupiter, KyberSwap, Velora con
     fixture registrate e contract test), `BuiltSwap` in `core`, signer con `/sign/swap` e `/sign/approve`
     (decodificatori dei router, mandati di swap, tetti in dollari dai prezzi del DB), migrazioni 0119–0120.
   - ✅ **3-8b** (2026-12-16, non ancora in produzione): tabella `swap_orders` (migrazioni 0121–0122), capacità
     `ChainCallProvider` (chiamate a contratto su EVM e Solana, con tabelle di lookup), job del worker
     `quote-swap`, `prepare-swap` e `chain-transaction-status`, esecutore degli swap nel motore (accanto al lavoro
     della venue, senza fermarlo), API (preventivo, swap con passkey e mandato monouso, elenco, annullo) e avvisi
     `agents.trading.swap` (piazzato, confermato, fallito, scaduto).
   - ✅ **3-8c** (2026-12-16, non ancora in produzione): pulsante **Swap** accanto a Send e Receive nella pagina del
     wallet, foglio a due riquadri (*You pay* / *You receive*, slippage 0,3/0,5/1%, Review con tasso, minimo,
     route, fee di rete, approve, valore contro il tetto, età del preventivo e Refresh; un preventivo di più di
     30 secondi si rilegge prima di firmare), "Swap with passkey"; scheda **Swaps** con stato, motivo,
     transazioni e Cancel finché non è partito. Si compra solo da una lista curata per rete (`SWAP_CHAINS` in
     `core`, simboli e decimali letti sulla chain) o fra i token già posseduti sulla rete: mai un indirizzo
     incollato. API `GET /agents/swaps/tokens` (token, prezzi, loghi e nomi delle reti).
   - Gnosis tolta dalle reti lette (2026-12-16, su richiesta dell'utente: gli unici errori in produzione, rete
     non usata): resta nel catalogo solo per mappare prezzi e rendimenti, migrazione 0123 la spegne.
9. **3-9 — Ordini sintetici sugli swap.**
   - Limit, stop, take profit e trailing sullo spot dei wallet gestiti: li tiene il motore e li esegue con uno swap
     dentro il mandato (prezzo peggiore fissato dall'utente).
   - Avviso a ogni ordine scattato o non riuscito (slippage oltre il limite: non si esegue, si avvisa).
   - Scelte dell'utente del 2026-12-16:
     - **prezzo**: il mid di Hyperliquid per i token con un perp (stream già aperto dal motore, solo mainnet),
       altrimenti un preventivo dell'aggregatore ogni 30 secondi;
     - **qualsiasi coppia**, con il prezzo come rapporto (altro token per token prezzato);
     - **tipi**: limit buy, limit sell (take profit) e stop loss; niente trailing sugli swap;
     - **oltre il prezzo peggiore resta armato**: non si esegue, si avvisa una volta e si riprova finché non
       scade.
   - ✅ **3-9a** (2026-12-16, non ancora in produzione): dominio in `core` (`swap-trigger.ts`: soglia raggiunta,
     prezzo di uno swap, importo al prezzo, margine fra soglia e prezzo peggiore, riferimento HL dei token
     curati), ordini in `swap_orders` con stato `armed` e colonne di soglia, prezzo peggiore, scatto e mancato
     (migrazioni 0124–0125), motore che osserva gli ordini armati e li esegue nello stesso giro, API
     `POST /swaps/orders` (passkey, mandato con il minimo al prezzo peggiore, scadenza 1–30 giorni, al massimo 20
     armati per wallet, stessi tetti in dollari) e avvisi "nuovo ordine", "raggiunto", "raggiunto ma non
     eseguito".
   - ✅ **3-9b** (2026-12-16, non ancora in produzione): nel foglio Swap la scelta **Now / Limit / Stop loss**; per
     un ordine si scrive il prezzo (con il prezzo attuale e "Use"), si sceglie lo slippage che fissa il prezzo
     peggiore (0,3 / 0,5 / 1% per un limit; 1 / 3 / 5% per uno stop loss, 3% di base, così in un calo veloce
     vende comunque: scelta dell'utente del 2026-12-16) e quanto aspetta (1, 7 o 30 giorni), Review riassume ordine, soglia, prezzo peggiore, minimo e
     attesa prima della passkey; avviso se la soglia è già raggiunta. "Limit" diventa limit buy quando si vende
     una stablecoin per un token, limit sell negli altri casi. La scheda Swaps mostra tipo, condizione, prezzo
     peggiore, scadenza, prezzo di scatto e i tentativi mancati; si rilegge ogni 30 secondi se ci sono solo
     ordini armati.
10. **3-10 — Interfaccia di trading** (deciso con l'utente il 2026-12-16, dopo gli swap così si disegna una volta
    sola con perp e spot insieme). Bozze a 390 px da confermare prima del codice.
    - Scelte dell'utente del 2026-12-16 (bozze): **due sezioni Spot | Perp** sotto il grafico del valore (Spot =
      Holdings, Activity, Sends, Swaps; Perp = conto Hyperliquid con Trade e Flatten in testa, guardia,
      posizioni, ordini); **card della posizione da perp DEX** (dimensione e valore, entrata → prezzo attuale,
      PnL in $ e in % sul margine, barra della distanza dalla liquidazione, TP e SL collegati con il loro PnL,
      chi l'ha aperta); **grafico del prezzo a linee** nel biglietto (1h / 1d, linee di entrata, TP, stop e
      liquidazione; candele da Hyperliquid con un adapter nuovo).
    - Sezione Perp separata da Spot/Swap nella pagina del wallet; Flatten e guardia nella sua intestazione.
    - Posizione come sui perp DEX: dimensione, entrata, prezzo attuale, PnL in $ e %, distanza dalla
      liquidazione, TP/SL collegati, chi l'ha aperta (utente, bot, guardia).
    - Biglietto: PnL previsto per ogni take profit e per lo stop, rapporto rischio/rendimento, dimensione massima
      con il margine disponibile; forse un grafico del prezzo con entrata, TP e SL. Niente libro ordini.
    - Le statistiche dei bot restano nella scheda Bots di Agents 4.
    - ✅ **3-10a** (2026-12-16, non ancora in produzione): selettore **Spot | Perp** sotto il grafico del valore (la
      scelta resta nel browser; senza indirizzo EVM solo Spot); sezione Perp con valore del conto e PnL aperto,
      libero, margine e spot, guardia, **Trade** e **Flatten** in testa; una card per posizione (dimensione e valore,
      entrata → prezzo attuale, PnL in $ e % sul margine come il ROE di Hyperliquid, barra della distanza dalla
      liquidazione, TP/SL/trailing/pareggio/chiusura collegati con il PnL al loro prezzo, "Opened by you"
      dall'ultima entrata eseguita), Protect e Close; ordini su due righe; prezzi senza centesimi (`formatPrice`).
    - ✅ **3-10b** (2026-12-16, non ancora in produzione): biglietto con PnL di ogni TP e dello stop dal prezzo
      d'entrata (limit o mark), rischio/rendimento, liquidazione stimata (margine isolato, mantenimento a metà
      del margine iniziale alla leva massima del mercato, come Hyperliquid), "Up to" e **Max** col margine
      libero alla leva scelta (1% tenuto per commissioni e movimento), tetto della piattaforma incluso.
    - ✅ **3-10c** (2026-12-16, non ancora in produzione): grafico del prezzo nel biglietto (1D in candele da 15
      minuti, 1W da un'ora, 1M da 4 ore) con le linee di entrata o limit, TP, SL e liquidazione; una linea lontana
      dai prezzi resta sul bordo con una freccia invece di schiacciare il grafico. Candele del perp lette da
      Hyperliquid (`candleSnapshot`) con la capacità `VenueCandles` in `core`, adapter `HyperliquidCandles` con
      fixture registrate e contract test, job del worker `read-venue-candles`, API
      `GET /venues/hyperliquid/candles?market=&range=` (solo mercati quotati, mezzo minuto di cache condivisa).
    - **Dopo la prova dell'utente del 2026-12-17** (perp ok; richieste: le schede cambiano altezza e la pagina
      salta a ogni tab, ordini da mettere in una scheda scorrevole Positions / Orders / History con le posizioni
      chiuse, selettore Spot | Perp poco visibile, valore del wallet con il perp, stima dello swap subito e
      pulsante che inverte, verifica dei fondi prima di ogni operazione). Scelte dell'utente: **due conti
      nell'hero** (riquadri Spot e Perp che scelgono la sezione) e **valore perp nel totale e nel grafico**.
      - ✅ **3-10d — Pagina del wallet ripensata** (2026-12-17). Hero col totale spot + perp e due riquadri grandi Spot / Perp
        (valore, reti o posizioni e PnL aperto) che scelgono la sezione; pulsanti della sezione (Spot: Send,
        Swap, Receive, More; Perp: Trade o Enable trading, Deposit, Withdraw, More con Spot ↔ Perp e la
        guardia); scheda con tab scorrevoli col dito (Spot: Holdings, Activity, Sends, Swaps; Perp: Positions,
        Orders, History), tenute montate e con un'altezza minima, così cambiare tab non fa saltare la pagina;
        il grafico del valore sotto.
      - ✅ **3-10e — Storico delle posizioni chiuse** (2026-12-17). In `core` una funzione pura che ricostruisce dai fill le
        posizioni aperte e chiuse (entrata e uscita medie, dimensione, commissioni, funding del periodo, PnL
        lordo e netto, ROE, durata, come si è chiusa: TP, stop, trailing, Flatten, guardia, Close, liquidazione);
        API `GET /venues/hyperliquid/history`; tab History con un riepilogo (PnL realizzato, operazioni, quante
        in guadagno) e una card per posizione chiusa. Gli ordini passati restano nella tab Orders.
      - ✅ **3-10f — Valore del conto perp nel wallet** (2026-12-17). Tabella
        `venue_account_values` (del tenant, RLS forzata): a ogni snapshot di un wallet di Agents con indirizzo
        EVM il worker legge il conto (margine con PnL aperto + USDC spot) e lo salva sotto l'ora corrente; alla
        prima lettura di un conto con fondi aggiunge lo storico del mese da `portfolio` di Hyperliquid. Un conto
        mai finanziato non scrive nulla. Il worker legge la rete da `SIGNER_VENUE_NETWORK` come signer e API.
        L'API dà `venues` (ultimo valore di ogni conto) nel portafoglio di un wallet di Agents e del gruppo
        `agents`, senza toccare `totalUsd` (le sole monete on chain); il grafico di quegli ambiti somma i
        conti, ognuno col suo ultimo valore a fine intervallo. Web: totale e valore per wallet nella
        panoramica di Agents e nel riquadro di Home con il conto perp; profitto dell'hero = on chain + netto
        delle posizioni chiuse + PnL aperto.
      - ✅ **3-10g — Swap e fondi** (2026-12-17). Preventivo chiesto da solo 0,6 s
        dopo l'ultima modifica dell'importo (una risposta per una richiesta già cambiata si scarta; un errore
        aspetta la modifica successiva); pulsante ⇅ che inverte le due monete, attivo solo se il wallet ha la
        moneta comprata su quella rete. Verifica dei fondi dall'ultima scansione, con un avviso e il pulsante
        spento: swap e ordini (importo e moneta del gas della rete; tutta la moneta del gas no), Send (importo e
        moneta della commissione; "Max" resta ammesso), Trade (margine richiesto alla leva scelta contro il
        margine libero, senza contare la parte che chiude una posizione opposta), deposito su Hyperliquid (USDC
        ed ETH su Arbitrum) e prelievo (non oltre il prelevabile). API e catena restano i controlli finali.
      - ✅ **3-10h — Menu del wallet e anteprima dello swap** (2026-12-17). Il menu del wallet (pausa,
        modifica, esportazione, eliminazione) è un pulsante ⋯ in alto a destra nell'hero, valido per spot e
        perp. Pulsanti di Spot: Send, Receive, Swap; di Perp: Trade, Deposit, Withdraw, Spot ↔ Perp (la
        guardia di liquidazione si modifica dalla sua riga nella scheda; la scadenza della chiave di trading è
        nel suggerimento del badge "Trading on"). Il preventivo chiesto mentre si scrive riempie solo "You
        receive"; tasso, minimo garantito, percorso, commissione e valore compaiono dopo Review, che riusa il
        preventivo se ha meno di 30 secondi.
      - ✅ **3-10i — Dati in tempo reale** (2026-12-17). Home senza il riquadro di Agents. Sezione Perp: conto
        (posizioni, PnL, margine) e prezzi riletti ogni 5 s mentre è visibile e la pagina è in primo piano
        (l'API tiene i prezzi 5 s), ordini ogni 15 s; nel ticket il prezzo "live" e l'ultima candela del grafico
        che chiude al prezzo corrente; la History si rilegge quando le posizioni aperte cambiano. Spot: a fine
        swap (confermato o fallito on-chain) l'engine chiede al worker di rileggere i wallet del workspace
        (job `balances-changed`, come già facevano gli invii); la pagina ricarica subito e dopo 15 e 45 s;
        chiudere Receive chiede un aggiornamento. Send: la lista delle destinazioni è chiusa e si apre al
        clic.
11. ✅ **3-11 — Documenti, deploy e prova** (2026-12-17). README, STATO, ADR 0042 accettato con le note di ciò
    che è cambiato strada facendo. Prova dell'utente con pochi dollari: il perp con stop e trailing è fatto (2026-12-16),
    con le rifiniture 3-10d–i (2026-12-17); lo swap con uno stop loss resta da provare fino all'esecuzione.

Un commit per blocco, `pnpm check` verde a ogni blocco; push e deploy quando c'è qualcosa da provare in produzione.

## Da decidere con l'utente
- ~~**Prima della 3-6:** la soglia di valore oltre la quale il signer passa su una macchina dedicata~~ → l'utente
  il 2026-12-15: nessuna soglia, perché una macchina dedicata non c'è. Si riprende quando ci sarà.
- ~~**Prima della 3-6:** i tetti della piattaforma nel signer~~ → confermati dall'utente il 2026-12-15: 500 USDC
  per ordine, 2.000 USDC per wallet nelle 24 ore, 20 ordini al minuto (i valori predefiniti del signer).
- **Dopo lo spike:** la seconda piattaforma perp e l'aggregatore EVM.
- **Prima di Agents 4 (bot live):** i backup del database, rimandati con l'ADR 0013. Ordini e risultati dei bot
  stanno solo lì.

## Dopo Agents 3 (piani a parte)
- **Agents 4 — strategie:** registro degli indicatori (test contro TA-Lib), condizioni, dimensione della posizione,
  `market_candles` e storico del funding, backtest con i costi, paper nel motore, prima strategia curata lungo
  tutto il ciclo (ADR 0040), scheda Bots, kill switch per bot.
- **Agents 5 — funding:** spot contro perp su Hyperliquid con l'intento a due gambe, poi perp contro perp con la
  seconda piattaforma.
- **Agents 6 — task degli airdrop** delle schede (swap, bridge, depositi) con orari e importi variati.

## Cosa non si potrà verificare
- Il comportamento sulla mainnet di Hyperliquid in condizioni estreme (code lunghe, mercato che salta): non si
  può provocare. Si copre con soglie prudenti e con lo stop nativo sempre presente.
- Gli swap non hanno una testnet utile (liquidità finta): le prove vere sono dell'utente, con pochi dollari.
- Gli avvisi Telegram veri li vede solo l'utente, sul suo telefono.
