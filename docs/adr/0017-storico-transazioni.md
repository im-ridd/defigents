# 0017 — Storico delle transazioni (EVM)

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 4](../piani/fase-4.md) · [ricerca §7–8](../research/01-provider-dati-ed-esecuzione.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0003](0003-identificativi-e-importi.md) · [ADR 0004](0004-multi-tenancy-rls.md)

## Contesto
L'utente vuole lo storico delle transazioni prima degli airdrop, completo, riempito pian piano. Lo spike del
2026-11-29 ha mostrato che nessun fornitore elenca tutte le transazioni da solo e che gli importi esatti si
ottengono solo dalla chain.

## Decisione
- **Modello in `core`:** `LedgerTransaction` con i movimenti netti del wallet per asset, in unità base con segno,
  la fee a parte nell'asset nativo, un tipo (`send`, `receive`, `swap`, `contract`, `failed`) e il flag `complete`.
- **Capacità `HistoryProvider` a passi limitati:** ogni passo prima recupera i blocchi nuovi, poi legge una pagina
  più indietro. Il progresso è uno stato opaco dell'adapter salvato in `history_sync`. Se cambia l'adapter, si riparte.
- **Adapter EVM `AlchemyHistory`:**
  - **scoperta** con la Transfers API di Alchemy, in entrata e in uscita (con la categoria `internal` dove esiste);
  - **ricostruzione dalla receipt** via RPC: eventi `Transfer` ERC-20, wrap/unwrap del nativo, valore, fee
    (con la fee L1 dei rollup); su zkSync il nativo passa dai log e la fee è ciò che va al bootloader meno il rimborso;
  - **nativo mosso dai contratti** (rimborsi, unwrap): variazione del saldo del wallet tra il blocco e quello prima,
    se in quel blocco c'è una sola transazione del wallet. Altrimenti si usa il solo valore e `complete` è falso;
  - le transazioni già salvate non si ricostruiscono di nuovo;
  - **transazioni inviate senza trasferimenti** (approvazioni, chiamate fallite): finita la lettura dei
    trasferimenti, il nonce del wallet dice quante ne ha inviate. Per ogni nonce non ancora visto, una ricerca
    binaria con `eth_getTransactionCount` trova il blocco (circa 25 chiamate) e il blocco dà la transazione.
    Cinque per passo; lo storico è completo quando ogni nonce è stato trovato.
  - Un nonce può essere usato senza che il wallet invii nulla: un'autorizzazione EIP-7702 firmata dal wallet,
    dentro la transazione di un altro (visto su BSC il 2026-12-01). Se il blocco trovato non contiene transazioni
    del wallet ed è almeno 64 blocchi sotto la testa, il nonce si considera usato e si va avanti; prima la
    ricerca ripeteva lo stesso nonce all'infinito.
- **Database:** `wallet_transactions`, `wallet_movements` e `history_sync` sono tabelle del tenant con RLS forzata.
  Importi in `numeric(78,0)`.
- **Worker:** coda propria `history`, pianificata ogni 15 minuti per ogni wallet e chain attiva (dal 2026-12-12 solo quando i saldi cambiano, vedi in fondo).
  - Finché lo storico non è completo, il passo successivo parte dopo 2 secondi (prima 15: il primo riempimento
    durava ore).
  - Tre storici alla volta (dal 2026-12-01). Due passi dello stesso wallet e chain non partono mai insieme: la
    pianificazione salta quelli già in coda con l'uno o l'altro id.
