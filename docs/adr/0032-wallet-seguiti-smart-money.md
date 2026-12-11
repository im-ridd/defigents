# 0032 — Wallet seguiti (Smart Money): Hyperliquid ed EVM

- **Stato:** Accettato (2026-12-05: 30 wallet per workspace, deploy a fine SM-1d, scoperta già nella prima versione)
- **Data:** 2026-12-05
- **Base:** [ricerca 03 e spike SM-0](../research/03-smart-money.md) · [piano](../piani/fase-smart-money.md) ·
  [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0003](0003-identificativi-e-importi.md) ·
  [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) ·
  [ADR 0017](0017-storico-transazioni.md)

## Contesto
L'utente vuole una sezione "Smart Money" per vedere posizioni e mosse di wallet bravi, e in futuro copiarli.
Scelte dell'utente (2026-12-05): **Hyperliquid ed EVM**, **budget zero**. Lo spike SM-0 ha mostrato che:
- su Hyperliquid posizioni, trade e curva del conto di qualsiasi indirizzo si leggono gratis dall'API `info`;
- per chi tiene le posizioni ore o giorni basta leggere ogni pochi minuti, senza websocket;
- scegliere i trader da una classifica recente è una scommessa sul trend: la scoperta e il punteggio (SM-2) sono un
  problema a parte, mentre **seguire wallet scelti** serve subito ed è la base di tutto il resto.

Questo ADR copre **SM-1: seguire wallet e vederne le mosse, e trovare chi seguire**. L'utente (2026-12-05) vuole
che la sezione abbia qualcosa da guardare anche senza wallet aggiunti: chi non sa chi seguire deve trovare nella
app un'analisi dei trader più interessanti. Il punteggio raffinato dal test in avanti e il copy simulato avranno
ADR propri.

## Decisione

### Wallet seguiti separati dai wallet propri
- Un wallet seguito è un **indirizzo 0x** con un nome e una nota. L'app lo cerca da sola su Hyperliquid (conto perp)
  e sulle reti EVM dove è attivo: l'utente non sceglie dove.
- **Non entra mai** nel patrimonio, nel PnL, in Earn, in Activity né nelle pagine delle coin del workspace.
- Tabella del tenant `followed_wallets` (RLS forzata): `id`, `address`, `label`, `note`, `created_at`. Unica per
  tenant su `address`. Al massimo **30 wallet seguiti per workspace**, per restare nei limiti gratuiti dei fornitori.

### I dati di un indirizzo pubblico sono globali
Se due workspace seguono lo stesso trader, lo si legge una volta sola. Tabelle globali (ADR 0004), che
`defigents_app` può solo leggere, scritte dal worker tramite funzioni `SECURITY DEFINER` di un nuovo ruolo
`defigents_tracker` (`NOLOGIN`, senza `BYPASSRLS`), come per `defigents_refdata` (ADR 0008):
- `tracked_addresses`: indirizzo, da quando è seguito, dove è attivo (Hyperliquid, reti EVM), ultimo
  aggiornamento ed errore per fonte;
- `tracked_perp_positions`: posizioni aperte su Hyperliquid (coin, lato, dimensione, prezzo di ingresso, valore,
  PnL non realizzato, leva, prezzo di liquidazione), sostituite a ogni lettura;
- `tracked_balances`: ultimi saldi EVM per rete e asset;
- `tracked_events` (**hypertable globale**): le mosse, una riga per ordine eseguito o transazione. Campi: tempo,
  indirizzo, fonte (`hyperliquid` o rete EVM), tipo (`open`, `increase`, `reduce`, `close`, `flip` per i perp;
  `swap`, `send`, `receive` per gli EVM), asset, quantità, prezzo, valore in dollari, PnL realizzato, hash. Sono
  abbastanza fini da poterle rigiocare nel copy simulato (SM-3);
- `tracked_sync`: avanzamento dello storico EVM per indirizzo e rete (stato opaco dell'adapter, come
  `history_sync`).

