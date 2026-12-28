# 0044 — Strategie e bot: definizioni a blocchi, mandato del bot, backtest e dati storici

- **Stato:** Accettato (2026-12-23, a sviluppo finito, con le note di ciò che è cambiato strada facendo; proposto il
  2026-12-17 con il piano di Agents 4). Le strategie sono ancora in prova: nessuna è pubblicata, e un bot live non è
  mai partito.
- **Data:** 2026-12-17
- **Base:** [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (strategie curate, blocchi, numeri degli
  indicatori, ciclo di vita) · [ADR 0042](0042-esecuzione-di-agents.md) (motore, mandati, risk engine, contabilità
  per bot) · [ADR 0034](0034-contesto-di-mercato.md) (funding orario, regime di mercato) ·
  [ADR 0013](0013-deploy-vps-e-backup.md) (backup) · piano: [Agents 4](../piani/fase-agents-4.md)

## Contesto
Agents 3 ha costruito l'esecuzione: ordini su Hyperliquid con uscite gestite, swap con ordini sintetici, mandati nel
signer, motore con lease e riconciliazione. Gli ADR 0040 e 0042 dicono già cosa sono strategie e bot (definizioni a
blocchi, passo puro, paper e backtest con lo stesso codice, contabilità per bot). Restano da decidere i punti
concreti che il codice di Agents 4 deve fissare:
- come un bot che gira per settimane senza l'utente davanti sta dentro un **mandato** del signer, che oggi ha prezzi
  limite e scadenza;
- **dove stanno** indicatori, condizioni e strategie, chi li importa;
- **quando decide** un bot, e quanti mercati e wallet usa;
- **da dove vengono le candele** del backtest (Hyperliquid tiene solo le ultime 5000 per intervallo);
- come il backtest evita di mostrare risultati gonfiati;
- cosa può scegliere l'utente all'avvio.

L'utente ha confermato le proposte del piano il 2026-12-17 e ha aggiunto una direzione: le strategie andranno
ampliate per le **fasi di mercato** (oggi un ribasso forte, probabilmente vicino a un minimo; poi fasi laterali o
rialziste), perché ogni fase ha strategie più adatte.

## Decisione

### Dove sta il codice
- **Pacchetto `packages/strategies`**, puro come `core` e dipendente solo da `core`: registro degli indicatori,
  condizioni, schema delle definizioni, passo della strategia, simulatore del backtest, strategie curate. Lo
  importano motore, worker (backtest su richiesta) e API (parametri esposti e catalogo); il signer no.
- Gli indicatori calcolano in `number` (eccezione dell'ADR 0040, limitata a quel registro); tutto ciò che esce come
  intento è un decimale esatto arrotondato a tick e lotto.

### Il bot
- **Prima piattaforma: i perp di Hyperliquid**, dove ordini nativi, uscite gestite, riconciliazione e guardia della
  liquidazione esistono già.
- **Decide alla chiusura della candela** (15m, 1h, 4h, 1d, più un intervallo superiore per i filtri). Le uscite le
  seguono le uscite gestite di Agents 3 a ogni prezzo, con lo stop nativo sempre sulla piattaforma. Niente ingressi
  al tick in Agents 4.
- **Un bot = un wallet e un mercato.** Un wallet serve un bot **live** alla volta (ADR 0040), con un vincolo nel database.
  I bot in **paper** hanno i loro conti simulati e non toccano il wallet: se ne provano più d'uno insieme, fino a 20
  per wallet, anche accanto a uno live (aggiornato il 2026-12-22, per confrontare strategie e mercati).
  Con un bot attivo il wallet rifiuta ordini manuali nuovi; Close, Protect e Flatten restano (riducono il rischio) e
  **mettono in pausa il bot**, che non riapre da solo.
- **Stati:** `paper`, `live`, `paused`, `stopped`, con il motivo. Un bot usa una versione fissa della strategia.
- **Autonomia:** solo `autonomo`, dentro budget e mandato. `manuale` e `semi-auto` (il bot propone, l'utente
  approva) aspettano avvisi con un'azione.
- **Strategie solo in paper:** una definizione con `paperOnly` non può partire live; l'API lo rifiuta. Serve per le
  bozze i cui risultati non giustificano soldi veri (`breakout` v1 e `support-resistance` v1).
- **Paper non obbligatorio per gli utenti:** la strategia ha già fatto paper e live sui wallet dell'operatore.
  L'utente può partire in paper e passare al live quando vuole, con la passkey.

### Il mandato del bot
È un mandato `orders` come quelli di Agents 3: **il signer non cambia**, quindi nessun riavvio e nessuno sblocco
dell'operatore in questa fase. Lo crea l'avvio live con la passkey, nella stessa transazione del bot:
- il mercato del bot, con prezzo massimo d'acquisto e minimo di vendita a **±50%** dal prezzo all'avvio (il limite
  contro le vendite regalate dell'ADR 0042 resta);
- i lati ammessi dalla strategia, la sua leva massima, margine isolato;
- massimo per ordine = budget × leva; totale = budget × leva × **30**;
- scadenza a **30 giorni**.

Il bot smette di aprire quando il mandato non copre più l'ingresso: prezzo fuori dalla fascia, totale esaurito,
mandato scaduto. Le uscite sono reduce-only e passano senza mandato, anche in pausa. L'utente rinnova con un tocco e la
passkey (un mandato nuovo, stessi parametri, prezzo di riferimento aggiornato).
- **Nota 4-7 (2026-12-17):** a **7 giorni** dalla scadenza, o con meno di un ingresso rimasto nel totale, arriva solo
  l'avviso di rinnovo: il bot continua ad aprire finché il mandato lo copre (la proposta iniziale lo fermava già lì).

### Dati storici
- **`market_candles`**: ipertabella globale (piattaforma, mercato, intervallo, ora, OHLCV, fonte), scritta da una
  funzione `SECURITY DEFINER` di un ruolo dedicato (ADR 0008). Il worker la riempie e la tiene aggiornata.
- **Fonti:** Hyperliquid per i suoi mercati (le ultime 5000 candele: circa 7 mesi in 1h, 2 anni in 4h), e le
  candele del perp di Binance per gli anni prima, marcate con la fonte. Sul periodo che coprono insieme le due serie
  si confrontano, e il backtest dichiara quale ha usato.
- **Funding storico** di Hyperliquid in `market_metrics` (stessa serie oraria dell'ADR 0034), recuperato
  all'indietro con `fundingHistory`.
- Nel motore le candele arrivano dal websocket di Hyperliquid; dopo una riconnessione le mancanti si leggono via REST
  prima di decidere.
- **Nota 4-4 (2026-12-17):** nel motore niente websocket: alla chiusura di ogni candela (più 1,5 s) si leggono via
  REST le candele chiuse dall'ultima vista, che copre anche i buchi dopo un riavvio. Il funding di Binance (ogni 8
  ore) entra anch'esso nella serie, spalmato sulle sue ore, per i costi del backtest negli anni prima di
  Hyperliquid. Le candele giornaliere di Hyperliquid prima del 2023 coincidono con quelle di Binance: la
  piattaforma le ha importate, e la fonte che il backtest dichiara per quegli anni va letta così.
- **Nota 4-11 (2026-12-23):** i bot sullo stesso mercato e timeframe condividono una sola serie di candele. Quando un
  bot con un riscaldamento più lungo la fa rileggere dal database, le candele già lette dalla piattaforma restano: il
  database può essere indietro di una, e il motore non la richiede due volte. Una candela che manca comunque finisce
  nel log del motore (`bot candles missing`).

### Backtest
- Lo stesso passo della strategia, con un esecutore simulato: commissioni della fascia reale, slippage che cresce
  con la quantità rispetto al volume della candela, funding orario, **ingresso all'apertura della candela dopo**
  quella che ha deciso, stop e take profit toccati nella stessa candela contati come stop.
- **Periodo di taratura e periodo di verifica separati:** il catalogo mostra solo quello di verifica, con rendimento,
  massimo drawdown, Sharpe e Sortino, operazioni vincenti, profit factor, esposizione, commissioni e funding pagati.
- I risultati vanno in `strategy_runs` (globale, scritta dal ruolo dedicato). Il backtest si lancia da riga di
  comando e dalla pagina operatore (job del worker).
- **Nota 4-5 (2026-12-17):** costi della fascia base di Hyperliquid, slippage = mezzo spread + impatto
  proporzionale all'ampiezza della candela e alla radice della quota di volume; un ordine oltre il prezzo peggiore
  del ticket non si riempie. Trailing e breakeven valgono dalla candela dopo quella che li muove; la liquidazione
  isolata perde il margine. Taratura e verifica girano separate, ognuna con tutto il budget (verifica di default:
  l'ultimo 30%). Le metriche sono rapporti in `number` (statistiche, non importi). Il catalogo sta per ora nel
  codice (`STRATEGY_CATALOG`); `strategy_runs` è scritta dal ruolo `defigents_strategist`.
- **Nota del 2026-12-24, stop che segue il prezzo (trailing):** paper e backtest lo lasciavano allontanare quando la
  distanza in ATR cresceva; il bot live no, e i risultati simulati erano migliori di quelli possibili. Ora la regola è
  una sola (`stopMoves` in `core`): solo a favore, e di almeno lo 0,2%. Resta una differenza voluta: il live aspetta
  anche 30 secondi fra due spostamenti. Le definizioni delle strategie non cambiano, quindi neanche le versioni. **I
  backtest e le operazioni in paper di prima non si confrontano con quelli di dopo.** Rendimento medio l'anno, 2020–2026,
  rischio medio, con il motore del progetto:

  | | Prima | Dopo |
  |---|---|---|
  | Support & resistance (BTC, ETH, SOL) | 12,1% | 8,7% |
  | Breakout (BTC, ETH, SOL) | 14,7% | 11,8% |
  | Trend following (BTC, ETH) | 4,6% | 2,7% |

  La perdita massima resta quasi uguale. Su 54 anni-mercato la regola nuova va peggio in 28 e meglio in 24: la media la
  fanno pochi anni molto diversi. Lasciare che si allontani anche lo stop live è stato scartato: il vantaggio è incerto
  e tocca la protezione dei soldi veri.

### Catalogo e versioni
- **Nota del 2026-12-28, nomi mostrati:** la definizione congelata tiene il suo nome; `strategyTitle` ne mostra uno più chiaro
  in app e avvisi. `breakout` è «Breakout, 3-day high», `support-resistance` è «Breakout, nearest level».
- `strategy_versions` (globale): stato (`draft`, `backtest`, `paper`, `live`, `published`, `retired`), parametri
  esposti con i limiti, sintesi dei risultati. Le definizioni stanno nel repository; la pagina operatore pubblica e
  ritira.
- Una versione ritirata non si avvia più; i bot attivi ricevono l'avviso e restano sulla loro versione finché l'utente
  non li ferma o passa alla nuova.
- **Nota 4-8 (2026-12-23):** gli stati vanno solo avanti, uno alla volta, per scelta dell'operatore: `paper` chiede un
  backtest su ogni mercato, `live` 7 giorni di paper, `published` 7 giorni live con almeno un'operazione chiusa e la
  passkey; il ritiro è possibile da ogni stato, senza passkey e definitivo. Una strategia `paperOnly` si ferma a `paper`.
  Da `paper` in poi la tabella tiene la definizione provata: se quella nel repository cambia, la versione non si avvia e
  non avanza, così i risultati mostrati sono sempre della strategia che gira. Lo stato vale all'avvio di un bot: il signer
  non lo conosce, e un bot già avviato resta nel suo mandato.
- **Nota 4-9 (2026-12-23):** gli utenti vedono i risultati **salvati** dall'operatore, non quelli del momento: le curve
  giornaliere di backtest, paper e live (al massimo 120 punti) stanno in `strategy_versions.results`. Quelle di paper e
  live vengono dai bot dell'operatore e per questo escono solo come quote del budget: l'API non manda importi, budget né
  wallet. Accanto a ogni risultato c'è l'avviso che il passato non garantisce il futuro. Il tetto della piattaforma per
  ordine resta un rifiuto del motore: il modulo di avvio avvisa prima, non cambia la dimensione. Sortino, profit factor,
  esposizione, commissioni e funding stanno per ora solo nel dettaglio dei backtest del Lab.
- **Nota 4-11 (2026-12-23):** un wallet non si elimina finché ha bot attivi o in pausa, anche in paper, o un bot live che
  il motore sta ancora chiudendo: i bot sparirebbero con lui, e una posizione resterebbe senza le uscite del motore. La
  pubblicazione è pronta nel Lab, ma l'operatore ha scelto di non pubblicare per ora nessuna strategia.

### Fasi di mercato (direzione dell'utente, 2026-12-17)
- Ogni strategia **dichiara le fasi per cui è pensata** (ribasso, laterale, rialzo; più avanti anche "minimo" e
  "massimo" come fasi di transizione), e il catalogo lo mostra.
- Il backtest riporta i risultati **anche per fase**, con il regime dell'ADR 0034 (BTC e la moneta del mercato,
  medie a 50 e 200 giorni) calcolato sulle stesse candele: una strategia di trend che perde in laterale lo dice.
- Il regime è anche un **blocco delle condizioni** (es. "entra long solo se il regime non è ribasso"), così una
  strategia si spegne da sola nelle fasi sbagliate.
- Il catalogo crescerà con strategie per fasi diverse; la prima (trend following) le attraversa, ed è il banco di
  prova dei blocchi.

### Backup
Prima dei bot live, i backup del database sono attivi (aggiornamento del 2026-12-17 dell'ADR 0013): sul VPS,
scaricabili dalla pagina operatore, con un avviso se mancano.

## Alternative scartate
- **Un tipo di mandato nuovo per i bot** (senza fascia di prezzo, o rinnovato dal motore): cambierebbe il signer, con
  riavvio e sblocco, e un mandato che si rinnova senza passkey è un mandato che un'API compromessa può allungare.
- **Mandato senza scadenza:** un bot dimenticato aprirebbe posizioni per sempre; 30 giorni e un tocco per rinnovare
  costano poco.
- **Bot su più mercati o più wallet:** contabilità e rischio più complessi; con un mercato per bot l'utente che ne
  vuole due usa due wallet. Si riprende con i sotto-conti (ADR 0042).
- **Decidere a ogni tick:** latenza e costi di Hyperliquid (azioni contate per indirizzo) per un vantaggio che le
  strategie del primo catalogo non hanno; le uscite seguono già il prezzo.
- **Solo candele di Hyperliquid:** pochi mesi di storia in 1h, troppo pochi per vedere più fasi di mercato.
- **Backtest con un motore esterno** (Backtrader, vectorbt, Freqtrade): un altro linguaggio e un altro codice da
  quello che gira live; con il passo puro backtest e live sono lo stesso codice.
- **Paper obbligatorio per gli utenti:** ripete un collaudo che l'operatore ha già fatto.
- **Indicatori e strategie dentro `core`:** `core` resterebbe il posto di tutto; un pacchetto a sé tiene separato il
  dominio delle strategie e lo fa importare solo a chi lo usa.

## Conseguenze
- Un pacchetto nuovo (`strategies`) e tabelle nuove: del tenant con RLS forzata (`bots`, `bot_state`, la curva del
  capitale), globali con il ruolo dedicato (`market_candles`, `strategy_runs`, `strategy_versions`).
- `trade_orders.origin` ammette `bot`, e ordini e fill portano l'id del bot.
- Il rinnovo del mandato ogni 30 giorni (o prima, se il prezzo esce dalla fascia) è un tocco in più per l'utente.
- Le candele di Binance entrano nel worker come fonte in più (già usata per funding e grafici).
- La prima strategia richiede almeno due settimane di calendario (7 giorni di paper e 7 di live sull'operatore)
  prima di essere pubblicata.

## Quando rivederla
- Se il rinnovo del mandato pesa troppo all'utente (fascia o scadenza più larghe, con un tetto più basso).
- Quando servono ingressi al tick, più mercati per bot o più bot per wallet (sotto-conti).
- Quando arrivano strategie sugli swap (DCA spot) o su due gambe (funding, Agents 5): mandati di swap e intenti
  composti.
- Se il backtest e il paper divergono troppo dal live: si rivede il modello dei costi.
- Prima di aprire Agents ad altri utenti: mandati firmati con la passkey (ADR 0042).