- **Spam:**
  - nascoste le transazioni inviate da altri che non muovono niente di utile al wallet: solo token spam, oppure
    nessun asset fungibile (NFT, falsi "trasferimenti" dell'address poisoning);
  - l'euristica riconosce ora i ticker sosia (lettere Lisu, Cirillico o Greco mischiate al latino, accenti,
    caratteri invisibili);
  - ogni 15 minuti l'euristica viene riapplicata agli asset mai giudicati;
  - **polvere** (dal 2026-12-01): nascoste anche le transazioni inviate da altri che valgono in tutto meno di
    0,01 USD al prezzo di oggi (scelta dell'utente; prima proposta 0,05) (dusting, spam di 0,001 HIVE/STEEM con un messaggio, micro-pagamenti dei giochi).
    Solo se ogni movimento ha prezzo e decimali; gli invii del wallet restano sempre visibili. Si vedono con
    "Show spam and dust".

## Verifica sui dati reali (sviluppo, 2026-11-30)
Ricostruite 1.100 transazioni su 10 reti EVM. Per le reti con storico completo, la somma dei movimenti è stata
confrontata con lo snapshot dei saldi:
- **token:** coincidono, salvo quelli che crescono senza trasferimenti (aToken di Aave con gli interessi, token "reflection");
- **nativo:** differenze, per due motivi noti:
  - le transazioni inviate dal wallet che non muovono token (approvazioni, chiamate fallite, attivazioni) non
    compaiono nella Transfers API, quindi le loro fee mancano;
  - i depositi dei bridge verso le L2 sono transazioni di tipo speciale che non sempre compaiono.

## Solana (aggiunto il 2026-12-01)
- **`SolanaHistory`:** firme del wallet con `getSignaturesForAddress`, poi ogni transazione con `getTransaction`.
- **Anche gli account token (corretto il 2026-12-01):** un trasferimento verso un account token già esistente non
  nomina il wallet, quindi la lista del wallet non lo contiene. Il controllo sui dati reali lo ha mostrato: per 16
  token il saldo attuale era più alto di quanto spiegato dallo storico. Ora si seguono anche le firme di ogni
  account token del wallet (quelli attuali da `getTokenAccountsByOwner`, quelli chiusi trovati nelle transazioni,
  al massimo 300). Gli account token si controllano al massimo una volta all'ora; lo stato della versione 1 si
  conserva e si aggiungono solo le nuove liste.
- **Movimenti esatti per costruzione:** il runtime registra i saldi di ogni account prima e dopo (SOL e token).
  - Il movimento è la differenza, per gli account del wallet.
  - La fee è del primo firmatario e si tiene a parte.
  - L'affitto (rent) dei nuovi account token risulta come uscita di SOL.
- **Fornitore:** Helius se configurato, altrimenti l'RPC pubblica (con il suo limite di frequenza).

## Steem e Hive (aggiunto il 2026-12-01, rivisto due volte lo stesso giorno)
- **Tutte le operazioni che muovono le monete dell'account (Fase 3, blocco 3a):** l'Activity mostra solo i
  trasferimenti tra account (richiesta dell'utente), ma lo storico salva anche il resto, con tipi che l'Activity
  non elenca (`reward`, `stake`, `trade`, `other`) e che servono alla vista Earn e al confronto con i saldi:
  - **ricompense** quando sono guadagnate (autore, curatore, beneficiario, witness, interessi dei risparmi), come
    **un totale al giorno per tipo** (scelta dell'utente; `virtual-<tipo>-<giorno>`, totali progressivi con
    `accumulate`). La riscossione non muove nulla: i saldi contano anche le ricompense non ancora riscosse;
  - **power up e power down** (`stake`): la moneta diventa VESTS e viceversa. Hive dice i VESTS in un'operazione
    sua (`transfer_to_vesting_completed`, presente anche nella storia di prima del fork); Steem no, e nessuna API dà il rapporto
    a un blocco passato. Punti noti: i power down del wallet pagati in moneta (VESTS ritirati, moneta ricevuta)
    e il rapporto attuale della chain. Il rapporto cresce piano e in modo regolare, quindi fra due punti una retta
    è esatta molto sotto il millesimo di moneta. I power up aspettano che tutto lo storico sia letto (i punti
    possono stare in pagine più vecchie); fuori dai punti (prima del primo power down del
    wallet) si cerca un power down di qualunque account di almeno 10 STEEM entro 200 blocchi, frequenti nei
    primi anni di Steem (quelli piccoli sono falsati dall'arrotondamento del deposito al millesimo: fino al 12%
    sui dati reali); se non c'è si usa il punto più vicino e la transazione è segnata incompleta. Sui dati reali
    la sola estrapolazione dava circa 51.000 VESTS in meno; con questa ricerca restano circa 31.000 VESTS in
    più (0,2% del Power, sotto 1 $), di origine non trovata. Hive torna esatta (0,01 $). (Prima prova: cercare un power down di qualunque account nei blocchi vicini. Su Steem oggi sono
    troppo rari: nessuno in ±3.000 blocchi, e lo storico si bloccava.)
  - **mercato interno e conversioni** (`trade`) quando si eseguono (`fill_order`, `fill_convert_request`, le
    conversioni con collaterale di Hive); un ordine ancora aperto o una conversione in corso al momento dello
    snapshot lasciano una piccola differenza temporanea;
  - **costi di creazione degli account** e pagamenti del fondo di Hive (`other`).
- **Il Power è un asset a sé, in VESTS esatti** (`nai:000000037`): il suo valore in STEEM/HIVE cresce da solo,
  quindi solo i VESTS tornano con lo storico. Prezzo: quello della moneta per il rapporto VESTS attuale della
  chain (`GraphenePowerPrices`); per il passato lo stesso rapporto di oggi (i VESTS restano esatti, il valore di
  anni fa esce un po' alto). Gli snapshot di Steem/Hive presi prima di questo cambio sono stati tolti (migrazione
  0023): contavano il Power dentro la moneta.
- **Prima versione, solo trasferimenti** (stesso giorno): il confronto con i saldi non poteva tornare.
- **`GrapheneHistory`:** `condenser_api.get_account_history` dai nodi, con il nodo successivo se uno non risponde.
  Importi esatti, nessuna fee: le azioni del wallet hanno fee 0, quelle di altri `null`.
- **Hive filtra sul nodo:** il quinto e sesto parametro sono maschere di bit degli id delle operazioni (22 id,
  verificati uno per uno su api.hive.blog), quindi arrivano solo quelle che muovono monete, 1.000 per chiamata.
- **Steem non filtra:** si leggono tutte le operazioni, 100 per chiamata (limite dei nodi), 20 pagine per passo.
  - Su Steem `limit` conta all'indietro da `start` (restituisce `limit + 1` operazioni e vuole `limit <= start`);
    su Hive è il numero di operazioni. La versione precedente chiedeva una operazione di troppo sull'ultima
    pagina e lo storico Steem si fermava lì.
- **Aggiornamento:** a ogni passo si leggono le nuove operazioni fino all'ultima già vista, senza limite di pagine
  (prima erano al massimo cinque, e dopo una lunga pausa ne andavano perse).
- **Collegamenti:** SteemWorld per Steem (pagina del blocco); hivehub per Hive (transazione, o blocco per le
  operazioni virtuali). Hiveblocks non risponde più (2026-12-01).

## Bitcoin, Tron e TON (aggiunto il 2026-12-01)
- **Bitcoin (`EsploraHistory`, Blockstream):** transazioni confermate di ogni indirizzo, 25 per pagina, dalla più
  recente. Una chiave estesa (xpub/ypub/zpub) si percorre come per i saldi: ogni indirizzo usato più i 20 vuoti
  di ogni ramo. Ogni transazione si misura su **tutti** gli indirizzi del wallet insieme, così un pagamento con
  resto è un solo invio. Se tutti gli input sono del wallet, la fee è sua e resta separata; in un coinjoin la sua
  parte di fee non si può distinguere e resta dentro il movimento. Le transazioni nuove si cercano al massimo una
  volta all'ora (per una zpub costa quanto una lettura dei saldi); poi 10 pagine più vecchie per passo.
- **Tron (`TronGridHistory`):** le liste di TronGrid (transazioni TRX e trasferimenti TRC-20) servono solo a trovare
  gli hash. Ogni transazione si ricostruisce dalla chain confermata (`gettransactionbyid` + `gettransactioninfobyid`):
  TRX della transazione e delle chiamate interne, TRC-20 dagli eventi `Transfer`, fee pagata da chi firma. Così una
  transazione è completa qualunque lista l'abbia trovata. Lo staking non muove TRX (lo staked resta nel saldo, come
  nei saldi); i token TRC-10 non si seguono, come nei saldi; le ricompense di voto riscosse sono TRX ricevuti.
  20 transazioni per passo (due chiamate ciascuna).
- **TON (`TonApiHistory`):** eventi dell'account di TonAPI (una traccia di messaggi per evento), 50 per pagina, con
  le azioni già interpretate (TON, jetton, swap, stake). Importi esatti dei messaggi; fee = `extra` dell'evento
  quando lo ha avviato il wallet. Quando lo avvia qualcun altro, il gas speso dal wallet per ricevere (milionesimi
  di TON) si tralascia: la ricezione resta pulita, e lo spam di TON resta "da altri". Le azioni che possono
  muovere valore ma non si sanno leggere marcano la transazione come incompleta; gli eventi ancora in corso si
  leggono al passo successivo.
- **Collegamenti:** mempool.space, Tronscan, Tonviewer.

## Valore del portafoglio nel passato (blocco 4d, aggiunto il 2026-12-01)
- **Ricostruzione all'indietro dal primo snapshot:** per ogni wallet e rete, i saldi prima del primo snapshot sono
  quelli dello snapshot meno ciò che si è mosso dopo ogni istante (movimenti e fee). Si calcola nell'API a ogni
  richiesta del grafico, solo quando lo storico di quella rete è completo; i saldi negativi diventano zero. Dopo il
  primo snapshot restano gli snapshot veri.
- **Riconciliazione automatica:** prima della prima transazione il saldo ricostruito deve essere zero. Quello che
  resta è la parte che lo storico non spiega. Se vale almeno 1 USD ai prezzi di oggi (spam e token senza prezzo
  esclusi), la rete è segnata come "approssimata" sotto il grafico. Lo stesso succede se una sua transazione non è
  stata letta per intero. Le reti con lo storico ancora in lettura sono elencate a parte e, come le reti senza
  storico, tengono fermo all'indietro il loro primo snapshot (niente salti quando si aggiunge un wallet).
- **Il perché, per esteso (2026-12-02):** l'API dice per ogni rete approssimata il motivo (`unexplained`,
  `incomplete`, `no-history`) e, per asset, quanto il saldo letto all'aggiunta del wallet supera (o non raggiunge)
  la somma delle transazioni; il grafico lo scrive, ad esempio "Tron: il saldo aveva 894 TRX in più di quanto
  dicono le transazioni".
