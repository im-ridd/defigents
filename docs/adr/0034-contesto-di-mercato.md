# 0034 — Contesto di mercato: una serie unica da fonti pubbliche

- **Stato:** Accettato (2026-12-06, blocco SM-2c del [piano](../piani/fase-smart-money-2.md))
- **Data:** 2026-12-06
- **Base:** [ADR 0033](0033-smart-money-storie-posizionamento-contesto.md) punto 5 ·
  [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0003](0003-identificativi-e-importi.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
La scheda Smart Money ha bisogno di un contesto: in che fase è il mercato, che umore ha, cosa fa la folla rispetto
ai trader bravi. Le fonti gratuite sono tante e diverse (Hyperliquid, Binance Futures, Bybit, Deribit,
alternative.me, DefiLlama, Polymarket), ognuna con la sua forma, la sua frequenza (oraria o giornaliera) e a volte
un po' di storico.

## Decisione
1. **Una capacità sola, `MarketMetricsProvider`**, che restituisce cifre tutte uguali: `venue`, `metric` (un
   elenco chiuso in `core`, con l'unità scritta accanto), `subject` (una coin, `market`, o per la Fed
   `data della riunione|esito`), `value` decimale esatto e `at`, il momento in cui la cifra è misurata. Ogni
   fonte è un adapter con fixture registrate e la suite di contratto `describeMarketMetricsContract`.
2. **Le fonti danno anche lo storico recente quando ce l'hanno** (Binance e Bybit 25 ore, Deribit 25 ore,
   Fear & Greed e stablecoin 31 giorni): le variazioni a 24 ore, 7 e 30 giorni funzionano dalla prima lettura.
3. **Una sola hypertable globale `market_metrics`**, una riga per venue, metrica, soggetto e ora, all'**ora della
   misura** (non della lettura): rileggere lo stesso storico non crea doppioni, e l'ultima lettura dell'ora vince.
   Si scrive solo con `app.record_market_metrics` (proprietario `defigents_refdata`), che scarta nomi malformati e
   cifre dal futuro.
4. **Due job sulla coda della scoperta**: Hyperliquid ogni 15 minuti (due chiamate di peso 20, lo stesso budget
   delle letture dei trader) e le altre fonti ogni ora, ciascuna isolata: una che fallisce lascia salvare le altre
   e il job risulta fallito nella pagina admin.
5. **Il regime** (rialzo, ribasso, laterale) si calcola in `core` dalle candele giornaliere di Binance di BTC ed
   ETH (200 giorni): rialzo se prezzo e media a 50 giorni stanno sopra la media a 200, ribasso se entrambi sotto.
   Si salva nella stessa serie (1, 0, −1) con il rendimento a 30 giorni e la distanza dalla media a 200.
6. **Il funding si salva all'ora** su ogni venue (Binance e Bybit pagano ogni 4 o 8 ore: si divide), così si
   confronta; l'API lo mostra all'anno.
7. **La scheda "Market"** mette i trader migliori (posizionamento di SM-2b, quota dei trader long) accanto alla
   folla di Binance e Bybit (quota dei conti long) sulle cinque coin maggiori, con una frase che dice se sono
   d'accordo. Le parole e le soglie sono solo di presentazione, nel web.
   Dal SM-2e la scheda "Market" non c'è più: l'umore e il confronto sulle maggiori stanno in Overview, le perp e il
   dettaglio di ogni coin in Coins.

8. **Segnali misurati (SM-2d, 2026-12-06).** Regole semplici e spiegabili, una funzione pura in `core` sulla
   stessa lettura del mercato usata dall'API, ognuna con la direzione che si aspetta. Il worker le registra ogni
   ora in `market_signals` (globale, funzione `app.record_market_signals`), **una per regola, coin e giorno**: vince
   la prima ora, con il prezzo di Hyperliquid di quel momento. La resa a 1, 3 e 7 giorni **non si salva**: si legge
   dalla serie dei prezzi quando serve, così una regola cambiata non lascia numeri vecchi da ricalcolare. Le regole
   sono una prima scelta e si giudicano solo con i risultati.

## Alternative scartate
- **Una tabella per fonte:** sette tabelle, sette funzioni definer e sette query per la stessa vista.
- **Salvare all'ora della lettura:** lo storico che le fonti danno andrebbe perso o duplicato.
- **Coinglass e simili:** i dati aggregati della folla sono a pagamento; Binance e Bybit danno gli stessi numeri
  per le loro piattaforme, gratis.
- **Segnali scritti da un modello o con un punteggio unico:** non si spiegano e non si misurano regola per regola.
- **ETF e CoinGecko:** gli ETF non sono gratuiti in forma utile, il budget di CoinGecko è già stretto.

## Conseguenze
- ~400 serie, ~3,5 milioni di righe l'anno: piccolo per una hypertable a chunk mensili; una retention si aggiunge
  se servirà.
- Una metrica nuova richiede di aggiungerla all'elenco in `core` (il database accetta ogni nome ben formato).
- **Polymarket non risponde dalla rete di casa** (dal VPS sì): la sua fixture si registra salvando la risposta dal
  VPS (`record-fixtures --polymarket=<file>`), e in sviluppo la riga della Fed non compare.
- Binance Futures blocca alcuni paesi: dal VPS (Germania) risponde; se un giorno smettesse, la folla resta con
  Bybit.
