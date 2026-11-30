# 0009 — Solana, Steem e Hive: identificativi, verità e precisione

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 1, blocco 1b](../piani/fase-1.md) · [ADR 0003](0003-identificativi-e-importi.md) · [ADR 0005](0005-fornitori-dati-v1.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
Il blocco 1b aggiunge le famiglie Solana e Steem/Hive. Tre problemi emersi costruendolo:
1. **Precisione.** Solana restituisce i lamports come numeri JSON. Il wallet pubblico usato per le fixture (un hot wallet di un exchange) ha 9,3 milioni di SOL, cioè più di 2^53 lamports: `JSON.parse` arrotondava `…337` a `…336` senza dare errori. Lo stesso vale per i saldi dei token in Helius DAS.
2. **Identificativi di Steem e Hive.** Non hanno un namespace CAIP ufficiale, e i loro token (SBD, HBD) non hanno un coin type SLIP-44.
3. **Steem Power / Hive Power.** Non è un token: sono VESTS convertibili in STEEM/HIVE a un rapporto che cambia a ogni blocco.

## Decisione

### Identificativi (estensione dell'ADR 0003)
- **Solana:** chain `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`. SOL è `slip44:501`; i token SPL sono `token:<mint>`.
- **Steem e Hive:** come prevede l'ADR 0003, nome della famiglia più i primi 32 caratteri del chain id letto dai nodi:
  - Steem: `steem:00000000000000000000000000000000`;
  - Hive: `hive:beeab0de000000000000000000000000`.

  I nativi sono `slip44:135` (STEEM) e `slip44:3054` (HIVE). I dollari usano l'identificativo di asset della chain stessa (NAI) senza `@@`, che CAIP-19 non ammette: `nai:000000013` (SBD su Steem, HBD su Hive).
- **Indirizzi validati per famiglia nel core:**
  - Solana: base58 di 32–44 caratteri, conservato così com'è;
  - Steem/Hive: nome account di 3–16 caratteri, in minuscolo, con l'eventuale `@` iniziale tolto.

  La stessa validazione servirà al riconoscimento automatico della famiglia nel blocco 1c.

### Precisione
- **`HttpClient` ha l'opzione `preciseIntegers`.** Gli interi oltre 2^53 diventano `bigint` letti dal testo originale della risposta (`JSON.parse` con accesso alla sorgente, Node 21+). I client di Solana e di Helius la usano sempre.
- **Gli schemi Zod di Solana rifiutano i numeri non esatti** (`z.number().int()`). Se un client non avesse l'opzione, il saldo verrebbe rifiutato e non salvato sbagliato; un test lo verifica.
- **Le fixture salvano e rileggono gli interi grandi senza perdite** (`preciseJson` / `parsePreciseJson`, con `JSON.rawJSON`).

### Steem e Hive
- **Un solo saldo per il nativo:** liquido + risparmi + power. Il power si ottiene dai VESTS propri, convertiti con un calcolo esatto su `bigint` arrotondato per difetto: `vests × total_vesting_fund / total_vesting_shares`.
  - Le deleghe non cambiano la proprietà: i VESTS delegati ad altri contano, quelli ricevuti no.
  - SBD/HBD = liquido + risparmi.
  - La suddivisione liquido / risparmi / power è una *posizione* e arriverà con la Fase 3. Le ricompense da riscuotere arriveranno con i claim (Fase 2).
- **Concordanza tra i nodi** (ADR 0005). L'account si legge dai primi due nodi che rispondono e i campi del saldo devono coincidere. Il confronto non usa le proprietà globali, che cambiano a ogni blocco.
  - Se un solo nodo risponde, il suo dato vale.
  - Se due nodi non concordano, la chain risulta fallita: resta valido lo snapshot precedente, invece di salvarne uno sbagliato.
- **Ordine dei nodi:** prima il nodo dell'utente (`STEEM_NODE_URL`, `HIVE_NODE_URL`), poi quelli pubblici. Ogni nodo ha il suo gate.

### Fornitori per Solana
- **Saldi:** `helius-das` → `zerion` → `helius-rpc` → `solana-rpc` (RPC pubblico).
- **Attività:** `helius-rpc` → `solana-rpc`. Un wallet è attivo se ha SOL o almeno una firma.
- **La lettura via RPC è la verità:** SOL con `getBalance` e i token di entrambi i programmi (classico e Token-2022) con importi esatti in stringa. Quando un mint compare su più conti token, i saldi si sommano.
- **Zerion copre ora anche Solana.** Ogni wallet chiede solo le chain della sua famiglia.

### Prezzi
- **DefiLlama e CoinGecko conoscono SOL, STEEM, SBD, HIVE e HBD per coin id:** `solana`, `steem`, `steem-dollars`, `hive`, `hive_dollar`. Gli id sono stati verificati con fixture registrate dal vivo.
- **I token SPL usano la piattaforma `solana`.**

## Alternative scartate
- **VESTS come asset separato, con un prezzo derivato da STEEM:** è il dato on-chain più fedele. Serve però un fornitore di prezzi che dipende da un altro fornitore, cioè una dipendenza circolare nel registro, per un dettaglio che appartiene alle posizioni.
- **Saldi Solana come `number` con controllo dell'intervallo:** perde i saldi grandi invece di leggerli.
- **Un solo nodo Steem/Hive:** un nodo indietro o sbagliato produrrebbe uno snapshot falso senza che nessuno se ne accorga.

## Conseguenze
- Lo STEEM mostrato include il power: per un account con molto SP (per esempio un witness) è la voce principale del patrimonio, ed è corretto che lo sia.
- Il valore in STEEM del power cresce lentamente a ogni blocco, anche senza movimenti. È l'inflazione distribuita agli staker, non un errore.
- Due nuovi pacchetti: `packages/solana` e `packages/graphene`. La migrazione 0007 aggiunge Steem e Hive alla tabella `chains`. Un test del worker verifica che ogni chain dei cataloghi esista nel database.

## Quando rivederla
- Quando arrivano le posizioni (Fase 3): liquido, risparmi, power e deleghe diventano righe distinte.
- Se CAIP pubblica un namespace ufficiale per Steem/Hive.
- Se Helius DAS iniziasse a segnalare lo spam: oggi lo spam di Solana dipende da Zerion e dai prezzi mancanti.