Quando un workspace segue un indirizzo, l'API chiama `app.track_address` (di `defigents_tracker`), che crea la riga
globale se manca. Il worker legge gli indirizzi da `tracked_addresses` e, con `app.tracked_followed()` (stesso
proprietario), quali sono ancora seguiti da qualcuno: senza nessuno che li segue smette di leggerli. Nessuna
funzione dice **chi** segue un indirizzo.

L'API mostra a un workspace solo i dati degli indirizzi che segue. Nel database, però, la lista globale dice che
qualcuno segue un indirizzo: è lo stesso livello di riservatezza della tabella `assets`. I wallet propri non
finiscono mai nelle tabelle globali.

### Hyperliquid
- **Nuovo pacchetto `packages/hyperliquid`** (sola lettura dell'API `info`, senza chiave) e **nuova capacità
  `PerpAccountReader`** in `core`: posizioni aperte, trade da una data, curva di valore e PnL del conto. Ha la sua
  suite di contract test in `@defigents/providers/testing`; le fixture si registrano sul vault pubblico HLP.
- I trade si leggono con `userFillsByTime` e `aggregateByTime`. I parziali dello stesso ordine diventano un evento,
  il cui tipo viene da `dir` e dalla posizione di partenza.
- Il limite di Hyperliquid (1.200 di peso al minuto per IP) è un budget del registro, come le quote di Zerion.
- **Identificativi** (ADR 0003): Hyperliquid è una sede di trading, non una catena. Rete `venue:hyperliquid`,
  asset perp `venue:hyperliquid/perp:BTC`. I mercati HIP-3 usano il punto al posto dei due punti
  (`perp:xyz.TSLA`), perché CAIP-19 non li ammette. Prezzi e dimensioni sono `DecimalString`, mai `number`.

### EVM
- Lo storico usa la capacità `HistoryProvider` esistente con un **limite inferiore nuovo**: `HistoryRequest.notBefore`.
  L'adapter non legge prima di quella data e considera lo storico completo quando ci arriva. Per un wallet seguito
  il limite è il giorno in cui si comincia a seguirlo: niente riempimento all'indietro, che per una balena vorrebbe
  dire migliaia di transazioni e la ricerca dei nonce. Il contract test verifica il limite.
- Nella prima versione solo le reti servite da Alchemy (scoperta con `ChainActivityProvider` una volta al giorno).
- Le transazioni diventano eventi:
  - gli swap sono "venduto X, comprato Y";
  - invii e ricezioni contano solo sopra una soglia di valore;
  - spam e polvere sono filtrati con le regole che esistono già.
- Il valore in dollari è il prezzo del momento quando c'è (storico prezzi), altrimenti il prezzo di oggi, e
  l'evento è segnato come approssimato.

### Scoprire chi seguire
Lo spike dice che "i primi della classifica del mese" sono soprattutto chi è nel trend giusto. Per questo la
scoperta **non dà un unico punteggio**: mostra più "lenti" con le metriche che le spiegano, e lo dice chiaramente.
- **Fonte principale: la classifica pubblica di Hyperliquid**, scaricata una volta al giorno (~40 MB, nessuna
  chiave). Si tengono i conti da almeno 25.000 dollari attivi nell'ultimo mese, senza filtrare sul PnL recente per
  non tenere solo il trend. Tabella globale `trader_candidates`: PnL, ROI e volume su giorno, settimana, mese e
  sempre, nome pubblico, fonti, e i campi dell'analisi sotto.
- **Analisi** (lavoro giornaliero, distribuito nella giornata, con il budget di peso di Hyperliquid) dei circa 300
  candidati più promettenti:
  - dalla curva del conto (`portfolio`): quindicine in profitto sulle ultime sei, rendimento a 30 e 90 giorni,
    drawdown massimo;
  - dalle posizioni: direzione (long, short, neutrale) e leva;
  - da una settimana di trade: stile (tiene posizioni, swing, day trader, scalper, market maker o bot), trade al
    giorno, tenuta mediana.

  Le formule sono funzioni pure in `core`, le stesse dello spike.
- **Lenti nell'interfaccia:**
  - **Costanti** (predefinita): più quindicine in profitto e drawdown contenuto;
  - **Migliori del mese**: con l'avviso che riflette il trend del momento;
  - **Smart money Nansen**, se c'è la chiave: la lista "Smart HL Perps Trader", 5 crediti al giorno, e la classifica
    smart money EVM, altri 5 crediti, nei 10 gratuiti;
  - filtri per stile, direzione e dimensione del conto.

  Bot, market maker e trader troppo attivi per essere seguiti sono nascosti per impostazione predefinita.
- **Ogni candidato ha una pagina** con curva del PnL, metriche, posizioni attuali e il pulsante "Follow", la stessa
  dei wallet seguiti.
- Per gli EVM non c'è una fonte gratuita valida (spike SM-0): nella prima versione solo la classifica di Nansen se
  c'è la chiave. Le lenti si correggeranno con il test in avanti (19/12, 02/01).
- Nansen ha un adapter suo (`packages/adapters-smart-money`), dietro una capacità della scoperta. Il resto
  dell'app non sa da dove arrivano i candidati.

### Tempi del worker
- Hyperliquid: posizioni ogni minuto (peso 2 a indirizzo), trade ogni 2 minuti, curva del conto ogni ora.
- EVM: storico ogni 15 minuti, come per i wallet propri; saldi ogni ora; reti attive ogni giorno (dal 2026-12-12 lo storico si legge quando i saldi si muovono, vedi in fondo).
- Code proprie, così i wallet seguiti non rallentano quelli propri.

### Interfaccia
Nuova sezione **Smart Money** nella barra delle sezioni (quarta voce, anche nella barra in basso sul telefono):
- **Discover**: le lenti sui candidati, utile anche senza wallet seguiti (è la pagina iniziale finché non se ne segue
  uno);
- un feed delle mosse di tutti i wallet seguiti, con filtri per fonte, tipo e valore minimo;
- la lista dei wallet seguiti: nome, valore del conto, posizioni aperte in breve, PnL a 7 e 30 giorni;
- la pagina di un wallet seguito: posizioni, saldi, curva del PnL, mosse;
- l'aggiunta: indirizzo e nome. L'app dice dove ha trovato attività.

## Note di implementazione (SM-1b, 2026-12-05)
- Il limite di 30 e la registrazione in `tracked_addresses` li fa il database con due trigger su
  `followed_wallets`, così l'API non può dimenticarli; l'indirizzo di un wallet seguito non si cambia (si possono
  cambiare solo nome e nota).
- Le curve dei seguiti stanno in `tracked_addresses` (JSON con decimali esatti come stringhe), con il PnL a 7 e
  30 giorni già calcolato per la lista. Le posizioni e le curve dei candidati non si salvano: la pagina di un
  candidato le chiederà al worker al momento (SM-1d).
- Il rendimento a 30 e 90 giorni si divide per il maggiore tra il valore del conto all'inizio e alla fine: con un
  piccolo conto riempito da depositi la prova dal vivo dava un +12.748%.
- Due code: `smart-money` (posizioni, trade, curve dei seguiti) e `smart-money-discovery` (classifica e analisi,
  5 candidati ogni 10 minuti), con lo stesso budget di peso.
- Prima lettura dei trade: l'ultima settimana, così il feed non è vuoto il giorno in cui si segue un trader.

## Note di implementazione (SM-1c, 2026-12-05)
- Le liste di Nansen (Hyperliquid ed EVM) stanno in `smart_money_lists`, una per fonte, sostituita ogni giorno;
  una risposta vuota lascia quella del giorno prima. Due chiamate al giorno (5 crediti l'una, i 10 del piano
  gratuito), senza tentativi ripetuti: il limite lo fa il gate del fornitore.
- Le mosse EVM stanno in `tracked_events` come quelle perp, con la quantità **con segno** (negativa se esce dal
  wallet); uno swap è una riga per asset ("venduto X, comprato Y"), con `ref` = hash e asset. Il valore in USD usa
  il prezzo del momento della lettura: le mosse lette più di un'ora dopo sono segnate `approximate`.
- Si mostrano solo swap, invii e ricezioni riusciti, senza spam e asset di decimali ignoti, se qualcosa di prezzato
  vale almeno 100 $; i saldi sotto 1 $ o senza prezzo non si salvano.
- Per i seguiti EVM solo Alchemy (`AlchemyHistory` con `notBefore`, attività via RPC, saldi Alchemy): Zerion e lo
  storico da explorer leggerebbero tutto all'indietro o consumerebbero il budget dell'utente. Terza coda
  `smart-money-evm`, così una lettura EVM lenta non ritarda le posizioni Hyperliquid.

## Note di implementazione (SM-1d, 2026-12-06)
- La pagina di un trader è una sola per seguiti e candidati (`/smart-money/trader?address=0x…`). Per un candidato
  non seguito conto, posizioni e curve le legge il worker al momento (lavoro `trader-account` della coda
  `lookups`, come le altre ricerche dell'API): l'API non chiama Hyperliquid e i dati di chi non si segue non si
  salvano.
- Seguire un wallet avvia subito le prime letture (reti EVM, mosse, saldi, curve) con un `jobId` per finestra di
  10 secondi e un ritardo fino alla fine della finestra: più wallet seguiti di fila condividono una lettura, e
  nessuno resta fuori da un lavoro già partito.
- Il feed raggruppa gli eseguiti dello stesso ordine (stesso wallet, fonte, asset, tipo e lato, a meno di 15
  minuti l'uno dall'altro) in una riga con i totali; il raggruppamento è solo di presentazione, nel web.
- Errori: `ALREADY_FOLLOWED` e `FOLLOW_LIMIT` (409), mappati dagli SQLSTATE 23505 e 54000 dei trigger.
- I saldi dei wallet seguiti si prezzano con tutte le fonti tranne CoinGecko (`trackedPrices` nel worker): il suo
  budget mensile resta per le coin dell'utente ([ADR 0005](0005-fornitori-dati-v1.md)).

## Note di implementazione (SM-2h-4, 2026-12-08)
- I vault di Hyperliquid sono conti come gli altri: si leggono, si analizzano e si seguono per indirizzo. Il
  file pubblico dei vault (`stats-data.hyperliquid.xyz/Mainnet/vaults`, ~14 MB, non documentato come la
  classifica) si legge una volta al giorno insieme alla classifica, con la capacità `VaultListProvider`
  (`HyperliquidVaults`): restano i vault aperti, senza le strategie interne di HLP (`child`), e dai 100.000 $ di
  depositi in su (`isListedVault`, una settantina).
- Niente tabella nuova: i candidati che sono vault portano nome, leader, depositi e APR in quattro colonne di
  `trader_candidates`, scritte da `app.replace_trader_candidates` (vincolo: o tutte o nessuna). Un vault che non è
  in classifica non entra (senza i numeri della classifica non c'è la scheda).
- I vault passano primi nell'ordine di analisi (`vaultsFirst`), così la lente "Vaults" (depositi, rendimento a 90
  giorni, caduta massima) è completa dal primo giorno. Nella lente non si nascondono bot e market maker: i vault
  sono pochi e spesso automatici per scelta di chi deposita.
- Se il file dei vault non si legge, la classifica si salva lo stesso (senza vault) e il lavoro fallisce dopo,
  così la pagina admin lo mostra. L'APR arriva come numero JSON: si tiene a quattro decimali di frazione.

## Alternative scartate
- **Wallet seguiti come `wallets` con un tipo nuovo:** riusa tutto, ma ogni somma (home, PnL, Earn, Analytics,
  coin, snapshot) dovrebbe escluderli, e uno sbaglio mescola i soldi di altri nei propri. Inoltre lo stesso trader
  sarebbe letto una volta per workspace, e lo storico verrebbe riempito all'indietro per intero.
- **Nansen o Arkham come fonte delle mosse:** a pagamento. Nansen gratuito ha 10 crediti al giorno e su EVM ha
  dati scarsi (spike SM-0). Si usa solo nella scoperta, se c'è la chiave.
- **Un unico punteggio "migliori trader":** con due mesi di dati e un solo regime laterale non è difendibile (spike
  SM-0). Meglio lenti esplicite, finché il test in avanti non dice quale funziona.
- **Websocket di Hyperliquid:** per le mosse dei trader che tengono le posizioni non serve. Si rivaluta con il copy
  vero.
- **Salvare i trade grezzi:** gli eventi aggregati per ordine bastano per il feed e per il copy simulato.

## Conseguenze
- Il file della classifica non è documentato: se cambia formato, la scoperta si ferma (contract test e avviso nella
  pagina admin), mentre i wallet seguiti continuano con l'API documentata. Il download giornaliero pesa ~40 MB e
  qualche centinaio di MB di memoria per pochi secondi: da misurare sul VPS.
- Un ruolo, sei tabelle globali (una hypertable) e una del tenant: i test di guardia vanno aggiornati
  (`GLOBAL_TABLES`, `GLOBAL_HYPERTABLES`, `DEFINER_OWNERS`).
- `notBefore` tocca gli adapter dello storico EVM: gli altri lo ignorano finché non servono ai wallet seguiti.
- Il pacchetto Hyperliquid servirà anche a leggere il conto perp dell'utente (Fase 3, sessione dedicata) e, più
  avanti, all'esecuzione con agent wallet.
- Uso dei fornitori: 30 indirizzi Hyperliquid stanno sotto il 10% del limite; gli EVM attivi pesano sul budget di
  Alchemy, da guardare nella pagina admin.

## Quando rivederla
- Con il copy vero (tempo reale, websocket, esecuzione).
- Se il SaaS porta molti workspace: limiti per piano, fornitori a pagamento.
- Se Hyperliquid cambia l'API `info` o i limiti.

## Aggiornamento 2026-12-09 — Discover senza lenti

- **Decisione (richiesta dell'utente):** niente più lenti né sottosezioni. Discover è **una sola lista** di conti
  Hyperliquid con un ordinamento a scelta, **Steady** (predefinito, solo i conti già analizzati) o **Hot this month**.
  Vault e trader di Nansen stanno nella stessa lista con il loro badge; due filtri, "Only Nansen smart money" e
  "Only vaults", li mostrano da soli. I vault non si nascondono mai, qualunque sia il loro stile.
- **La lista EVM di Nansen esce da Discover:** 15 wallet che non sono trader Hyperliquid e non hanno le stesse
  metriche. Resta nel database, ed è ancora l'etichetta Nansen di un indirizzo quando c'è.
- **Analisi:** i trader di Nansen su Hyperliquid passano subito dopo i vault nell'ordine di analisi (`movedFirst`),
  così entrano nella classifica Steady. Quelli che non sono nella classifica di Hyperliquid (circa 40 su 200, conti
  sotto i 25.000 $) restano fuori dalla lista.
- **API:** `GET /discover` prende `sort` (`steady` | `month`) e i flag `nansen` e `vaults` al posto di `lens` e
  `scope`.

## Aggiornamento 2026-12-12 — mosse lette quando i saldi si muovono

Come per i wallet propri (ADR 0017, aggiornamento del 2026-12-12): la lettura oraria dei saldi confronta le
quantità con quelle salvate, e su una rete che si è mossa legge subito le mosse. Il giro delle mosse ogni 15 minuti
legge solo le reti ancora da completare (fino al giorno in cui l'indirizzo è stato seguito), quelle col giro
giornaliero di sicurezza e quelle in errore da almeno un'ora. Le mosse arrivano quindi entro l'ora invece che entro
15 minuti, ma un indirizzo fermo non costa più niente.