- **Ancora all'ultimo snapshot già spiegato dallo storico (2026-12-02):** con lo storico completo, la ricostruzione
  parte dall'ultimo snapshot preso prima dell'ultima lettura riuscita dello storico (`history_sync.synced_at`,
  che gli errori non toccano) e sostituisce tutti gli snapshot precedenti; quelli successivi restano veri. Motivo:
  uno snapshot sbagliato all'inizio (lo xpub Bitcoin letto come un solo tipo di indirizzo vedeva 0 BTC) diventava
  l'ancora e il grafico mostrava un salto il giorno della correzione. Ora conta la chain: il passato è sempre
  coerente con il saldo di oggi e la riconciliazione confronta lo storico con l'ultimo saldo letto. Le reti con lo
  storico in lettura o senza storico tengono ancora fermo il primo snapshot.
- **Primo controllo sui dati reali:** Bitcoin e quasi tutte le reti EVM tornano esatte. Su Solana mancavano le
  ricezioni verso account token già esistenti (corretto, vedi sopra). Steem e Hive restano approssimate per scelta:
  lo storico ha solo i trasferimenti, mentre il saldo cresce anche con ricompense e interessi. Si sistemeranno con
  la vista earn/staking.
- **Cause delle differenze trovate (2026-12-01)**, con la verifica del saldo blocco per blocco via RPC:
  - **zkSync Era:** i depositi da L1 accreditano ETH con l'evento `Mint` (non `Transfer`), così come il rimborso
    del gas; mancavano. Mancava anche la fee delle transazioni fallite (le sue `Transfer` verso il bootloader
    restano nella ricevuta). Corretto.
  - **Ethereum:** una transazione misurata col saldo del blocco ha preso anche la fee di un'altra transazione
    fallita del wallet nello stesso blocco, trovata dopo dalla scansione dei nonce. Ora il conteggio dei nonce
    prima e dopo il blocco dice se il wallet ha inviato altro: in quel caso la variazione non si attribuisce.
  - **Solana:** le transazioni prima della fine del 2021 non hanno il proprietario nei saldi dei token. Contarli
    tramite gli account token noti del wallet ha peggiorato il controllo (da circa 23 $ a migliaia): gli account
    temporanei di allora non sono noti, quindi si contava un solo lato di molti movimenti. Quelle transazioni ora
    hanno il SOL esatto, lasciano fuori i token e sono segnate incomplete (migrazione 0021): Solana resta
    approssimata per la parte prima del 2022.
  - **Linea:** il primo ETH è arrivato con un trasferimento interno (il bridge), che la Transfers API di Linea
    non elenca. Risolto dal controllo del saldo qui sotto.
