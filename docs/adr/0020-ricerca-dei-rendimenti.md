# 0020 — Ricerca dei rendimenti: coin, distanze e livelli di rischio

- **Stato:** Accettato
- **Data:** 2026-12-02
- **Base:** [piano della Fase 3, blocco 3e](../piani/fase-3.md) · [ADR 0019](0019-rendimenti-dei-pool.md)

## Contesto
I suggerimenti di rendimento dell'ADR 0019 mostravano quasi solo ETH e USDT. L'analisi della lista di DefiLlama
(2026-12-02: 15.942 pool, 480 sopra 10 milioni di TVL senza perdita impermanente) ha trovato quattro cause:
- il confronto per token esatto: DefiLlama indica il wSOL come token di Jito e Marinade, noi il SOL nativo, quindi
  il SOL non riceveva mai suggerimenti; lo stesso per WETH e ETH nei pool di prestito;
- solo la stessa rete: l'USDC su Polygon non vedeva i pool di Base o di Solana;
- un elenco fisso di 29 protocolli, che lasciava fuori 159 progetti, anche grandi (Ethena, Maple, Kelp, Euler);
- una lettura ogni 6 ore, mentre DefiLlama aggiorna ogni ora.

L'utente vuole una ricerca più ampia, automatica e frequente; ha scelto di vedere anche i protocolli emergenti
(con un avviso), le altre reti, le coin simili e una scheda per esplorare i rendimenti anche delle coin che non ha.

## Decisione
- **I token dei pool diventano coin.** L'adapter di DefiLlama Yields legge simbolo e prezzo di ogni token depositato
  da DefiLlama Coins (stesso fornitore, una chiamata ogni 40 token, circa 750 token) e li salva accanto al pool.
  L'API riconosce la coin con le stesse regole della home (`coins` in `core`): simbolo di una coin nota
  e prezzo entro il 5% di quello della coin tenuta. Un token sconosciuto combacia solo con sé stesso.
- **Tre distanze**, mostrate e filtrabili:
  - *stessa rete*: la coin tenuta su quella rete (WETH per ETH, wSOL per SOL);
  - *altra rete*: la stessa coin nota su un'altra rete che leggiamo (serve un bridge); mai per i token sconosciuti,
    dove lo stesso simbolo può essere un altro token;
  - *coin simile*: un'altra stablecoin in dollari (prezzo entro il 2% di un dollaro e pool segnato come
    stablecoin da DefiLlama); serve uno swap e il rischio è quello dell'altra stablecoin.
- **Suggerimenti per coin**: il valore di riferimento è quello tenuto sulla rete del pool (stessa rete) o in totale
  (altra rete, coin simile).
