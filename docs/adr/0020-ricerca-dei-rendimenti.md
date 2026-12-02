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
- **Livelli di rischio dei protocolli** (blocco 3e-2): blue chip (elenco curato), consolidati (regole su TVL, età,
  audit e hack), emergenti (mostrati con un avviso). Esclusi gli RWA riservati a chi ha fatto il KYC e i protocolli
  con un hack recente. L'utente può fidarsi di un protocollo o nasconderlo.
- **Frequenza e qualità** (blocco 3e-3): rendimenti ogni ora; si preferiscono i rendimenti stabili (media a 30 giorni,
  volatilità e outlier di DefiLlama).

## Alternative scartate
- **Un elenco di alias per token (WETH→ETH, wSOL→SOL):** risolve solo la stessa rete; le coin servono comunque per le
  altre reti e sono già la regola della home.
- **Simboli dei pool di DefiLlama:** sono i nomi dei token ricevuti (STETH, JITOSOL, STEAKUSDC), non di quelli
  depositati.
- **Solo regole automatiche per i protocolli:** con soglie ragionevoli entrano crediti RWA rischiosi e restano fuori
  protocolli come Lido; serve anche un elenco curato.

## Conseguenze
- `yield_pools` ha simbolo e prezzo di ogni token depositato; la lettura costa circa 20 chiamate in più a DefiLlama
  Coins.
- Un token senza prezzo o con un simbolo diverso da quello noto resta fuori dalle altre reti e dalle coin simili.
- Lo stesso modello (pool, protocolli, livelli) servirà al Radar della Fase 5.

## Quando rivederla
- Se DefiLlama limita le API gratuite o cambia i formati.
- Quando arriverà il Radar: protocolli e livelli di rischio passano a lui.
- Se servono il costo del bridge o dello swap (preventivi di LI.FI) per confrontare davvero le distanze.