- **Controllo del saldo blocco per blocco (EVM, 2026-12-01, scelta dell'utente):** uguale per tutte le reti EVM,
  così nessuna rete ha un modo suo di far tornare i conti. Quando lo storico di una rete è completo, il worker
  confronta il saldo del nativo letto via RPC d'archivio (`eth_getBalance` a un blocco) con quello che lo storico
  spiega: fra due blocchi con transazioni il saldo non deve cambiare, attraverso ognuno deve cambiare esattamente
  di quanto salvato. Un cambiamento non spiegato si trova al suo blocco per ricerca binaria e diventa un movimento
  a sé (`virtual-balance-<blocco>`, "ricevuto" o "inviato", con il link al blocco); uno sbagliato dentro un blocco
  diventa una correzione in quel blocco. Il controllo si ferma 64 blocchi prima dell'ultimo blocco coperto dallo
  storico (`covered_block`, così una transazione non ancora letta non diventa mai un buco), riprende dal punto
  salvato (`checked_block`, `checked_balance` in `history_sync`) e fa al massimo 400 letture per passo; finché non
  arriva in fondo lo storico non è "completo". Copre anche gli ETH interni di Base e BNB e i blocchi con più
  transazioni del wallet, dove la variazione non si poteva attribuire.
  - La migrazione 0020 azzera lo storico di Ethereum, zkSync e Solana, che il worker rilegge. Risultato:
    Ethereum esatta, zkSync con 0,42 $ di differenza (sotto la soglia).
- **Prezzi giornalieri del passato:** `PriceHistoryProvider` in `core`, adapter `DefiLlamaPriceHistory` (grafico
  giornaliero di DefiLlama, gratuito, al massimo 500 punti per richiesta, un asset per richiesta). Il worker, ogni 6
  ore, cerca gli asset mossi (non spam, con un prezzo oggi) e riempie il buco tra il primo movimento e il prezzo più
  vecchio già salvato, partendo dal più recente. Al massimo 300 richieste per giro; i periodi che DefiLlama non
  conosce non si richiedono di nuovo finché il processo è attivo. I prezzi finiscono nella tabella `prices` (ADR 0008).
- **Intervallo "All":** dalla prima transazione (o dal primo snapshot) a oggi, con giorni interi per punto, circa 150
  punti.

## Alternative scartate
- **Solo i dati della Transfers API, senza receipt:** gli importi del nativo mosso dai contratti e le fee mancherebbero.
- **Zerion come scoperta principale:** circa 300 chiamate al giorno, troppo poche per riempire tutto lo storico.
- **`debug_trace` per il nativo interno:** non c'è nel piano gratuito di Alchemy.

## Conseguenze e passi successivi
- La ricerca per nonce chiude il buco delle fee; resta quello dei depositi dei bridge verso le L2, da verificare
  con il confronto tra storico e snapshot (blocco 4d).
- Classificazione per protocollo (borrow Aave, depositi su Hyperliquid…) più avanti.

## Quando rivederla
- Se Alchemy cambia la Transfers API o i limiti gratuiti; per Solana, Steem/Hive e le altre reti (blocchi 4b e 4c).

## Aggiornamento 2026-12-09 — niente passato inventato
- **Prima:** il grafico teneva fermo all'indietro il saldo non spiegato fino all'inizio dell'intervallo, e i wallet
  senza storico (o con lo storico in lettura) tenevano fermo il primo snapshot. Un wallet compariva così anche in
  mesi in cui non c'era alcuna prova che esistesse.
- **Ora:** ogni wallet e rete entra nel grafico dalla sua prima transazione letta, con il saldo ricostruito (anche la
  parte non spiegata, segnata come "approssimata"); prima di quella vale zero. Senza transazioni (storico in lettura,
  rete senza storico, exchange, storico completo ma vuoto) valgono solo gli snapshot: il valore parte dal primo giorno
  in cui il saldo è stato letto.
- **Conseguenza:** aggiungere un wallet senza storico mostra un salto il giorno in cui è stato aggiunto. È voluto: è
  la prima volta che quei token risultano davvero sul wallet.

## Aggiornamento 2026-12-09 — Tron: i TRX pagati dai contratti

- **Problema:** su un wallet Tron reale mancavano circa 894 TRX. Le liste di TronGrid elencano solo le transazioni
  in cui il wallet firma o riceve direttamente; i TRX che un contratto paga al wallet dentro una transazione firmata
  da altri (vincite di giochi, dividendi: 432 transazioni nel 2020–2021) non compaiono da nessuna parte. Sommati,
  spiegano il saldo al millesimo.
- **Decisione:** una terza lista, le chiamate interne dell'indirizzo da **Tronscan** (`/api/internal-transaction`,
  chiave gratuita in `TRONSCAN_API_KEY`, solo nel worker). Come le altre due serve solo a trovare gli hash: ogni
  transazione si ricostruisce comunque dalla chain via TronGrid, quindi Tronscan non decide alcun importo. Le pagine
  vanno all'indietro per tempo (`end_timestamp`, saltando le chiamate già lette allo stesso istante); le novità si
  cercano da `start_timestamp`. Senza chiave tutto resta come prima, con lo storico "approssimato" dove servirebbe.
