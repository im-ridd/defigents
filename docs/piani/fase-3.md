# Fase 3 (anticipata) — Earn e staking

- **Stato:** approvata il 2026-12-01: ordine 3a → 3b → 3c, ricompense come un totale al giorno per tipo.
- **Riferimenti:** [brief §8.4 e §9](../PROJECT_BRIEF.md) · [ADR 0017](../adr/0017-storico-transazioni.md) (storico e controllo dei saldi) · [ADR 0009](../adr/0009-solana-steem-hive.md)
- **Perché adesso:** l'utente vuole vedere ricompense e staking, oggi tolti dall'Activity di Steem/Hive. Senza le ricompense,
  il valore ricostruito di Steem/Hive resta approssimato.

## Cosa c'è nei wallet (controllo del 2026-12-01)
- **Steem:** quasi tutto lo Steem Power è delegato ad altri. Ricompense da autore, curatore e beneficiario,
  riscosse ogni tanto.
- **Hive:** Hive Power in parte delegato, molte ricompense da curatore (circa 17 al giorno), riscosse spesso; un po'
  di HBD nei risparmi (rendono interessi).
- **Solana:** nessuno stake nativo. **EVM:** token che crescono da soli (aToken di Aave) visti nei controlli; altre
  posizioni DeFi da scoprire. **Tron, TON:** nessun wallet.

## Blocchi

### 3a — Steem e Hive
**Dati fatti il 2026-12-01** (ADR 0017): Power in VESTS come asset (mostrato in SP/HP), ricompense non riscosse nei saldi, storico completo (ricompense come totale al giorno per tipo). Hive torna esatta; Steem a meno di circa 0,2% del Power. Posizione Power e deleghe fatta lo stesso giorno ([ADR 0018](../adr/0018-earn-e-posizioni.md)).

- **Ricompense nello storico** come tipo `reward`, con un totale al giorno per tipo (autore, curatore,
  beneficiario, produzione di blocchi da witness, interessi dei risparmi) e le riscossioni. Restano fuori
  dall'Activity normale, che mostra solo i trasferimenti come deciso.
- **Power e deleghe come posizione:** Power proprio, delegato ad altri (a chi), ricevuto, power down in corso,
  ricompense da riscuotere.
- **Il Power si conta in VESTS esatti:** il suo valore in STEEM/HIVE cresce da solo col tempo, quindi lo storico
  segue i VESTS e il controllo dei saldi torna esatto anche su Steem/Hive.

### 3b — Pagina "Earn"
**Prima parte fatta il 2026-12-01:** pagina Earn con il guadagnato nel periodo (al prezzo del giorno), per giorno o per mese, e per fonte (rete e tipo); API `GET /tenants/:id/earn`. Posizioni (Power e deleghe) e sezione in home (guadagnato in 30 giorni) aggiunte lo stesso giorno.

- Una pagina per tutte le reti: posizioni (staking, deleghe, depositi che rendono) con valore e rendimento stimato.
- Guadagni nel tempo (per giorno e per mese, in token e in dollari) e l'elenco delle ricompense.
- Sezione in home con il totale guadagnato nel periodo scelto.

### 3c — Posizioni DeFi su EVM
**Fatto il 2026-12-01** (ADR 0018, scelta dell'utente: blocco completo con Aave v3): posizioni da Zerion ogni 6 ore, health factor di Aave v3 letto sulla chain, card nella pagina Earn.

- Capacità `PositionProvider` (brief §5) e tabella `positions` del tenant.
- Scoperta con Zerion (quota gratuita di circa 300 chiamate al giorno, una per wallet ogni tanto), poi lettura
  on-chain dei protocolli trovati, a partire da Aave v3 (depositi, debiti, health factor) e dai token di liquid
  staking.
- Gli interessi degli aToken (saldo che cresce senza transazioni) diventano rendimento della posizione, non buchi
  dello storico.

### 3d — Earn per sezioni e suggerimenti
Richiesta dell'utente del 2026-12-02, piano approvato lo stesso giorno.

- **Prima parte, fatta il 2026-12-02** ([ADR 0018](../adr/0018-earn-e-posizioni.md)):
  - ricompense di contenuto di Steem/Hive fuori da Earn;
  - pagamenti di cur8 (riconosciuti da mittente e memo) come rendita della delega, con l'APR effettivo;
  - pagina divisa per meccanismo (Staking, Delegations, Lending, Liquidity & farming), con i gruppi per ecosistema
    dentro ogni scheda (scelta dell'utente dello stesso giorno); posizioni sotto 0,10 dollari nascoste.
  - Pagine più veloci (prezzi più recenti in una tabella a parte, somme esatte senza stringhe, cache in memoria nel
    browser) e grafico senza salti quando si aggiunge un wallet.
- **APR di tutte le posizioni, fatto il 2026-12-02** ([ADR 0019](../adr/0019-rendimenti-dei-pool.md)): rendimenti
  dei pool da DefiLlama Yields, APR per riga e per posizione, e in Overview il valore totale in Earn con l'APR
  medio.
- **Home, fatta il 2026-12-02:** asset raggruppati per coin (BTC con WBTC e cbBTC, STEEM con lo Steem Power, USDC
  di ogni rete), pagina della coin con il grafico del prezzo e dove la si tiene; grafico rifatto; su telefono prima
  grafico e asset.
- **Correzioni del 2026-12-02 (sera):** grafico ricostruito dall'ultimo saldo già spiegato dallo storico (niente
  più salti da una lettura iniziale sbagliata, ADR 0017); il Power mostra solo l'APR base della chain (Steem 2,46%,
  Hive 3,08%), cur8 resta nelle Deleghe; il filtro reti di Activity elenca tutte le reti; la pagina coin mostra le
  ultime transazioni della coin.
