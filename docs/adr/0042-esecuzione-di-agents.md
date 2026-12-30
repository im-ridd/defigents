# 0042 — Esecuzione di Agents: piattaforme, mandati di firma, ordini e motore

- **Stato:** Accettato (2026-12-17, a fine Agents 3; proposto il 2026-12-15)
- **Data:** 2026-12-15
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) (capacità) · [ADR 0003](0003-identificativi-e-importi.md)
  (importi) · [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (custodia, signer, policy) ·
  [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (Agents, strategie curate, motore) ·
  [ADR 0041](0041-sblocco-del-signer-della-piattaforma.md) (sblocco dell'operatore) · brief esterno analizzato:
  [ricerca 04](../research/04-brief-esterno-motore-agents.md) · piano: [Agents 3](../piani/fase-agents-3.md)
- **Modifica:**
  - **ADR 0040:** la chiave di sola operatività (agent wallet di Hyperliquid e simili) sta **nel signer**, non nel
    motore; l'ordine del catalogo diventa ordini → funding → task degli airdrop (era ordini → airdrop → funding).
  - **ADR 0039 e piano Agents 2:** la pausa non blocca più ogni firma; blocca il rischio nuovo (sezione "Pausa e
    blocco").
  - **Brief §5:** `VenueAdapter.placeOrder` non firma (produce l'azione da firmare); `Strategy.onEvent` diventa una
    funzione pura e sincrona.

## Contesto
Agents 1 e 2 sono fatti: wallet gestiti, signer isolato senza internet che firma solo richieste con uno scopo
(`transfer`), rubrica dei prelievi, pausa, registro delle operazioni. Il passo successivo è operare sulle
piattaforme. Le richieste dell'utente (2026-12-15):
- gli **swap** servono per gestire lo spot e vanno previsti da subito;
- **più perp DEX**, non solo Hyperliquid;
- la **testnet di Hyperliquid** per provare gli ordini;
- il **funding prima** dei task degli airdrop;
- gli **avvisi Telegram** si iniziano ora.

Un brief esterno (ChatGPT, ricerca 04) chiede in più robustezza su disconnessioni, riavvii, ordini parziali, doppioni,
riconciliazione, contabilità per strategia, costi reali nei backtest, liquidazioni, kill switch e permessi di firma
specifici per tipo di operazione. Quasi tutti i principi stanno già nell'ADR 0040; mancano le risposte ai problemi
concreti del nostro sistema:
- il signer non ha internet né prezzi, quindi non può giudicare se un ordine "ha senso";
- gli ordini automatici partono senza l'utente davanti: niente passkey;
- una chiave di sola operatività non può prelevare, ma **può perdere i fondi**: ordini fatti apposta contro un
  complice su un mercato poco liquido;
- la pausa di oggi blocca ogni firma, anche quelle che chiuderebbero una posizione;
- due modelli di esecuzione diversi: libro degli ordini (perp DEX, spot di Hyperliquid) e swap su una route
  (aggregatori, senza ordini veri);
- il motore importa i pacchetti del workspace, quindi riparte a ogni deploy.

## Decisione

### Due modelli di piattaforma, un solo gestore degli ordini
- **Libro degli ordini** (`VenueAdapter`, una capacità per piattaforma, con contract test): perp e spot con ordini
  veri. Ogni adapter dichiara cosa sa fare (`VenueFeatures`): limit, post-only, reduce-only, trigger nativi (take
  profit e stop), trailing nativo, TWAP, id dell'ordine scelto dal cliente, cancellazione programmata, sotto-conti,
  chiavi di sola operatività, testnet.
  - Prima **Hyperliquid**.
  - La seconda piattaforma si sceglie nello spike di Agents 3. Criteri: chiave di sola operatività, schema di firma
    che il signer sa verificare con le librerie che ha, testnet, API pubblica stabile, interesse per i punti.
- **Swap** (`SwapRouteProvider`, capacità per famiglia): preventivo → route → transazione non firmata. **Jupiter**
  su Solana e un aggregatore EVM scelto nello spike. La scelta tra le route è una funzione pura in `core` (idea già
  provata in CRYPTO MANAGER).
- **Un gestore degli ordini** (Order Manager) sopra i due modelli. Riceve un **intento** (mercato, lato, quantità,
  tipo, vincoli) e lo esegue in uno di due modi:
  - **nativo**, quando la piattaforma ha quel tipo d'ordine: resta attivo anche se il nostro server cade;
  - **sintetico**, quando non c'è (trailing su Hyperliquid, qualunque limit o stop sugli swap): il motore guarda il
    prezzo e allo scatto manda un ordine o uno swap.
- **Ogni posizione su un perp ha sempre uno stop nativo** sulla piattaforma, anche quando lo stop vero è
  sintetico (allora quello nativo è una rete di sicurezza più larga).
- **Intenti composti** per le strategie su più gambe (funding spot contro perp, perp contro perp tra piattaforme).
  Hanno una regola di copertura: se una gamba non si esegue entro un tempo, si ritenta dentro un limite di prezzo
  oppure si chiude l'altra.
- Il **CEX con chiavi di trading** resta fuori (ADR 0027: chiavi in sola lettura; ADR 0040: "tutto in casa").

### Il signer: chiavi di sola operatività, scopi nuovi, mandati
- **Tutte le chiavi stanno nel signer.** Anche le chiavi di sola operatività: il signer le genera, le cifra come le
  altre (envelope dell'ADR 0039, KEK dell'ADR 0041) e le autorizza sulla piattaforma con una firma della chiave
  principale. Il motore non vede mai una chiave. Il vantaggio della chiave di sola operatività resta: un errore
  nello scopo degli ordini non può produrre un prelievo, perché la piattaforma stessa non lo accetta da quella
  chiave, e la chiave si revoca.
- **Il signer riceve l'azione strutturata, non byte opachi**, quando la piattaforma firma messaggi e non
  transazioni (Hyperliquid: EIP-712). Controlla l'azione, la codifica e la firma da sé, così firma solo ciò che ha
  controllato.
- **Scopi nuovi**, ognuno con il suo decodificatore e la sua policy:

  | Scopo | Chiave | Cosa controlla il signer |
  |---|---|---|
  | `venue-deposit` | principale | trasferimento verso il contratto di deposito della piattaforma (costante nel signer, per rete) |
  | `venue-withdraw` | principale | prelievo solo verso l'indirizzo del wallet stesso |
  | `venue-agent` | principale | autorizzazione o revoca di una chiave di sola operatività generata dal signer |
  | `venue-order` | sola operatività | mercato, lato, quantità, prezzo limite, reduce-only, leva: dentro un mandato |
  | `venue-cancel` | sola operatività | sempre ammesso |
  | `approve` | principale | importo esatto, spender nella lista dei router della rete; mai illimitato |
  | `swap` | principale | router nella lista, destinatario uguale al wallet, token e quantità dentro un mandato, minimo ricevuto non sotto il prezzo peggiore del mandato |

  Entrano solo le route il cui calldata il signer sa decodificare (destinatario, token, importi). Un aggregatore
  che non lo permette non si usa.
- **Mandato** (`trade_mandates`, tabella del tenant con RLS forzata): **ogni firma che apre rischio deve stare
  dentro un mandato attivo**.
  - Contiene wallet, piattaforma o rete, mercati o asset ammessi, lato, quantità massima per ordine e totale (in
    unità esatte; su Hyperliquid il nozionale in USDC si ricava dall'ordine stesso, prezzo limite × quantità),
    prezzo peggiore accettato dove ha senso, leva massima, scadenza, e chi l'ha creato.
  - Nasce da un'azione dell'utente con la passkey:
    - un ordine manuale crea un mandato monouso;
    - stop, take profit e trailing impostati dall'utente creano un mandato reduce-only sulla posizione;
    - un bot avviato dall'utente (Agents 4) ha come mandato il suo budget.
  - Il signer lo legge da sé (sola lettura, come la rubrica) e tiene il conto di ciò che ha già firmato dentro
    ogni mandato, in una tabella che scrive solo lui.
- **Ridurre il rischio è sempre ammesso:** cancellazioni e ordini reduce-only si firmano senza mandato e anche con
  il wallet in pausa. Sugli swap una "riduzione" non si riconosce dai byte: l'uscita verso una stablecoin è coperta
  dal mandato dello stop che l'utente ha impostato.
- **Tetti della piattaforma nella configurazione del signer**, non nel database: nozionale massimo per ordine e per
  giorno per wallet, firme al minuto. Nessun mandato li supera. Sono l'ultimo freno se l'API o il motore sono
  compromessi.
- **Un token per chiamante:** il signer distingue API e motore.
  - Il motore può chiedere solo `venue-order`, `venue-cancel`, `swap` e `approve`.
  - Invii, prelievi, depositi, creazione ed esportazione restano dell'API.
- **Rischio che resta:** un'API compromessa può scrivere un mandato. Lo limitano:
  - i tetti della piattaforma;
  - i mercati ammessi (solo quelli delle strategie, liquidi);
  - la riconciliazione, che riconosce ordini sconosciuti;
  - un avviso Telegram a ogni mandato nuovo.
- **Ogni piattaforma o route nuova** aggiunge un decodificatore al signer: l'immagine cambia e dopo il deploy serve
  lo sblocco dell'operatore (ADR 0041). È voluto: le piattaforme si aggiungono di rado.

### Pausa e blocco
- **Pausa** (del bot, del wallet, "Pause all" dell'utente): **niente rischio nuovo**.
  - Il signer rifiuta gli ordini che aprono, gli swap fuori dai mandati di uscita e gli invii.
  - Ammette cancellazioni e reduce-only.
  - Il motore, con un bot in pausa, smette di aprire. Con **"Flatten"** chiude anche le posizioni.
- **Blocco del signer** (dell'operatore, o dopo un riavvio): nessuna firma. Restano a proteggere solo gli ordini
  nativi già sulla piattaforma: per questo ci sono sempre.
- Riprendere chiede la passkey (ADR 0039); fermare no.

### Il motore (`apps/engine`)
- **Processo sempre acceso, container a sé.** Sta sulla rete interna del signer, con il suo token. Accede ai dati
  del tenant con `withTenant`, come il worker.
- **Un solo motore per wallet alla volta:** un lease nel database per wallet, con scadenza rinnovata. Durante un
  deploy il vecchio e il nuovo motore non lavorano mai sugli stessi wallet, quindi niente ordini doppi. Gli stessi
  lease permettono più motori che si dividono i wallet, quando ne servirà più di uno.
- **Dati in streaming** (`MarketStream`, capacità per piattaforma, sopra `StreamSocket` dei `providers`): prezzi,
  libro, scambi, candele, eventi dell'account.
  - Ogni flusso ricorda l'ora dell'ultimo messaggio. Oltre la soglia il mercato è **vecchio**: niente ingressi; le
    uscite sintetiche leggono il prezzo via REST.
  - Dopo ogni riconnessione: fotografia via REST e riconciliazione.
  - Gli eventi dell'account in streaming accelerano; la verità è la lettura REST.
- **Strategie come funzioni pure:** `step(stato, evento) → { stato, intenti }`, sincrona, senza I/O né orologio (il
  tempo arriva nell'evento).
  - Paper, live, backtest e replay usano lo stesso codice.
  - Lo stato si salva dopo ogni passo che produce intenti, e a intervalli.
- **Risk engine separato dalla strategia,** tra intento e ordine. Controlla:
  - budget e mandato;
  - perdita massima del giorno e totale;
  - esposizione per mercato;
  - prezzo dentro una banda rispetto al mark;
  - freschezza dei dati;
  - distanza dalla liquidazione dopo l'ordine;
  - ordini al minuto.

  Un rifiuto è un evento registrato, non un errore.
- **Ciclo di vita dell'ordine** (macchina a stati pura in `core`): `pending → submitted → open → partially_filled →
  filled | cancelled | rejected | expired`, più `unknown` quando un invio scade senza risposta.
- **Niente doppioni:**
  - l'ordine si scrive nel database con il suo id cliente **prima** di firmarlo e inviarlo (come l'hash in
    `agent_operations`);
  - se l'invio scade, si chiede alla piattaforma per id cliente prima di qualunque nuovo tentativo: mai un reinvio
    alla cieca;
  - per gli swap, un invio alla volta per wallet e rete (nonce), hash salvato prima della trasmissione; uno swap
    `dropped` richiede un preventivo nuovo e un intento nuovo.
- **Ordini parziali:** la posizione nasce dai fill, non dall'ordine. Take profit e stop seguono la quantità
  eseguita; il resto si cancella o resta, come dice l'intento.
- **Riconciliazione** ogni minuto, dopo ogni riconnessione e all'avvio prima di agire: ordini aperti, posizioni,
  saldi, fill dall'ultimo visto.
  - Ha ragione la piattaforma ("la chain è la verità"); ogni differenza resta registrata.
  - **Un ordine o una posizione sconosciuti** sul conto di un wallet gestito vogliono dire una chiave usata da
    altri: pausa del wallet e avviso.
- **Cancellazione programmata** (dead man's switch) dove la piattaforma la offre: se il motore tace, la piattaforma
  cancella gli ordini aperti che non proteggono. Da verificare nello spike.
- **Riavvii normali, non eccezioni:**
  - SIGTERM: il motore smette di produrre intenti, attende gli invii in corso, salva ed esce;
  - all'avvio: lease, stato salvato, riconciliazione, poi operatività.
- **Percorso caldo senza code:** motore → signer → piattaforma, con connessioni tenute aperte. La latenza di ogni
  ordine si misura (intento → firma → accettazione → fill).
- **Ordini dall'API:** l'API scrive l'ordine o il mandato nel database (la verità) e avvisa il motore con un
  messaggio su Valkey; il motore all'avvio rilegge comunque tutto ciò che è in attesa.

### Contabilità per bot
- Ogni ordine porta il suo bot (vuoto per gli ordini manuali). I fill registrano prezzo e commissioni esatti. I
  pagamenti di funding si leggono per conto e vanno alla posizione: un wallet serve un bot alla volta (ADR 0040),
  quindi l'attribuzione è univoca.
- Risultato di un bot = realizzato (costo medio, come l'[ADR 0028](0028-profitti-e-perdite.md)) + non realizzato al
  mark − commissioni ± funding − gas degli swap. Depositi e prelievi non sono profitto.
- I sotto-conti delle piattaforme permetterebbero più bot sullo stesso wallet senza mescolare il margine: da
  rivalutare più avanti, non ora.

### Backtest e paper
- **Dati:** candele per piattaforma e mercato (`market_candles`, ipertabella globale) e storico del funding per
  mercato. `price_candles` resta per i grafici: è per asset, solo 1h e 1d.
- **Costi espliciti:**
  - commissioni della fascia reale;
  - slippage in punti base, che cresce con la quantità rispetto al volume della candela;
  - funding a ogni ora;
  - gas degli swap;
  - un evento di ritardo tra decisione ed esecuzione: mai eseguito al prezzo di chiusura della candela che ha
    deciso.
- **Paper:** il motore vero, con un esecutore simulato sugli stessi flussi live.

### Liquidazioni
- Per ogni posizione: prezzo di liquidazione della piattaforma e distanza, in % e in multipli di ATR.
- Soglie: prima un avviso, poi la riduzione automatica (reduce-only, sempre ammesso).
- Leva massima e margine isolato si fissano nel mandato o nella strategia.

### Testnet
- La **testnet di Hyperliquid** serve per le prove complete degli ordini: motore e signer in locale con
  `HYPERLIQUID_NETWORK=testnet`.
- Il signer di produzione firma solo per la mainnet: lo schema di firma di Hyperliquid distingue le due reti.
- In CI niente chiamate live: fixture registrate dalla testnet o da indirizzi pubblici.

### Avvisi
Gli **avvisi Telegram** (ADR proprio all'inizio del loro blocco) diventano una condizione del primo bot live, non
del paper. Per Agents servono almeno: signer bloccato, mandato nuovo, ordine o posizione sconosciuti, bot in errore,
kill switch scattato, liquidazione vicina. Telegram può solo leggere e ridurre il rischio (brief §7).

### Modello di linguaggio
Resta fuori dal percorso operativo. Può proporre strategie o parametri, che seguono il ciclo dell'ADR 0040
(`draft` → backtest → `paper` → live dell'operatore → `published`). Nessun modello decide un ordine.

### Ordine dei rilasci
1. **Agents 3 — esecuzione** ([piano](../piani/fase-agents-3.md)): avvisi Telegram; spike; dominio degli ordini;
   signer (chiavi di sola operatività, scopi, mandati, pausa nuova); conto Hyperliquid; motore con ordini manuali;
   ordini gestiti dal motore; swap manuali; ordini sintetici sugli swap.
2. **Agents 4 — strategie:** indicatori, condizioni, candele per mercato, backtest, paper, prima strategia curata,
   scheda Bots.
3. **Agents 5 — funding:** spot contro perp su Hyperliquid, poi perp contro perp con la seconda piattaforma.
4. **Agents 6 — task degli airdrop:** swap, bridge e depositi delle schede, con gli scopi del signer già pronti.

### Note dall'implementazione del signer (3-4, 2026-12-15)
- **Limiti di prezzo per mercato.** Il valore di un ordine è prezzo limite × quantità: limita quanto paga un
  acquisto, non quanto regala una vendita a un prezzo basso. Ogni mercato del mandato ha quindi `maxBuyPrice` e
  `minSellPrice`, e una vendita che apre rischio senza prezzo minimo si rifiuta.
- **Il mandato nomina il mercato come lo scrive la piattaforma** (`venueRef`, su Hyperliquid l'indice dell'asset),
  accanto all'asset CAIP: il signer non ha la tabella dei mercati e confronta l'id scritto nell'azione.
- **Il nonce lo sceglie il signer**, con un contatore per indirizzo che firma: nessun chiamante può riusarne uno.
- **In pausa passano anche i prelievi** dalla piattaforma verso il wallet stesso: la destinazione è fissa e i fondi
  tornano a casa. Si fermano depositi, nuove chiavi di sola operatività e cambi di leva.
- **La leva si controlla quando cambia** (`updateLeverage` dentro un mandato, isolata se il mandato non dice
  altrimenti). Il signer non conosce la leva corrente del conto: il motore la imposta prima del primo ordine.
- Firmabili per ora: ordini limit e trigger con id cliente obbligatorio, cancellazioni (per id e per id cliente),
  cancellazione programmata, leva, approvazione della chiave, prelievo, deposito su Bridge2 da 5 USDC in su.
  Trailing e TWAP dopo il giro con i fondi della testnet.

### Note dal conto Hyperliquid del wallet gestito (3-5, 2026-12-15)
- **Le azioni di conto hanno una porta loro** (`VenueAccounts` in `core`: leggere il conto e inviare un'azione già
  firmata), separata da `VenueAdapter`, che resta per ordini e cancellazioni del motore (3-6). Suite di contratto
  `describeVenueAccountsContract`; l'adapter Hyperliquid legge margine, prelevabile, USDC spot, posizioni e API
  wallet approvati (`extraAgents`).
- **"Trading attivo" lo dicono il signer e la piattaforma, non il database:** il signer dà l'indirizzo della chiave
  di sola operatività attiva (`/venues/agent-address`, leggibile anche da bloccato: un indirizzo è pubblico) e il
  trading è attivo solo se Hyperliquid elenca proprio quell'indirizzo fra gli API wallet del conto, non scaduto.
  Nessuna tabella nuova: una chiave rinnovata ma non approvata (invio fallito) si vede subito come "non attivo".
- **La rete la decide una sola variabile**, `SIGNER_VENUE_NETWORK`, letta da signer e API; il worker serve
  entrambe le reti e usa quella scritta nel job. Dal 3-10f la legge anche il worker, solo per il valore orario
  dei conti dei wallet di Agents (`venue_account_values`), che non ha un job dell'API a dirgli la rete.
- **Deposito = invio di USDC su Arbitrum al bridge** con il flusso degli invii di Agents 2 (costruisce e simula il
  worker, firma il signer sulla rotta `venue-deposit`, che accetta solo USDC verso il bridge da 5 USDC). Solo
  mainnet: sulla testnet si usa il faucet.
- **Prelievo verso il wallet stesso**, registrato nel Log come `venue-withdraw` senza hash (lo paga il bridge della
  piattaforma): `confirmed` quando Hyperliquid lo accetta, `sent` se la risposta non arriva in tempo.

### Note dal motore (3-6a, 2026-12-15)
- **Il motore è un servizio a sé** (`apps/engine`), con il ruolo dell'app e `withTenant` come il worker. Quale
  motore serve quale wallet lo dicono i lease in `engine_leases` (tabella globale, scritta solo dalle funzioni
  `app.engine_claim` e `app.engine_release` del ruolo scheduler): lease di 60 s rinnovato ogni 20 s, e il motore
  smette di inviare 15 s prima che scada. Un secondo motore avviato per sbaglio trova i wallet presi e aspetta.
- **Un ordine si scrive come inviato prima che il signer lo veda**, con la scadenza dell'azione (`expiresAfter`,
  20 s). Senza risposta resta `unknown`: la riconciliazione lo cerca per cloid; non trovato dopo la scadenza
  diventa `expired` (mai arrivato). Mai un secondo invio dello stesso ordine; il client HTTP di `/exchange` non
  ripete le chiamate.
- **Il risk engine viene prima del signer**: gli ordini manuali hanno gli stessi limiti dei tetti del signer, la
  fascia di prezzo del 5% dal prezzo medio del websocket e un prezzo non più vecchio di 15 s. Un rifiuto è un
  evento in `trade_events`, non un errore. I limiti di perdita valgono per i bot.
- **Attività altrui = pausa**: un ordine aperto o un trade senza nostro cloid né nostro id della piattaforma mette
  in pausa il wallet, scrive l'audit e avvisa i membri (`agents.trading.foreign`); liquidazioni e ADL non contano.
  Lo spike sulla mainnet (2026-12-16) ha verificato che take profit e stop agganciati tengono il loro cloid.
- **Hyperliquid non rende unico il cloid**: lo stesso ordine mandato due volte resta due volte. Il motore non
  rimanda mai un ordine; per questo è una regola, non una prudenza.
- **Nessun dead man's switch**: `scheduleCancel` si attiva solo dopo 1 milione di dollari di volume. Quando il
  motore è fermo protegge lo stop nativo.
- **Peso di Hyperliquid diviso per IP**: 900 al worker, 300 al motore (`ENGINE_HYPERLIQUID_WEIGHT_PER_MINUTE`).
- **Niente testnet per le prove** (decisione dell'utente): test automatici con risposte simulate e prova vera in
  produzione con pochi dollari.

### Note dagli ordini manuali (3-6b, 2026-12-16)
- **Un mandato monouso per ordine**: l'API lo scrive con gli ordini nella stessa transazione, dopo la passkey. Copre
  un mercato e un lato, con il prezzo peggiore del biglietto (limite, oppure mark ± 1% per un market) e il valore
  dell'ordine come massimo; scade dopo 10 minuti. Take profit e stop sono reduce-only e non ne hanno bisogno.
- **L'API non manda nulla alla piattaforma**: scrive l'ordine (`pending`) e sveglia il motore su Valkey
  (`engine:orders`); se il messaggio si perde, il motore lo trova da sé al giro successivo.
- **Chiudere e cancellare non chiedono la passkey** e passano anche in pausa: riducono il rischio. Chiudere è un
  market reduce-only sulla quantità che la piattaforma dà in quel momento.
- **Le regole dei mercati le legge il worker** (`read-venue-markets`, con i mark) e l'API le tiene 5 s: il calcolo
  del biglietto è in `core`, uguale per API e motore.
- **Un avviso per ogni ordine nuovo** (`agents.trading.order`): chi non l'ha fatto mette in pausa.

### Note dalle uscite gestite (3-7a, 2026-12-16)
- **Ogni uscita gestita lavora con un ordine vero sulla piattaforma** (uno stop, o un market reduce-only per
  l'uscita a tempo) che il motore piazza e sostituisce. Lo stop nuovo va prima; il vecchio si cancella solo quando
  il nuovo risulta aperto. Se il motore si ferma, l'ultimo stop piazzato resta su Hyperliquid.
- **Niente modifiche al signer**: sono tutti ordini reduce-only, che il signer firma senza mandato anche in pausa.
  Per questo il blocco non riavvia il signer.
- **Spostamenti limitati** (almeno 0,2% e al più ogni 30 s): Hyperliquid conta le azioni per indirizzo e uno stop
  che insegue ogni tick consumerebbe il budget.
- **OCO per qualunque piattaforma**: quando la riconciliazione trova la posizione chiusa, le uscite armate prima di
  leggere il conto si chiudono (le gestite qui, le altre con una cancellazione). Quelle agganciate all'entrata le
  cancella Hyperliquid da sé.
- **Più take profit = scalini dopo l'esecuzione**: mandati da soli quando l'entrata è eseguita, cancellati se non
  si è eseguita. Da verificare sulla mainnet se Hyperliquid accetta più figli `normalTpsl`: se sì, si possono
  agganciare tutti.
- **Uscite su posizioni già aperte** (`protect`): senza passkey e anche in pausa, come Close.

### Note dalle emergenze (3-7b, 2026-12-16)
- **Flatten lo fa il motore, non l'API**: l'API scrive una richiesta (`trade_flattens`, una aperta per wallet e
  piattaforma) e sveglia il motore. A ogni giro d'invio il motore chiede la cancellazione di tutti gli ordini del
  wallet (uscite gestite comprese), rilegge il conto e manda un market reduce-only per ogni posizione, nello stesso
  giro. Ripete finché il conto è piatto; dopo 3 minuti o 12 ordini di chiusura si arrende, scrive il motivo (di
  solito il rifiuto dell'ultima chiusura, per esempio il signer bloccato) e avvisa. Così regge un fill parziale, un
  riavvio del motore e un'API che risponde subito.
- **Slippage del 3%** per le chiusure d'emergenza (contro l'1% degli ordini manuali): conta chiudere. Il prezzo vero
  è quello del libro; il 3% è solo il limite peggiore.
- **Flatten del wallet non mette in pausa**; **Flatten all** mette in pausa Agents e poi chiude tutti i wallet attivi.
  Nessuno dei due chiede la passkey. Durante un Flatten il wallet non accetta ordini nuovi (`FLATTEN_IN_PROGRESS`).
- **Guardia della liquidazione nel motore**, ogni 2 s se il wallet ha posizioni: con il prezzo del websocket e le
  posizioni dell'ultima riconciliazione guarda la distanza dalla liquidazione; prima di agire rilegge il conto (il
  prezzo di liquidazione in cross cambia). Avviso sotto il 10% (al più ogni 30 minuti per mercato), riduzione del 25%
  sotto il 5% (al più ogni 2 minuti, calcolati dall'ultimo ordine della guardia nel database, quindi anche dopo un
  riavvio). Una riduzione più piccola dell'ordine minimo della piattaforma sale al minimo.
- **Soglie per wallet** in `liquidation_guards` (nessuna riga = valori predefiniti). Rendere la guardia più
  prudente non chiede la passkey; spegnerla, avvisare o ridurre più tardi, ridurre meno la chiede.
- **Chi ha chiesto un ordine** sta in `trade_orders.origin` (`user`, `flatten`, `guard`): la lista ordini lo mostra
  e la guardia ricava da lì l'ultima riduzione.
- **Niente modifiche al signer**: chiusure e riduzioni sono reduce-only, firmate senza mandato anche in pausa.

### Note dalla prova della 3-7a (3-7c, 2026-12-16)
- **Spot e perp**: su Hyperliquid un invio arriva sul saldo spot, gli ordini usano il perp. Lo spostamento
  (`usdClassTransfer`) lo firma la chiave del wallet nel signer, con uno scopo suo (`venue-transfer`); come il
  prelievo verso il wallet stesso passa anche in pausa e senza passkey, perché i fondi restano nel conto.
- **Scalini dei take profit**: aspettano l'esecuzione dell'entrata, quindi la latenza dal "trigger" (l'entrata
  eseguita) all'invio dipende dalla riconciliazione. Una riconciliazione che cambia un ordine atteso da altri chiede
  subito un giro d'invio, e gli ordini che aspettavano la stessa entrata partono in una sola azione.
- **I rifiuti del risk engine** arrivano all'utente in parole (`RISK_REFUSAL_TEXT`); il codice resta negli
  eventi.

### Note dalle route e dal signer degli swap (3-8a, 2026-12-16)
- **Fornitori**: Jupiter (`/swap/v2/build`, senza chiave a 0,5 richieste al secondo) su Solana; KyberSwap e Velora
  (Augustus v6.2, `partner=defigents`: senza partner Velora trattiene lo 0,01%) sulle reti EVM. Nessuna commissione
  della piattaforma: ogni adapter rifiuta una route che ne contiene una. Il pacchetto è `adapters-swaps`; l'adapter
  ricontrolla la transazione che riceve (token, importo, destinatario, minimo) prima di passarla.
- **Il signer decodifica da sé**: router ammessi per rete (KyberSwap su 12 reti, Velora su 10, Sonic esclusa da
  Velora), le tre funzioni d'ingresso osservate (`swap` e `swapSimpleMode` di KyberSwap, `swapExactAmountIn` di
  Velora), niente fee né permit, destinatario uguale al wallet, valore nativo uguale all'importo solo se si vende la
  moneta della rete. Su Solana solo la route esatta in ingresso di Jupiter `shared_accounts_route_v2` (dal
  2026-12-30 non più `route_v2`: lì paga la pool, e può pagare un conto diverso da quello dichiarato)
  con le istruzioni di contorno ammesse (compute budget fino a 1,4M, creazione dei propri conti token, wrap e
  unwrap del SOL), messaggi v0 con le tabelle di lookup ma i conti del wallet scritti nel messaggio.
- **Approve**: solo `approve` esatto verso un router della rete, dentro ciò che il mandato può ancora vendere;
  revocare (importo 0) passa sempre, anche in pausa e senza mandato.
- **Mandato di swap** in `trade_mandates` (`kind = 'swap'`, rete nella colonna `venue`, `sell_asset`, `buy_asset`,
  `max_sell`, `min_buy` in unità base; `reduce_only` segna un'uscita, che passa anche in pausa). Il signer
  confronta il minimo ricevuto con interi: `minOut × max_sell ≥ min_buy × amountIn`. Gli swap solo su mainnet.
- **Tetti in dollari**: il signer legge `latest_prices` (asset, prezzo, ora) e `assets` (decimali, spam) colonna
  per colonna (migrazione 0120). Il valore di uno swap è il maggiore fra venduto e minimo ricevuto, con prezzi di
  meno di 24 ore e asset non spam; senza nessun lato valutabile rifiuta. Swap e ordini perp condividono il tetto
  giornaliero e quello al minuto del wallet; `venue_signatures.amount` tiene quanto ha venduto ogni mandato.
- **Corpo delle richieste** fino a 96 KiB: il calldata di una route con molti passaggi supera i 16 KiB di prima.

### Note dall'esecuzione degli swap (3-8b, 2026-12-16)
- **Ordine di swap** in `swap_orders` (RLS del tenant): l'API lo scrive col suo mandato monouso (15 minuti), l'audit
  e l'avviso "piazzato" in una transazione; il ruolo dell'app può aggiornare solo l'avanzamento (stato, route,
  hash, motivo, annullo), mai importi, asset o mandato. Stati: `pending` → `approving` (approve inviato) →
  `sent` → `confirmed` / `failed`; `cancelled` e `expired` solo prima dell'invio.
- **Il motore** fa un passo per giro su ogni swap vivo del wallet, uno alla volta per rete (il nonce è della rete),
  il più vecchio prima: chiede al worker la transazione successiva (approve, o lo swap su una route nuova che dia
  ancora il minimo del mandato), la fa firmare, **scrive l'hash prima di trasmettere**, poi chiede lo stato.
  Approve confermato o mai incluso → di nuovo `pending` con un preventivo nuovo. Il giro degli swap parte dal giro
  d'invio ma non lo aspetta: una route richiede secondi e le uscite gestite non devono attendere.
- **Il worker** (job `prepare-swap`) chiede tutte le route della rete, le ordina con `rankSwapQuotes` contro il
  minimo; se nessuna basta richiede la migliore con lo slippage stretto (`tightenedSlippage`) e altrimenti rifiuta
  con `price-moved`. Se il router non può ancora prendere il token prepara l'approve esatto (prima a zero, se
  resta un'autorizzazione vecchia). Su Solana i conti del wallet e delle istruzioni di contorno restano nel
  messaggio (`staticAccounts`), il resto va nelle tabelle di lookup lette dalla chain.
- **Rifiuti**: un preventivo senza route sufficiente, un rifiuto del signer o della rete chiudono lo swap come
  `failed` con il motivo in parole; signer o worker irraggiungibili lo lasciano in attesa fino alla scadenza.
- **API**: il minimo accettato dall'utente deve stare dentro lo slippage scelto rispetto al preventivo, e lo swap
  deve valere al massimo 500 USD contati come il signer (il maggiore fra venduto e minimo ricevuto); al massimo
  5 swap in corso per wallet. Senza Valkey il motore lascia gli swap spenti.
- **Web (3-8c)**: si vende ciò che il wallet ha sulle reti servite e si compra solo da una lista curata per rete
  (`SWAP_CHAINS`, simboli e decimali verificati sulla chain) o fra i token che il wallet ha già su quella rete:
  niente indirizzi incollati né ricerca per simbolo, che porterebbero a token falsi. Il preventivo vale 30 secondi:
  oltre, "Swap with passkey" lo rilegge e chiede di guardarlo di nuovo invece di firmare un prezzo vecchio.
- **Limite noto**: il motore prende in carico solo i wallet con un indirizzo EVM (i lease vengono da lì); un wallet
  solo Solana non viene servito finché i lease non lo includono.

### Note dagli ordini sintetici sugli swap (3-9, 2026-12-16)
- **Un ordine è uno swap che aspetta**: stessa riga di `swap_orders` con `kind` (`limit-buy`, `limit-sell`,
  `stop-loss`; `market` per gli swap immediati) e stato `armed` prima di `pending`. Il prezzo è "altro token per
  token prezzato" (il venduto per limit sell e stop loss, il comprato per il limit buy), così vale per qualsiasi
  coppia. Un vincolo del database impone soglia e prezzo peggiore positivi per gli ordini, nessuno per gli swap.
- **Il mandato non cambia forma**: monouso, con il minimo da ricevere calcolato al prezzo peggiore (arrotondato a
  favore dell'utente) e la scadenza dell'ordine (1–30 giorni). Il signer non sa che è un ordine: controlla solo
  importi interi, come per uno swap qualsiasi. Il margine fra soglia e prezzo peggiore va da 0 a 10%.
- **Il motore osserva** ogni ordine armato: il mid di Hyperliquid se il token ha un perp (stablecoin a 1 dollaro,
  mid di meno di 10 secondi, solo mainnet), altrimenti il preventivo dello swap stesso ogni 30 secondi. Raggiunta
  la soglia passa a `pending` con il prezzo visto e l'avviso, ed esegue nello stesso giro. Se nessuna route dà il
  prezzo peggiore torna `armed` con l'avviso "non eseguito" e riprova dopo 60 secondi; scade con il suo motivo in
  parole. Wallet in pausa: l'ordine aspetta senza scattare.
- **Prezzo di riferimento e prezzo eseguito** sono diversi: il mid HL è solo il segnale, il prezzo vero è quello
  della route, e il mandato lo tiene dentro il prezzo peggiore. Un perp scollato dallo spot fa scattare prima o
  dopo, mai a un prezzo peggiore di quello scelto.

### Note dall'interfaccia di trading (3-10, 2026-12-16)
- **Pagina del wallet in due sezioni**, Spot e Perp; la scelta resta nel browser. Le cifre della posizione
  (PnL sul margine come il ROE di Hyperliquid, PnL di ogni uscita al suo prezzo, chi l'ha aperta) e quelle del
  biglietto (rischio/rendimento, liquidazione stimata, dimensione massima) sono stime da leggere, calcolate nel
  browser: non entrano in nessun mandato e l'API ricontrolla l'ordine come prima.
- **Liquidazione stimata** di una posizione isolata con la formula di Hyperliquid: mantenimento pari a metà del
  margine iniziale alla leva massima del mercato. Commissioni e funding esclusi, e lo si dice sotto il riepilogo.
- **Candele del perp** (capacità `VenueCandles`): il prezzo della piattaforma, non lo spot della moneta, perché
  le linee del biglietto (entrata, uscite, liquidazione) sono prezzi del perp. Si leggono tramite il worker come
  i mercati, con mezzo minuto di cache nell'API condivisa fra tutti.

### Note dalle rifiniture dopo le prove (3-10d–3-10i, 2026-12-17)
- **Il valore del wallet comprende il conto perp**, anche nel grafico. Il worker legge ogni ora il conto
  Hyperliquid dei wallet di Agents con un indirizzo EVM (margine con il PnL aperto + USDC spot) e lo scrive in
  `venue_account_values` (tabella del tenant, RLS forzata); alla prima lettura di un conto con fondi recupera il
  mese prima dalla piattaforma. `totalUsd` del portafoglio resta solo on chain; l'API dà a parte `venues`, e il
  grafico di un wallet di Agents (e del gruppo `agents`) somma i conti. Un conto mai finanziato non scrive nulla.
- **Posizioni chiuse ricostruite dai fill** (`GET /venues/hyperliquid/history`): entrata e uscita medie,
  commissioni, funding del periodo, PnL lordo e netto, ROE, durata e causa (TP, stop, trailing, Flatten, guardia,
  Close, liquidazione). Nessuna tabella nuova: la verità resta la piattaforma.
- **I controlli dei fondi nel browser sono un aiuto, non un'autorità.** Swap, ordini sugli swap, Send, Trade,
  deposito e prelievo dicono prima del clic se mancano importo, moneta del gas o margine (dall'ultima lettura);
  API, signer e catena restano i controlli veri.
- **Preventivo dello swap mentre si scrive** (0,6 s dopo l'ultima modifica): riempie solo "You receive"; tasso,
  minimo garantito, percorso e commissione si vedono dopo Review, che riusa il preventivo se ha meno di 30 s.
- **Dati della sezione Perp riletti ogni 5 s** mentre è visibile e la pagina è in primo piano: conto e prezzi
  (l'API tiene i prezzi 5 s, quindi la piattaforma è chiesta al più così), ordini ogni 15 s. Nel biglietto il
  prezzo "live" e l'ultima candela che chiude al prezzo corrente.
- **Saldi dopo uno swap:** quando uno swap finisce sulla catena (confermato, o fallito con il gas speso) il
  motore chiede al worker di rileggere i wallet del workspace con il job `balances-changed`, come già facevano gli
  invii. Un receive non ha un evento: chiudere la scheda Receive chiede un aggiornamento, poi resta la freccia ↻.
- **Prezzo atteso e prezzo peggiore** di un market: l'ordine si riempie ai prezzi migliori del libro, vicino al
  mark; mark ± 1% è solo il limite oltre il quale la piattaforma lo annulla. Il biglietto mostra entrambi;
  margine e valore al prezzo atteso, mentre il controllo dei fondi usa ancora il peggiore.
- **Pagina del wallet:** il menu del wallet (pausa, modifica, esportazione, eliminazione) sta nell'hero; Spot ha
  Send, Receive e Swap, Perp ha Trade, Deposit, Withdraw e Spot ↔ Perp. La home non mostra più il riquadro di
  Agents.

### Chiusura di Agents 3 (3-11, 2026-12-17)
- **Provato dall'utente in produzione, sulla mainnet, con pochi dollari:** ordini perp market e limit con take
  profit e stop nativi, trailing e stop a pareggio del motore, Flatten, deposito da Arbitrum, uno swap immediato
  su EVM, l'interfaccia delle rifiniture (3-10d–i).
- **Non provato dal vivo** (nessuna traccia nei dati di produzione al 2026-12-17): un limit o uno stop loss su uno
  swap (3-9) fino all'esecuzione, il prelievo da Hyperliquid, la guardia della liquidazione che riduce davvero, gli
  swap su Solana. I test automatici li coprono con risposte simulate.
- **Rimandato con un motivo:** la seconda piattaforma perp (Pacifica, scelta nello spike) arriva con il perp
  contro perp di Agents 5, che è il primo a servirla; il dead man's switch non c'è (Hyperliquid lo apre solo oltre
  un milione di volume); i mandati restano scritti dall'API dopo la passkey, non firmati con la passkey (vedi
  "Quando rivederla").

## Alternative scartate
- **Chiave di sola operatività nel motore** (ADR 0040 com'era): qualche millisecondo in meno per ordine, ma un
  motore compromesso userebbe la chiave senza limiti.
- **Signer che legge i prezzi da internet** per giudicare gli ordini: perderebbe l'isolamento, che è la sua difesa
  principale. Il prezzo lo controlla il risk engine; il signer controlla mandati e tetti.
- **Mandati firmati con la passkey e verificati dal signer:** un'API compromessa non potrebbe crearli. Per ora no:
  le passkey di Windows Hello firmano spesso con RS256 (servirebbe RSA nel signer) e il flusso WebAuthn si complica.
  Da rivalutare prima di aprire Agents fuori dalla cerchia dell'operatore.
- **Due gestori degli ordini separati** (perp e swap): rischio, contabilità e kill switch duplicati.
- **Libreria generica degli exchange (CCXT e simili):** pensata per i CEX con chiavi API, non copre le firme dei perp
  DEX e non firmerebbe nel signer.
- **Motori esistenti** (Hummingbot, Freqtrade, NautilusTrader): firmano da sé, non usano il nostro signer né i
  nostri dati, linguaggio diverso. Se ne riprendono le idee (ciclo dell'ordine, riconciliazione, modello dei costi).
- **Strategie asincrone con un contesto** (brief §5): ogni chiamata di I/O dentro la strategia rompe il determinismo
  e rende impossibile rigiocare un backtest uguale al live.
- **Event sourcing completo** (ogni evento in un registro da cui ricostruire tutto): pesante da costruire e da
  migrare. Bastano ordini, fill e fotografie dello stato, più la riconciliazione con la piattaforma.
- **Pausa che blocca ogni firma** (Agents 2): con posizioni aperte impedirebbe proprio la chiusura.

## Conseguenze
- Un servizio nuovo (`apps/engine`) e un secondo token del signer. Il signer cresce (decodificatori per
  piattaforma e per route) ma resta senza internet e senza pacchetti del workspace. Il dominio degli ordini in `core`
  e il controllo dei mandati nel signer sono scritti due volte, per scelta: il signer è l'autorità e non importa
  `core` (ADR 0041).
- Tabelle del tenant con RLS forzata: `trade_mandates`, `trade_orders`, `trade_fills`, `trade_positions`,
  `trade_funding`, i lease del motore; in Agents 4 `bots` e `bot_state`. Il prefisso `trade_` evita lo scontro con
  `venue_accounts` e `venue_fills`, che leggono l'attività per gli airdrop. Tabella del signer per il consumo dei
  mandati (`SIGNER_TABLES`). Globali: `market_candles` e lo storico del funding.
- La pausa cambia significato: test e testi dell'interfaccia di Agents 2 vanno aggiornati.
- Il motore riparte a ogni deploy: il recupero dopo un riavvio è un percorso normale, con i suoi test.
- Ogni piattaforma nuova riavvia il signer, e dopo serve lo sblocco dell'operatore.
- Con ordini e contabilità nel database, perderlo costa di più: i fondi restano recuperabili (frase), le posizioni
  si rileggono dalle piattaforme, ma la storia dei risultati dei bot no. I backup del database (ADR 0013, rimandati)
  vanno ridecisi prima dei bot live.

## Quando rivederla
- Se le latenze misurate motore → signer → piattaforma superano gli obiettivi del piano: signer più vicino, oppure
  una chiave di sola operatività nel motore con tetti propri.
- Se un aggregatore utile non si lascia decodificare.
- Prima di aprire Agents fuori dalla cerchia dell'operatore: mandati firmati con la passkey, signer su una macchina
  dedicata.
- Quando servono più bot sullo stesso wallet (sotto-conti) o più di un motore (lease già pronti).
- Se 5 secondi di ritardo nella sezione Perp non bastano (bot con ingressi veloci da seguire a occhio): un flusso
  in streaming fino al browser, dal websocket che il motore tiene già aperto.