- **Aggiornamento SM-2h (2026-12-07):** funding e open interest anche da OKX, Bitget, Gate, Aster, dYdX e Lighter
  (più l'open interest di Binance e Bybit), nella stessa serie. Le fonti che danno tutte le coin della piattaforma
  in una chiamata ricevono dal job orario un ambito (`MarketScope`: le coin descritte da Hyperliquid) e salvano solo
  quelle, sotto il nome di Hyperliquid: `kPEPE` è `1000PEPE` su Binance e `PEPE` su OKX (`core/market/symbols.ts`).
  Il funding è sempre all'ora, convertito con l'intervallo che ogni piattaforma dichiara. Circa 300 serie in più.
  Gate non risponde dalla rete di casa: fixture dal VPS (`record-fixtures --gate=<file>`).
- **Aggiornamento SM-2h-2 (2026-12-07):** `coinbase-premium` di BTC ed ETH (prezzo in dollari su Coinbase
  contro quello in USDT su Binance, con l'USDT al suo prezzo Coinbase) e, da Deribit, `put-call-ratio` e
  `skew-25d` (volatilità implicita della put a delta −0,25 meno quella della call a +0,25, sulla scadenza più
  vicina ai 30 giorni). Lo skew si calcola in `core/market/options.ts` con Black-Scholes senza tassi: sono
  indicatori, non importi, quindi in virgola mobile e arrotondati. La fixture di Deribit tiene solo le scadenze
  da 7 a 62 giorni e gli strike vicini al prezzo.
- **Aggiornamento SM-2h-4 (2026-12-08):** `stablecoin-supply` anche per rete (soggetto = nome della rete di
  DefiLlama): le otto reti con più stablecoin, un mese di letture giornaliere ciascuna, al più due volte al giorno
  (`DefiLlamaStablecoinChains`, nove chiamate). Il pannello delle stablecoin mostra valore e variazione a 7 giorni
  per rete.
- **Aggiornamento (2026-12-08):** `dominance` di BTC (quota della capitalizzazione di tutto il mercato crypto,
  da 0 a 1) dall'API pubblica di CoinGecko senza chiave (`/api/v3/global`), una chiamata all'ora
  (`CoinGeckoDominance`). Il budget con chiave resta per i prezzi. CoinGecko non dà lo storico gratis: le
  variazioni a 24 ore, 7 e 30 giorni compaiono man mano che si accumulano le letture. CoinGecko conta anche le
  stablecoin nel totale, quindi il valore è un po' più basso di quello di TradingView. Nella scheda la tile
  "BTC dominance" prende il posto del trend di ETH, che resta calcolato per i segnali.
- **Aggiornamento (2026-12-31):** quattro cifre sull'insieme del mercato e della DeFi, tutte senza chiave.
  - `market-cap`, `market-cap-change-24h` e `volume-24h` (soggetto `market`) dalla stessa chiamata a CoinGecko della dominance: `CoinGeckoDominance` diventa `CoinGeckoGlobal`.
  - `tvl` da DefiLlama, un mese di giorni: tutto il mercato ogni ora (`DefiLlamaTvl`), le otto reti più grandi due volte al giorno (`DefiLlamaTvlChains`).
  - `dex-volume-24h` e `dex-volume-change-7d` (`DefiLlamaDexVolume`, al più quattro volte al giorno: la risposta pesa circa 3 MB), in totale e per gli otto DEX più usati, con le versioni
    di uno stesso DEX sommate. Si contano **solo le voci di categoria `Dexs`**: il totale che DefiLlama scrive comprende anche mercati di previsione, ponti e launchpad (6,6 miliardi invece di 5,4).
  - `hack-loss` (`DefiLlamaHacks`, al più quattro volte al giorno), una riga per hack degli ultimi 61 giorni, al giorno dell'hack; 0 se l'importo non si conosce.
  - Per i DEX e gli hack l'API tiene solo le righe scritte dall'ultima lettura (`updated_at`): un DEX uscito dai primi otto, o un hack che DefiLlama ha spostato di giorno, non resta contato.
  - In *The market today* le cifre dietro il tocco sono in due gruppi: i soldi (valore del mercato, stablecoin, DeFi, scambi sui DEX, hack) e cosa si aspettano i grandi (domanda USA, opzioni, Fed).
  - Fuori: volumi totali dei perp (da DefiLlama solo a pagamento) e flussi degli ETF, come sopra.
- **Aggiornamento (2027-01-01):** le cifre di *The market today* diventano nove riquadri, scelti con l'utente, ognuno sopra un disegno dei suoi dati: Bitcoin, valore del
  mercato, Fear & Greed; dominance, stablecoin, liquidazioni; soldi nella DeFi, scambi sui DEX, hack. Escono dalla pagina, perché difficili da leggere, domanda USA, opzioni,
  oscillazioni attese e Fed: le loro letture restano (premio di Coinbase e opzioni servono ai segnali) e l'API le dà ancora. Per i disegni l'API aggiunge il prezzo di Bitcoin
  e le stablecoin dell'ultimo mese e quanto è stato rubato ogni giorno. Una linea copre almeno il 3% del valore: una cifra quasi ferma si vede ferma.

## Quando rivederla
- Se la scheda serve per decidere (segnali, avvisi), le soglie della frase "folla contro trader migliori" vanno
  provate sullo storico, come il punteggio di SM-3.
- Se le serie crescono troppo o servono dati al minuto, retention o aggregati continui di TimescaleDB.