- **Privacy:** Tronscan riceve l'indirizzo del wallet, come già TronGrid; l'utente l'ha accettato il 2026-12-09.
- **Stato:** lo stato salvato si estende senza migrazione: i wallet già letti aggiungono la lista al passo
  successivo e tornano "completi" quando è finita.

## Aggiornamento 2026-12-12 — lo storico si legge quando i saldi cambiano

Il 2026-12-11 il piano gratuito di Alchemy (30M di unità di calcolo al mese) si è esaurito. La causa più probabile
è un passo di storico ogni 15 minuti per ogni wallet e rete attiva, circa 250 unità ciascuno, anche quando non era
successo niente.

- Un passo parte quando lo snapshot di un wallet vede cambiare i saldi di una rete rispetto allo snapshot prima, o
  quando la scoperta trova una rete nuova. Parte un minuto dopo, perché gli indici dei fornitori possono essere
  qualche blocco indietro.
- Il giro pianificato (sempre ogni 15 minuti, ma ormai solo letture sul database) dà un passo solo:
  - agli storici mai letti o ancora da completare;
  - al giro di sicurezza giornaliero, per i trasferimenti che entrano ed escono nella stessa ora lasciando il saldo
    com'era;
  - agli storici che falliscono, riprovati dopo un'ora e non a ogni giro.
