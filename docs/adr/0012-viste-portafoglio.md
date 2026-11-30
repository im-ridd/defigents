# 0012 — Viste del portafoglio: valori, storico e interfaccia

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 1, blocco 1c](../piani/fase-1.md) · [ADR 0003](0003-identificativi-e-importi.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
Il blocco 1c mostra all'utente patrimonio totale, storico e suddivisioni, e gli fa gestire i wallet. Le domande aperte erano tre:
- come combinare snapshot presi in momenti diversi, da fornitori che a volte falliscono;
- come restare esatti fino allo schermo;
- quanto proteggere le azioni sui wallet.

## Decisione

### Valori
- **Per ogni coppia (wallet, chain) vale l'ultimo snapshot che ha davvero coperto quella chain** (`balance_snapshot_runs.covered`, ADR 0008). Una chain fallita nell'ultimo giro mantiene i valori precedenti; una chain coperta senza saldi vale zero.
- **Prezzo:** l'ultimo noto per ogni asset. Gli asset senza prezzo restano visibili ma non entrano nel totale, e la pagina dice quanti sono.
- **Calcolo esatto in tutta la catena:** quantità × prezzo e somme in `bigint` più scala (`valueOf`, `sumDecimals` nel core). L'API restituisce stringhe decimali; solo i totali sono arrotondati ai centesimi. Il browser converte in numero all'ultimo passo, per la formattazione e per disegnare il grafico.
- **`asOf`:** il più vecchio degli snapshot usati, cioè la garanzia minima di freschezza del totale.
- **Spam:** un asset è spam se lo segnala un fornitore (Zerion, TonAPI) oppure, senza un loro giudizio, se simbolo o nome contengono un link, un invito all'azione ("claim", "airdrop", "reward"…) o emoji (`looksLikeSpam` nel core). Lo spam non entra mai nel totale, nemmeno quando è mostrato, e il suo logo non viene caricato.
- **Token senza prezzo:** nascosti per default, perché quasi sempre sono airdrop senza valore. Le monete native (`slip44`) restano visibili anche senza prezzo. La pagina dice quanti asset sono nascosti e li mostra su richiesta (`includeHidden`).

### Storico
- **Intervalli e granularità:** 7 giorni a blocchi di 2 ore, 30 giorni a 12 ore, 90 giorni a 1 giorno, 1 anno a 3 giorni. Sono 60–120 punti per grafico.
- **Per ogni blocco:** l'ultimo snapshot coperto di ogni (wallet, chain) e l'ultimo prezzo di ogni asset (`date_bin` in SQL), più lo stato precedente all'inizio della finestra.
- **Riporto in avanti:** il valore si porta avanti blocco per blocco, quindi un buco del fornitore non appare come un crollo a zero.
- **Limite noto:** le query leggono le tabelle grezze. Basta per l'uso personale; con molti utenti serviranno continuous aggregate di TimescaleDB.

### Wallet
- **Aggiunta:** si incolla l'indirizzo e l'API riconosce la famiglia con forma e checksum (Bitcoin base58check/bech32/bech32m, Tron base58check, Solana chiave di 32 byte, TON CRC16). Un nome account vale sia per Steem sia per Hive, quindi in quel caso sceglie l'utente.
- **Nomi dei name service** (ENS `.eth`, SNS `.sol`, TON DNS `.ton`, SPACE ID `.bnb`/`.arb`, Unstoppable, `.btc`, Lens): sembrerebbero nomi di account Steem/Hive (`vitalik.eth` è un nome Steem valido). Vengono riconosciuti e, finché la risoluzione non c'è, rifiutati con un messaggio chiaro invece di proporre Steem o Hive.
- **Normalizzazione:** l'indirizzo salvato è sempre quello normalizzato dal server, non quello digitato.
- **Snapshot immediato:** l'API mette in coda uno snapshot del nuovo wallet (pacchetto `@defigents/jobs`, stessa coda BullMQ del worker), senza aspettare il giro programmato. Senza Valkey ci pensa il giro programmato. Dopo la prima scoperta il worker aggiorna subito anche i prezzi.
- **Eliminazione:** cancella anche lo storico del wallet, quindi richiede una conferma recente con passkey (`requireRecentReauth`). Aggiunta e modifica di nome e tag no.
- **Ruoli e registro:** solo owner e admin modificano, i viewer leggono. Il registro attività riceve `wallet.added`, `wallet.updated` e `wallet.removed` con l'id e la famiglia, **mai l'indirizzo**: il registro è permanente e l'indirizzo è un dato privato.

### Vista del singolo wallet
- `GET /portfolio` e `GET /portfolio/history` accettano `walletId`: stessa valutazione, ristretta a un wallet. Un wallet di un altro workspace risulta inesistente (404), come per il resto dell'API.
- **Selettore in alto a destra**, sull'esempio di CoinStats: "All wallets" oppure un wallet, ciascuno col suo valore. La scelta sta nell'URL della home (`/?wallet=<id>`), quindi funzionano link condivisi e tasto indietro. Non c'è una pagina separata per wallet: la home mostra tutto, e in seguito ospiterà anche DeFi e airdrop.
- **Gestione separata dalla consultazione:** aggiunta, modifica ed eliminazione dei wallet, sicurezza e registro stanno nel menu dell'account; la navigazione principale contiene solo le sezioni da consultare.

### Interfaccia
- **Grafico SVG scritto a mano, senza librerie,** secondo le regole di data visualization adottate:
  - una sola serie, quindi nessuna legenda;
  - linea di 2 px e griglia sottile;
  - valore all'estremità della linea;
  - mirino con tooltip sia da mouse sia da tastiera;
  - tabella dei dati sempre disponibile.
- **Colore della serie:** `#10b981`, verificato con lo script di validazione sul fondo scuro. Il verde più chiaro usato nell'interfaccia era fuori dalla banda di luminosità.
- **Asset:** nome per esteso e ticker sotto. Il logo, se manca o non si carica (gateway IPFS morti, icone inesistenti), lascia il posto alle iniziali del ticker.
- **Saldi piccoli:** quelli sotto 1 $ sono nascosti per default, ma restano nel totale; la scelta si ricorda nel browser. Spam e token senza prezzo si mostrano con un pulsante in fondo alla lista.
- **Jupiter per Solana:** primo fornitore di prezzi su Solana (`lite-api.jup.ag`, gratuito, senza chiave), poi DefiLlama e CoinGecko. Conosce la coda lunga dei token SPL e dà nome, ticker e logo, anche di SOL (tramite il mint di Wrapped SOL). Il prezzo vale solo con almeno 1000 $ di liquidità: sotto, un pool sottile permette di stampare un prezzo qualsiasi. I token verificati da Jupiter valgono come "non spam". Sui dati reali, tutti gli asset con un prezzo hanno ora logo e nome.
- **Loghi, fonti e precedenza:** prima quelli dei fornitori di saldi, poi l'icona di DefiLlama per i token EVM che prezza (verificato dal vivo: 20 su 21 token senza logo ne avevano una). Un logo riempie un vuoto e non sostituisce mai quello già noto (migrazione 0010). DefiLlama non fornisce più i ticker dei token, che spesso manda in minuscolo.
- **Lingua:** interfaccia e messaggi d'errore dell'API interamente in inglese, formati `en-US` (aggiornamento del 2026-11-30).
- **Conferma con passkey prima dell'azione:** il browser conosce la scadenza dell'ultima conferma (`reauthUntil`) e chiede la passkey prima di inviare un'azione sensibile, invece di farsi rifiutare la prima richiesta con un 403.
- **PWA:** il manifest e le icone (192, 512, Apple) sono generati da Next al momento della build. **Nessun service worker**: l'installazione non lo richiede e i dati devono essere sempre aggiornati.
- **Privacy, limite noto:** i loghi dei token si caricano direttamente dai server dei fornitori (CoinGecko, TonAPI, Alchemy), che vedono l'indirizzo IP di chi apre la pagina. Una cache o un proxy dei loghi si può aggiungere in seguito.

### Robustezza dei prezzi (correzioni del 2026-11-30)
Provando l'interfaccia sui wallet reali, i token Solana e quasi tutti i token EVM restavano senza prezzo. Le cause:
- **Una moneta malformata invalidava l'intera risposta di DefiLlama** (visto dal vivo: un prezzo negativo). Ora ogni moneta si valida da sola e quella malformata passa al fornitore successivo. Stessa regola per CoinGecko.
- **Monete native mai prezzate:** il job dei prezzi legge la tabella `assets`, ma alcuni fornitori di saldi non descrivono le native (SOL da Helius). Ora ogni asset con un saldo ottiene almeno una riga minima.
- **Indirizzi case-sensitive:** le chiavi DefiLlama di Solana e Tron (base58) non si convertono più in minuscolo.
- **Cache negativa solo per un "nessun prezzo" vero:** se tutti i fornitori falliscono per errore, l'asset si ritenta alla chiamata successiva invece di restare escluso per 6 ore.

## Alternative scartate
- **Totale dall'ultimo snapshot di ogni wallet, ignorando le chain fallite:** un fornitore giù farebbe sparire interi patrimoni.
- **Libreria di grafici:** più dipendenze e più peso per un solo grafico a linea.
- **Conferma con passkey anche per l'aggiunta:** aggiungere un wallet in sola lettura non espone niente.

## Quando rivederla
- Con più utenti o anni di storico: continuous aggregate al posto delle query su `date_bin`.
- Se servono più grafici o grafici interattivi complessi: valutare una libreria.
- Se la privacy dei loghi diventa un requisito: proxy con cache lato server.