- **Livelli di rischio dei protocolli** (blocco 3e-2; regole in `protocol-risk.ts` di `core`, riusabili dal
  Radar):
  - dati da DefiLlama (`/protocols` e `/hacks`, gratis) in una tabella globale `protocols`, riletta ogni giorno;
  - *blue chip*: elenco curato (Lido, Aave, Morpho, Jito, Kamino, Curve…);
  - *consolidati*: TVL del protocollo di almeno 100 milioni, almeno 12 mesi su DefiLlama (senza data = più vecchio),
    almeno un audit, depositi non calati più del 25% in una settimana;
  - *emergenti*: tutti gli altri sopra 10 milioni di TVL, mostrati con gli avvisi in chiaro ("Listed 3 months ago",
    "No audit on record", "Only $40M deposited"…); al massimo uno per coin, meccanismo e distanza, accanto a due più
    sicuri;
  - esclusi: categorie RWA (riservate a chi ha fatto il KYC), categorie che non rendono, protocolli sotto 10 milioni o
    sconosciuti, protocolli con un hack negli ultimi 12 mesi costato almeno l'1% del TVL attuale (o di importo
    ignoto). Un hack minore, o fino a 3 anni prima, è un avviso;
  - il pool che il protocollo stesso segna "Expert Mode" (`poolMeta` di DefiLlama) diventa emergente;
  - il meccanismo viene dalla categoria di DefiLlama (staking, prestiti, liquidità e farming);
  - ogni workspace può fidarsi di un protocollo (niente avvisi, torna anche se escluso per hack o dimensioni) o
    nasconderlo (tabella `protocol_preferences` con RLS; solo owner e admin; nell'audit log).
- **Frequenza e qualità** (blocco 3e-3, fatto il 2026-12-03): rendimenti letti ogni ora. Di ogni pool si salvano la
  media a 30 giorni, i giorni di storico, il flag di outlier di DefiLlama, i simboli dei token di ricompensa e il link
  alla pagina del pool. Regole:
  - *tasso stabile* = il minore fra quello di oggi e la media a 30 giorni: ordina i suggerimenti, decide i limiti
    (0,5%–50%) e la stima annua, così un picco di un giorno non porta un pool in cima;
  - i pool che DefiLlama segna come outlier restano fuori;
  - note sul tasso, mostrate anche per i protocolli di cui ci si fida: salto (oggi oltre 1,5 volte la media e almeno un
    punto sopra), pool giovane (meno di 30 giorni di storico), tasso pagato soprattutto in token di ricompensa (con i
    loro simboli). I pool con ricompense non si scartano: si scrive da dove arriva il rendimento;
  - link alla pagina del pool su DefiLlama e al sito del protocollo, solo `https`.
  La volatilità `sigma` di DefiLlama non si usa: il suo significato non è documentato in modo chiaro, mentre il
  confronto con la media a 30 giorni si spiega da solo.

- **Explore** (blocco 3e-4, fatto il 2026-12-03): i pool migliori per stablecoin, ETH, BTC o SOL anche senza
  averli, con le stesse regole e gli stessi livelli delle idee (codice in comune in `yield-offers.ts`). Filtri per
  rete, meccanismo e rischio accettato (solo blue chip, anche consolidati, tutti); al massimo due pool per
  protocollo. Il prezzo di riferimento della coin è la mediana dei prezzi dei token con il suo simbolo nei pool.

- **Ricerca più larga** (blocco 3g, 2026-12-03):
  - *famiglie*: i derivati del BTC e i token di staking di ETH sono coin simili (serve uno swap), riconosciuti dal
    segno nel simbolo e dal prezzo (BTC entro il 3%, ETH tra 0,97 e 1,4 volte);
  - in Explore soltanto: farm con perdita impermanente se l'utente lo chiede (con l'avviso), pool da 1 milione in
    su con l'avviso "Small pool" sotto i 10, più coin e la ricerca per simbolo (i token con lo stesso simbolo ma un
    prezzo lontano dalla mediana restano fuori). Le idee per le coin tenute restano a 10 milioni e senza perdita
    impermanente.

- **Campagne di incentivi** (blocco 3h): Merkl, letto ogni ora in una tabella globale `incentive_campaigns`;
  solo premi in token, niente prestiti né RWA; in Explore a parte dai pool, con data di fine e livello del
  protocollo (slug di Merkl → slug di DefiLlama, il più grande con quel nome).

- **Indirizzo zero:** DefiLlama lo usa per la coin che un pool mette in staking, di solito quella della rete; ma
  per lo staked ETH di Binance su BSC (WBETH) indica ETH. Un pool che porta "ETH" nel nome su una rete la cui coin
  non è ETH non prende quella coin: il token resta sconosciuto (prima risultava uno staking di BNB).

## Alternative scartate
- **Un elenco di alias per token (WETH→ETH, wSOL→SOL):** risolve solo la stessa rete; le coin servono comunque per le
  altre reti e sono già la regola della home.
- **Simboli dei pool di DefiLlama:** sono i nomi dei token ricevuti (STETH, JITOSOL, STEAKUSDC), non di quelli
  depositati.
- **Solo regole automatiche per i protocolli:** con soglie ragionevoli entrano crediti RWA rischiosi e restano fuori
  protocolli come Lido; serve anche un elenco curato.

## Conseguenze
- `yield_pools` ha simbolo e prezzo di ogni token depositato; la lettura costa circa 20 chiamate in più a DefiLlama
  Coins (qualcuna in più per i token di ricompensa), ogni ora.
- Lo storico degli APY non si salva da noi: DefiLlama lo dà già per pool (`/chart/{pool}`) e la media a 30 giorni
  basta ai suggerimenti. Si rivaluta con la scheda Explore (3e-4), se servono grafici.
- Un token senza prezzo o con un simbolo diverso da quello noto resta fuori dalle altre reti e dalle coin simili.
- Lo stesso modello (pool, protocolli, livelli) servirà al Radar della Fase 5.

## Quando rivederla
- Se DefiLlama limita le API gratuite o cambia i formati.
- Quando arriverà il Radar: protocolli e livelli di rischio passano a lui.
- Se servono il costo del bridge o dello swap (preventivi di LI.FI) per confrontare davvero le distanze.