- Il pulsante di aggiornamento non chiede più passi di storico su tutte le reti: chiede gli snapshot, e gli snapshot
  decidono.
- I prezzi immediati dopo uno snapshot partono solo quando compare una coin nuova, non più a ogni scoperta (che per
  i wallet di Agents avviene a ogni snapshot).
- Alchemy ha un budget giornaliero di chiamate (`ALCHEMY_CALLS_PER_DAY`, 20.000 di default, 0 = nessun limite): un
  giorno non può consumare il mese. Saldi, attività e invii di Agents ripiegano su dRPC; lo storico EVM resta solo
  su Alchemy.
- **Quando rivederla:** se un fornitore con indici in tempo reale rende inutile il ritardo, o se servirà un
  secondo fornitore di storico EVM (Blockscout ha un piano gratuito con una sola chiave per molte reti).

## Aggiornamento 2026-12-12 — Etherscan e Blockscout prima di Alchemy
- **Contesto:** il piano gratuito di Alchemy si è esaurito, e lo storico EVM era solo su Alchemy.
- **Decisione:** lo storico EVM passa dall'adapter in stile Etherscan già usato per Cronos (ADR 0030), configurato con
  la chiave gratuita di Etherscan (API v2, rete nella query) o di Blockscout PRO (rete nel percorso). Ogni rete ha un
  solo fornitore, il primo della lista che la serve; Alchemy resta per le altre. Un explorer prende una rete **solo se
  dà gli stessi dati di Alchemy**, così cambiare fornitore non cambia lo storico.

  | Fornitore | Reti |
  |---|---|
  | Etherscan | Ethereum, Arbitrum, Polygon, Sonic |
  | Blockscout | Gnosis (prima senza storico) |
  | Alchemy | tutte le altre |

- **Stessi dati di Alchemy:**
  - le transazioni interne si leggono per indirizzo (`txlistinternal`), come la categoria `internal` di Alchemy:
    così entrano anche le coin pagate da un contratto in una transazione mandata da altri (i pagamenti dei bridge,
    mandati dai loro relayer), non solo quelle delle transazioni del wallet;
  - le reti rollup con una commissione L1 a parte (Optimism, Base, Unichain e le altre OP Stack, Scroll) restano su
    Alchemy, che la legge dalle ricevute: gli explorer danno solo la commissione L2, e le commissioni del wallet
    risulterebbero più basse;
  - Blockscout chiama `transactionHash` l'hash delle transazioni interne: l'adapter lo accetta come `hash`.