- **Seconda parte, fatta il 2026-12-02** ([ADR 0019](../adr/0019-rendimenti-dei-pool.md)): suggerimenti di
  rendimento per le coin che si hanno, dentro la scheda del loro meccanismo (solo protocolli noti, TVL sopra 10
  milioni di dollari, niente perdita impermanente), come informazione e non come consiglio.
- **Grafici, fatti il 2026-12-02:** periodo 1D su tutti i grafici (punti orari) e candele sul prezzo della coin.
  Le candele vecchie vengono da un prezzo al giorno (niente massimi e minimi): diventano piene man mano che i
  prezzi orari si accumulano.

### 3e — Rendimenti: più coin, più protocolli, più spesso
Richiesta dell'utente del 2026-12-02 (prima della Fase 2, che è sospesa); scelte confermate lo stesso giorno: protocolli
emergenti mostrati con un avviso, altre reti e coin simili sì, scheda Explore sì. Decisioni in
[ADR 0020](../adr/0020-ricerca-dei-rendimenti.md).

**Perché i suggerimenti erano pochi (analisi del 2026-12-02 sulla lista di DefiLlama):** il SOL non combaciava mai
(DefiLlama indica il wSOL come token depositato), si cercava solo sulla stessa rete e con lo stesso token esatto,
l'elenco fisso di 29 protocolli lasciava fuori 159 progetti dei 480 pool sopra 10 milioni senza perdita impermanente,
la lettura era ogni 6 ore.

- **3e-1 — Coin e distanze (fatto il 2026-12-02):** i token dei pool prendono simbolo e prezzo (DefiLlama Coins) e si riconoscono come
  coin con le stesse regole della home (simbolo + prezzo entro il 5%): WETH e ETH, wSOL e SOL, USDC di ogni rete.
  Tre distanze, con un filtro nella pagina: stessa rete, altra rete (serve un bridge), coin simile (stablecoin in
  dollari: serve uno swap). Suggerimenti per coin, non per token. Bridge e swap solo dove rendono più del pool
  migliore sulle reti dove la coin c'è già; una rete con meno di 10 dollari della coin conta come "altra rete";
  niente pool sotto lo 0,5%. Controllo sul database locale: compaiono SOL (Marinade, Jupiter, Kamino), USDC/USDT
  su altre reti (Morpho, Kamino) e stablecoin simili (USDS, USDT).
- **3e-2 — Protocolli e livelli di rischio (fatto il 2026-12-03):** tabella globale `protocols` da DefiLlama (`/protocols`, `/hacks`), letta
  ogni giorno: TVL e andamento, età, audit, categoria, hack. Livelli: blue chip (elenco curato), consolidati (regole),
  emergenti (mostrati con un avviso); esclusi gli RWA riservati (KYC) e i protocolli con un hack recente. Il
  meccanismo (staking, prestiti, liquidità e farming) viene dalla categoria. L'utente può fidarsi di un protocollo o
  nasconderlo. Un hack recente esclude solo se è costato almeno l'1% del TVL attuale (Aave V3 ha perso lo 0,006% a
  marzo 2026: avviso, non esclusione); i pool che il protocollo stesso segna "Expert Mode" diventano emergenti.
  Per ogni coin, meccanismo e distanza: due protocolli più sicuri e uno emergente. Controllo sul database locale:
  34 suggerimenti (23 blue chip, 3 consolidati, 8 emergenti), Sky stUSDS ora "Emerging" con l'avviso.