- **Perché non altre reti** (prove del 2026-12-12 con le chiavi gratuite):
  - Etherscan gratuito non serve Base, BNB, Optimism, Avalanche e Gnosis; su Berachain le transazioni interne vanno
    in timeout, Linea ha superato il limite comune;
  - Blockscout gratuito non serve Base, Polygon e zkSync, e non conosce BNB, Avalanche, Linea, Sonic, Berachain;
  - su Blockscout le transazioni interne di Arbitrum e Optimism risultano "non ancora elaborate" e su Ethereum
    danno errore: senza di loro mancherebbero le coin pagate dai contratti (swap verso ETH, WETH sciolto).
- **Limiti e budget:**
  - Etherscan: 100.000 chiamate al giorno su tutte le reti insieme, budget 90.000; dichiara 5 al secondo, ma la chiave
    gratuita ne accetta 3 ("Max calls per sec rate limit reached (3/sec)"): rifiutate chiamate ogni 300 ms e, in
    produzione, a volte anche ogni 400 ms, perché la rete le raggruppa. L'adapter ne fa una ogni 500 ms e il rifiuto,
    che arriva con HTTP 200, si riconosce (`isExplorerRateLimit`) e si ritenta dopo una pausa invece di far fallire il
    passo;
  - Blockscout: 5 al secondo, 100.000 crediti al giorno a 20 crediti per chiamata, cioè 5.000 chiamate; budget 4.500.
- **Fin dove si legge e controllo del saldo:** a ogni passo l'adapter chiede all'explorer il suo ultimo blocco
  (`proxy/eth_blockNumber` su Etherscan e Cronos, `block/eth_block_number` su Blockscout) e legge fino a lì; poi
  dichiara fin dove lo storico è completo (`coveredThrough`), come Alchemy. Così il controllo del saldo nativo
  contro la chain gira anche sulle reti degli explorer (prima no: lo storico non diceva fin dove era completo).
  Uno storico completo rilegge i blocchi nuovi a ogni passo; uno ancora da completare, una volta l'ora.
- **Margine su Blockscout:** Blockscout traccia le transazioni interne degli ultimi blocchi di Gnosis con circa
  un'ora di ritardo (tra 760 e 1.760 blocchi, misurato il 2026-12-12) e rifiuta un intervallo che li tocca. Lì
  i passi si fermano 2.400 blocchi (circa 3 ore) sotto l'ultimo: le transazioni di Gnosis arrivano con qualche ora
  di ritardo. Prima del margine 4 wallet su 7 fallivano per sempre.
- **Risposte "non ancora elaborata":** quando un explorer non ha ancora tracciato una transazione (Blockscout risponde
  con stato "2"), il passo fallisce come errore temporaneo e si ripete più tardi. Non si salva una transazione senza
  le sue coin.
- **Conseguenze:**
  - cambiando fornitore, una rete rilegge lo storico di ogni wallet da capo con il nuovo; le transazioni già salvate
    si riconoscono dall'hash e non si duplicano;
  - le chiavi `ETHERSCAN_API_KEY` e `BLOCKSCOUT_API_KEY` vanno anche nel `.env` di produzione; senza, quelle reti
    restano su Alchemy.
- **Aggiornamento del 2026-12-16:** Gnosis non si legge più (errori continui in produzione, rete non usata): resta
  fra le reti "ritirate" del catalogo, così i dati di terzi che la nominano (prezzi, rendimenti) si mappano come
  prima, ma non è fra quelle che il worker scopre, legge o usa per gli swap; le righe già in `wallet_chains` si
  saltano con `chains.enabled = false` (migrazione 0123). Blockscout, che serviva solo Gnosis, non è più collegato;
  il suo dialetto resta in `packages/evm` con i test. `BLOCKSCOUT_API_KEY` non serve più.
- **Quando rivederla:** se i piani gratuiti cambiano reti servite, se Blockscout traccia le transazioni interne di
  Arbitrum e Optimism, o se un explorer espone la commissione L1 dei rollup.