- **3e-3 — Qualità e frequenza (fatto il 2026-12-03):** rendimenti ogni ora; i suggerimenti contano sul minore fra il
  tasso di oggi e la media a 30 giorni, scartano gli outlier di DefiLlama e scrivono salti del tasso, pool giovani e
  tassi pagati soprattutto in token di ricompensa (con i simboli: l'utente ha chiesto di non scartarli ma di
  scriverlo). Ogni idea ha il link alla pagina del pool su DefiLlama e al sito del protocollo. La pagina Earn è
  riorganizzata (richiesta dell'utente): schede più evidenti, riquadri con i numeri chiave in ogni scheda, sezioni
  separate, idee raggruppate per coin in card compatte (tre per coin, le altre su richiesta; dettagli, avvisi e link
  si aprono con un clic sulla card), liste lunghe accorciate, idee
  migliori nella panoramica. Controllo sul database locale: Concrete passa da 21,8% a 7,9% (media) con l'avviso del
  salto, Curve BOLD-USDC scende dal 20% al 4,8% di oggi con "Mostly paid in BOLD, CRV". Lo storico degli APY non si
  salva (ADR 0020): DefiLlama lo ha già per pool.
- **3e-4 — Explore (fatto il 2026-12-03):** nuova scheda di Earn con i rendimenti migliori per classe (stablecoin,
  ETH, BTC, SOL) anche per le coin che non si hanno, con filtri per rete, livello di rischio e meccanismo.
  `GET /tenants/:id/earn/explore`; stesse regole delle idee (pool grandi, tasso stabile, niente outlier né perdita
  impermanente, livelli e scelte del workspace), al massimo due pool per protocollo, 30 risultati. Il prezzo di
  riferimento di una coin è la mediana dei prezzi dei token con il suo simbolo nei pool stessi, così non serve
  averla. Le schede della pagina scorrono per mostrare quella scelta.
- **3f — Grafici delle coin dai fornitori (fatto il 2026-12-03, [ADR 0021](../adr/0021-grafici-di-prezzo.md)):** il grafico di prezzo
  della pagina coin oggi è ricostruito dai nostri prezzi (ogni 15 minuti dal 1° dicembre, giornalieri prima). Diventa
  una nuova capacità: candele vere dagli exchange (API pubbliche, senza chiave) per le coin quotate, DefiLlama o
  CoinGecko per le altre, i nostri prezzi come ultima scelta; richieste al momento con cache in Valkey per coin e
  periodo. Il grafico del valore del portafoglio resta nostro (dipende dai saldi), ma può usare prezzi più fitti.
  Fatto così: il worker salva candele orarie e giornaliere in `price_candles` ogni 15 minuti (Binance per BTC, ETH,
  SOL, STEEM, HIVE, BNB, POL, AVAX, TRX; DefiLlama per gli altri token), l'API le aggrega negli intervalli del
  grafico e usa i nostri prezzi solo dove mancano; sotto il grafico si legge la fonte. Sul database locale: 20 asset
  da Binance, 86 da DefiLlama, circa 40.000 candele in un minuto alla prima lettura.
- **3g — Ricerca dei rendimenti più larga (scelta dell'utente del 2026-12-03).** Fatto il 2026-12-03:
  - famiglie di coin come coin simili: i derivati del BTC (LBTC, SolvBTC… con il segno "BTC" e il prezzo entro il
    3% del BTC) e i token di staking di ETH (stETH, wstETH, weETH… con "ETH" e tra 0,97 e 1,4 volte l'ETH);
  - categorie "Restaked BTC" (staking) e "Leveraged Farming" (liquidità);
  - in Explore: farm con perdita impermanente solo con l'interruttore e con l'avviso; pool da 1 milione in su
    (scelta: 1, 10 o 100 milioni; sotto i 10 l'avviso "Small pool"); BNB, AVAX, POL, TRX, TON e la ricerca di
    qualsiasi token per simbolo, vicino al prezzo che gli danno i pool.
  Risultato sul database locale: BTC passa da 1 a 20 pool, ETH con i farm 30.
  Scartato: la rete Bitcoin di DefiLlama (ha solo due pool Chainflip da pochi milioni a 0%; Babylon non c'è).
  CAKE non ha pool utili in DefiLlama (Venus allo 0,01%): lo staking di PancakeSwap richiederebbe la sua API,
  lasciato fuori (scelta dell'utente).
- **3h — Campagne di incentivi (fatto il 2026-12-03):** Merkl (API pubblica, ogni ora) in una sezione a parte di
  Explore, "Incentive campaigns": solo premi in token (le campagne a punti restano per lo studio degli airdrop),
  niente campagne per chi prende in prestito né mercati RWA; data di fine, tasso del pool, livello del protocollo
  (lo slug di Merkl collegato a quello di DefiLlama; un protocollo che DefiLlama non conosce è "emergente" con
  l'avviso), pool di liquidità solo con l'interruttore della perdita impermanente. Sul database locale: 98
  campagne lette.
- **Dopo, facoltativo:** staking nativo di SOL, TRX e TON letto dalla chain, come per Steem/Hive.

## Fuori da questa fase
- Hyperliquid e i perp DEX (sessione dedicata, come da brief), alert sull'health factor (con gli alert), azioni
  firmate come delegare o riscuotere (Fase 2/6).

## Criteri di completamento
- Steem e Hive non più "approssimate" nel grafico.
- Ricompense di Steem/Hive degli ultimi 30 giorni uguali a quelle mostrate da SteemWorld e hivehub.
- Le posizioni Aave v3 di un wallet reale coincidono con l'interfaccia di Aave.
