# Spike di esecuzione (Agents 3-2, 2026-12-15)

Domande del [piano Agents 3](../piani/fase-agents-3.md), blocco 3-2:

- il signer sa firmare le azioni di Hyperliquid con le librerie che ha già?
- cosa offre Hyperliquid tra tipi d'ordine, chiavi di sola operatività, flussi, limiti e latenze?
- come si verificano gli swap di Jupiter e di un aggregatore EVM?
- quale seconda piattaforma perp conviene?
- quale prezzo usare per gli ordini sintetici?

**Metodo**
- Documentazione ufficiale, scaricata in markdown il 2026-12-15.
- Chiamate vere: testnet di Hyperliquid e Pacifica, API pubbliche degli aggregatori e di Jupiter.
- Le firme le fa una chiave usa e getta generata dallo spike, senza fondi. Si usano solo indirizzi pubblici noti, mai quelli dell'utente.
- Il codice sta in [`spikes/execution/`](../../spikes/execution/README.md) (fuori dal workspace). Le chiavi usa e getta stanno in `spikes/execution/output/`, che git ignora.

## 1. Hyperliquid

### Firma con le sole librerie del signer
- `spikes/execution/src/hl/sign.mjs` usa solo `@noble/curves` e `@noble/hashes`, le stesse versioni del signer, e implementa tre cose (circa 200 righe):
  - un msgpack ridotto: mappe con chiavi stringa, liste, stringhe, interi, booleani, nil;
  - l'hash dell'azione L1: `keccak(msgpack(azione) ‖ nonce u64 ‖ flag vault [‖ vault] [‖ 0x00 ‖ expiresAfter u64])`;
  - EIP-712 per i due schemi:
    - "Agent" `{source, connectionId}` con dominio `Exchange`, chainId 1337, per ordini, cancellazioni, leva, TWAP, trailing e scheduleCancel;
    - `HyperliquidSignTransaction` per le azioni firmate dall'utente (prelievo, invii, `approveAgent`), con `signatureChainId` 0x66eee.
- **Tutti i 21 vettori di prova dell'SDK Python ufficiale coincidono** (`tests/signing_test.py`), su mainnet e testnet, compresi vault, cloid, trigger, prelievo e invio di USDC.
- **Testnet, con la chiave usa e getta** (senza fondi): l'API risponde "User or API Wallet `<indirizzo>` does not exist", dove l'indirizzo è quello recuperato dalla firma. È sempre stato il nostro per tutte queste azioni:
  - ordine GTC con cloid;
  - ordine con `expiresAfter`;
  - TP/SL legati alla posizione;
  - `trailingStop`, `twapOrder`, `scheduleCancel`, `cancelByCloid`, `updateLeverage`;
  - `approveAgent`, che risponde "Must deposit before performing actions", con il nostro indirizzo.
- **Conseguenza:** il signer firma Hyperliquid senza dipendenze nuove. Riceve l'azione strutturata, la controlla, la codifica e la firma da sé, come prevede l'ADR 0042. Le prove del blocco 3-4 partono da questi vettori.
- **Attenzioni:**
  - l'ordine dei campi conta (msgpack mantiene l'ordine di inserimento);
  - gli importi viaggiano come stringhe decimali senza zeri finali;
  - gli indirizzi vanno in minuscolo;
  - un errore di firma non dice cosa è sbagliato, ma restituisce un indirizzo diverso dal nostro.

### Tipi d'ordine e funzioni (documentazione, verificata dove indicato)

| Funzione | C'è? | Note |
|---|---|---|
| Limit GTC, IOC, ALO (post-only), market (IOC aggressivo) | sì | Nozionale minimo 10 USDC. Prezzo con al massimo 5 cifre significative e `6 − szDecimals` decimali. |
| Reduce-only | sì | |
| Id cliente (`cloid`, 128 bit) | sì | Lettura per cloid con `orderStatus`; cancellazione con `cancelByCloid`. |
| Scadenza dell'azione (`expiresAfter`) | sì | Scaduta, costa 5 volte il limite per indirizzo. |
| TP/SL nativi | sì | `grouping: normalTpsl`: legati all'ordine padre (OCO), messi solo se il padre si esegue tutto. `positionTpsl`: legati alla posizione, che seguono la quantità. Scattano sul mark; in versione market hanno il 10% di slittamento massimo. |
| **Trailing stop nativo** | **sì** | Azione `trailingStop`: distanza in % o in prezzo, prezzo di attivazione facoltativo, sul mark. **Nell'ADR 0042 era sintetico**: ora può essere nativo. |
| TWAP | sì | Da 5 minuti a 7 giorni, totale minimo 100 USDC, sotto-ordini ogni 30 secondi o più, slittamento massimo 3%. |
| Cancellazione programmata | **non per noi** | `scheduleCancel` cancella tutti gli ordini aperti all'ora data. **Sulla mainnet si attiva solo dopo 1 milione di dollari di volume scambiato** dal conto (verificato il 2026-12-16): per i wallet gestiti non c'è. |
| Modifica | sì | `modify`, `batchModify`. |
| Sotto-conti e vault | sì | `vaultAddress` nell'azione. |

### Chiavi di sola operatività (agent wallet)
- Si autorizzano con `approveAgent`, firmato dalla chiave principale. Per conto si possono avere una chiave senza nome e fino a 3 con nome, più 2 per ogni sotto-conto.
- La scadenza si scrive nel nome (`valid_until <ms>`), al massimo 180 giorni.
- Una chiave nuova senza nome sostituisce la precedente; una con lo stesso nome la sostituisce. La documentazione chiede di **non riusare mai l'indirizzo di una chiave revocata**: i suoi nonce possono essere cancellati e le vecchie firme tornerebbero valide. Al rinnovo il signer genera sempre una chiave nuova.
- **Una chiave di sola operatività non può prelevare né trasferire** (verificato sulla mainnet il 2026-12-16): `withdraw3` e `usdSend` firmati dall'agente vengono letti come azioni del conto dell'agente, che è vuoto ("Must deposit before performing actions"), e il saldo del conto principale non cambia.
- **Nonce:**
  - si tengono i 100 più alti per firmatario (la chiave di sola operatività ha i suoi);
  - ogni nonce nuovo deve superare il più piccolo dei 100 e non essere mai stato usato;
  - deve stare tra T − 2 giorni e T + 1 giorno.

  Basta un contatore atomico per chiave, portato avanti all'ora in millisecondi, che il signer tiene da sé.

### Deposito e prelievo
- **Deposito:** si mandano USDC nativi su Arbitrum (`0xaf88…5831`) al contratto Bridge2 (`0x2df1c51e09aecf9cacb7bc98cb1742757f163df7`), che li accredita al mittente in meno di un minuto.
  - **Sotto i 5 USDC si perdono:** il signer deve rifiutare un deposito sotto i 5 USDC.
  - È un normale `transfer` di un token: lo scopo `venue-deposit` è un invio verso un indirizzo fisso, che il signer sa già controllare.
  - La documentazione chiama questo ponte "legacy" e consiglia il CCTP di Circle, ma è ancora molto usato: 84 depositi in 20.000 blocchi (circa 1,4 ore) il 2026-12-15. Il CCTP (approve + `depositForBurn`) resta un'opzione per dopo.
  - Testnet: Bridge2 `0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89` su Arbitrum Sepolia, token `USDC2` `0x1baAbB04529D43a73232B713C0FE471f7c7334d5` (letti dal contratto).
- **Prelievo:** azione `withdraw3` firmata dalla chiave principale, senza transazione su Arbitrum. Costa 1 USDC e arriva in 3–5 minuti. Il signer controlla che la destinazione sia il wallet stesso.
- **Faucet della testnet:** 1.000 USDC finti solo agli indirizzi che hanno già depositato sulla mainnet. La chiave usa e getta non li riceve: servono USDC mandati da un conto che ha usato il faucet (vedi "Da completare").

### Flussi websocket (misurati per 20 secondi sulla testnet e sulla mainnet, dal PC)
- Connessione aperta in circa 0,5 secondi; prima risposta a una sottoscrizione in circa 0,25–0,45 secondi.
- `ping` → `pong` in circa 0,25 secondi. Il server chiude la connessione dopo 60 secondi senza messaggi.
- Riconnessione: nuova connessione in circa 0,5 secondi, primo libro dopo 0,24 secondi.
- Le richieste (`post`) passano anche dal websocket, sia le letture sia le azioni firmate, in circa 0,26 secondi.

| Flusso (BTC, mainnet) | Messaggi al secondo | Note |
|---|---|---|
| `bbo` (miglior denaro e lettera) | ~4 | Il più rapido per il prezzo. |
| `trades` | ~2,7 | |
| `activeAssetCtx` (mark, funding, OI) | ~1 | |
| `l2Book` | 0,1–0,3 | Meno frequente del previsto: per gli scatti usare `bbo` o il mark. |
| `allMids` | ~0,1 | Grosso: 50–230 KiB in 20 secondi. |
| `clearinghouseState`, `openOrders` (utente) | ~0,25 | Una fotografia ogni circa 4 secondi. |
| `userFills` (utente) | — | Il primo messaggio è una fotografia (`isSnapshot`). |

### Limiti
- **Per IP:**
  - 1.200 punti di peso al minuto in REST: un'azione pesa 1 (+1 ogni 40 nel batch); `l2Book`, `allMids`, `clearinghouseState` e `orderStatus` pesano 2; le altre letture 20;
  - websocket: al massimo 10 connessioni, 1.000 sottoscrizioni, 2.000 messaggi al minuto;
  - **al massimo 10 utenti diversi nei flussi per utente.**
- **Per indirizzo:** 10.000 azioni iniziali, più 1 per ogni USDC scambiato. A limite raggiunto resta un'azione ogni 10 secondi; le cancellazioni hanno un margine in più. In alternativa `reserveRequestWeight` compra azioni a 0,0005 USDC l'una.
  - Un wallet piccolo che opera molto se le consuma presto: il risk engine deve contare le azioni.
- **Ordini aperti:** 1.000 per utente.
- **Conseguenza per il motore (nuova rispetto all'ADR 0042):** con un solo IP, i flussi per utente reggono al massimo 10 wallet gestiti con conto su Hyperliquid. Oltre i 10 servono altre strade:
  - letture REST periodiche: `clearinghouseState` pesa 2, quindi 100 wallet ogni 10 secondi costano 1.200 al minuto, cioè tutto il limite;
  - più IP in uscita;
  - un nodo Hyperliquid in sola lettura.

  Da scrivere nel blocco 3-6; per la beta i 10 bastano.

### Latenze (5 richieste per tipo, con curl)

| Da | Lettura (`l2Book`) | Azione (`/exchange`) |
|---|---|---|
| PC dell'utente (Italia) | 0,26–0,37 s | 0,27–0,28 s |
| VPS (Hetzner) | 0,29–0,34 s | 0,30–0,42 s |

- La connessione TLS si chiude in Europa (CDN) in 35–75 ms; il resto è il viaggio verso i server di Hyperliquid.
- La documentazione dà una mediana di 0,2 secondi per chi sta vicino ai server.
- **Dal VPS ogni azione costa circa 0,3 secondi.** Basta per ordini manuali, stop e strategie su candele; non per fare market making.
- Obiettivo proposto per la 3-7: intento → accettazione sotto 1 secondo al 95° percentile, da misurare nel Log.

## 2. Swap

### Jupiter (Solana)
- **Swap API V2** su `api.jup.ag/swap/v2`. La V1 (`/quote`, `/swap-instructions`) è da migrare.
- Senza chiave: 0,5 richieste al secondo. Con la chiave gratuita del portale, di più.
- `/build` restituisce le istruzioni grezze e nessuna commissione di Jupiter. `/order` restituisce una transazione già fatta, che passa anche dagli RFQ (JupiterZ) e non si può modificare. **Per noi `/build`**: costruisce il worker, controlla il signer.
- **Cosa decodifica il signer senza fidarsi dell'API** (`spikes/execution/src/swap/jupiter.mjs`, provato su SOL→USDC e USDC→BONK):
  - programma Jupiter v6 `JUP6Lkb…`, istruzione `shared_accounts_route_v2`, riconosciuta dal discriminatore Anchor;
  - i campi fissi stanno all'inizio dei dati: `in_amount`, `quoted_out_amount`, `slippage_bps`, `platform_fee_bps`;
  - minimo ricevuto = `quoted − quoted × slippage / 10.000`, identico a `otherAmountThreshold` dell'API;
  - il conto che riceve è all'indice 5 ed è l'ATA del wallet per il token d'uscita (ricalcolato dallo spike); il firmatario è solo il wallet.
- **Istruzioni accessorie** da ammettere una per una nel decodificatore:
  - prezzo del compute budget;
  - creazione idempotente dell'ATA del wallet;
  - `transfer` di SOL verso il proprio conto WSOL e `syncNative`;
  - `closeAccount` del WSOL verso il wallet.
- **Attenzione alle lookup table** (4–5 per swap): un conto preso da una lookup table non è scritto nel messaggio e il signer, senza RPC, non lo può leggere. Regola: wallet, ATA d'origine e ATA di destinazione devono stare tra le chiavi scritte nel messaggio, altrimenti il signer rifiuta. Il worker compila il messaggio da sé e le tiene fuori dalle lookup table.

### Aggregatori EVM (USDC → WETH su Arbitrum, 100 USDC, provati senza chiave)

| Aggregatore | Senza chiave | Reti | Commissione | Calldata decodificabile | Spender da approvare |
|---|---|---|---|---|---|
| **KyberSwap** | sì, 3 richieste/s con `x-client-id` | 18 (Ethereum, Arbitrum, Base, BNB, OP, Polygon, Avalanche, Linea, Sonic, Berachain, Unichain, **HyperEVM**, Monad…) | nessuna | **sì**: `swap(SwapExecutionParams)`, la descrizione contiene token d'ingresso e d'uscita, importo, `minReturnAmount`, `dstReceiver`; letti dallo spike | router `0x6131B5fa…37b5` |
| **Velora** (ex ParaSwap) | sì, 1/s e 5.000 al giorno | 10+ | commissione partner di 0,01% nella risposta di prova | **sì**: `swapExactAmountIn(executor, GenericData{…, toAmount = minimo, beneficiary})`; altre funzioni per alcune route | Augustus v6.2 `0x6a000f20…1068` |
| **LI.FI** | sì, ma 200 richieste ogni 2 ore | molte, anche cross-chain | **0,25%** senza accordo | sì (`swapTokens…V3`: `receiver`, `minAmountOut`), ma molte facet | diamond `0x1231DEB6…4EaE` |
| 0x | no: chiave gratuita | molte | dipende dal piano | da documentazione: Settler con `(recipient, buyToken, minAmountOut)`; non provato | AllowanceHolder |
| 1inch | no: chiave gratuita | molte | — | da documentazione: `swap(executor, desc, data)` sì, le varianti `unoswap` impacchettano gli indirizzi; non provato | router v6 |
| Odos | API non raggiungibile il 2026-12-15 (errore Cloudflare 1033, anche la documentazione) | — | — | `swapCompact` ha una codifica compressa, difficile da decodificare | — |
| OpenOcean | bloccato da Cloudflare (403) da questo IP | — | — | — | — |

- Risultato della prova:
  - minimo ricevuto: Kyber 0,071579 WETH, Velora 0,071596, LI.FI 0,071419 (con la sua commissione);
  - destinatario sempre il wallet che chiedeva;
  - Kyber e Velora hanno risposto in 0,3–1,5 secondi.
- **Proposta: KyberSwap come aggregatore EVM**, con Velora come seconda route dietro la stessa capacità: due decodificatori nel signer. È gratis, non ha commissione, ha più reti (anche HyperEVM) e il calldata si legge.
  - Il signer controlla: router della rete nella lista, `dstReceiver` = wallet, token e importo, `minReturnAmount` non sotto il prezzo peggiore del mandato, nessun destinatario di commissioni.
  - L'approvazione è dell'importo esatto verso il router.
  - Il router stesso garantisce che il destinatario riceva almeno il minimo, oppure la transazione fallisce.

### Confronto con CRYPTO MANAGER (rilettura del modulo `routing`, 2026-12-15)
- Lì le route erano quattro, dietro una porta `RouteProvider`:
  - **1inch** e **Uniswap Trading API**, entrambe con chiave;
  - Uniswap scartava da sé le route che chiedevano una firma Permit2;
  - **Relay**, per gli spostamenti tra reti;
  - **FixedFloat**, un exchange custodial con tetto per operazione.
- Il signer di allora trattava il calldata del router come **opaco**:
  - controllava solo il router in una lista e una seconda firma della chiave di approvazione;
  - non leggeva destinatario né minimo ricevuto.
  - La proposta di oggi è più forte: il signer decodifica il calldata e confronta destinatario e minimo con il mandato. Senza internet, la seconda firma non dice nulla su cosa fa davvero la transazione.
- Si riprende la **scelta delle route come funzione pura**, con fallback in ordine e spareggi deterministici: `rankSwapQuotes` in `core` (Agents 3-3). Si confronta il guadagno netto dopo il gas, con il minimo garantito come spareggio.
- **1inch e Uniswap** restano possibili come route in più dietro la stessa capacità, se Kyber e Velora risultano peggiori in pratica. Servono una chiave e un decodificatore ciascuno:
  - Uniswap con Permit2 richiederebbe al signer di firmare messaggi EIP-712 di permesso: per ora no;
  - le varianti `unoswap` di 1inch impacchettano gli indirizzi.
- **Relay** servirà per i bridge, per esempio USDC verso Arbitrum per il deposito su Hyperliquid, nei task degli airdrop (Agents 6). **FixedFloat** no: è custodial, e Agents resta non custodial.

## 3. Seconda piattaforma perp

| | **Pacifica** | Lighter | Extended | Aster | dYdX v4 |
|---|---|---|---|---|---|
| Rete | Solana | zk-rollup su Ethereum (e Robinhood Chain) | Arc, la L1 di Circle (da Starknet il 22/10/2026) | BNB Chain / sua chain | Cosmos |
| Chiave di sola operatività | **sì**: "API Agent Keys", legate dal wallet principale; collegamento e revoca solo dal principale (sui prelievi: [controllo del 2026-12-25](#pacifica-controllo-senza-fondi-2026-12-25)) | sì: ECDSA secp256k1, con whitelist di mercati, scadenza e IP; i prelievi tornano solo al proprietario | sì (chiavi Stark) | sì (API wallet) | sì (authenticator) |
| Firma | **ed25519 su JSON compatto con chiavi ordinate**: il signer ha già ed25519 (Solana) | tx con hash Poseidon, solo con la loro libreria Go/WASM, anche con le chiavi ECDSA | Stark (Pedersen): libreria nuova nel signer | da approfondire | protobuf Cosmos, firma secp256k1 |
| Testnet | **sì**, `test-api.pacifica.fi`, provata | sì | sì | sì (Aster Chain) | sì |
| Punti | **sì**, 10M a settimana, in corso | solo su Robinhood Chain | sì | sì (stage 6) | no |
| Funzioni native | limit, stop, TP/SL, TWAP; OCO, trailing e scale tra le "strategie" (da verificare se passano dall'API) | limit, stop, TWAP | da approfondire | da approfondire | da approfondire |

- **Pacifica provata** (`spikes/execution/src/perp/pacifica.mjs`) con una chiave usa e getta:
  - un ordine firmato bene arriva fino al controllo del conto ("Account must have registered … first deposit");
  - lo stesso ordine con la firma sbagliata riceve "signature_verification_failed";
  - dunque lo schema di firma è giusto.
  - Limiti: 100 crediti al minuto senza chiave di configurazione, 300 con la chiave, di più con il livello di commissioni.
- **Proposta: Pacifica.** È l'unica che il signer firma con quello che ha già, ha testnet e punti attivi, e la segui già tra gli airdrop.
  - Il deposito passa da un programma Solana: un decodificatore in più, da studiare nel blocco della piattaforma.
  - Lighter è interessante per le restrizioni delle chiavi, ma obbliga a portare la loro libreria di firma nel signer.

## 4. Prezzo di riferimento per gli ordini sintetici sugli swap

Il mid della mainnet di Hyperliquid confrontato con lo swap eseguibile nello stesso momento (3 campioni):

| | Hyperliquid (mid del perp) | Swap | Differenza |
|---|---|---|---|
| SOL | 55,87 | Jupiter, 1 SOL → USDC: 55,82–55,85 | da −2,6 a −9,5 bps |
| ETH | 1.390,5 | Kyber su Arbitrum, 1 WETH → USDC: 1.389,5–1.389,8 | da −4,4 a −7,3 bps |

**Proposta, in due fasi:**
1. **Scatto:** sul prezzo in streaming di Hyperliquid (`bbo` o mark), per gli asset che ci sono. È gratis, aggiornato più volte al secondo e vicino allo swap entro una decina di bps sui grandi.
   - Per gli asset che non ci sono: preventivo dell'aggregatore a intervalli, con i limiti di sopra (Jupiter 0,5/s senza chiave, Kyber 3/s).
   - I prezzi del database (ogni 15 minuti) sono troppo lenti.
2. **Esecuzione:** preventivo nuovo, con minimo ricevuto pari al prezzo peggiore scelto dall'utente (nel mandato). Se il preventivo è sotto, non si esegue e si avvisa, come previsto nella 3-9.

La differenza tra perp e spot (basis e funding) si mostra all'utente accanto al prezzo di scatto.

## Giro con i fondi, sulla mainnet (2026-12-16)
Niente testnet: l'utente ha mandato 20 USDC (con "Send" dall'app) all'indirizzo usa e getta, e `HL_NETWORK=mainnet node src/hl/funded.mjs` ha fatto un ordine BTC da circa 15 USDC. Costo del giro: circa 0,015 USDC fra commissioni e differenza di prezzo, più 1 USDC che Hyperliquid prende a chi invia verso un indirizzo nuovo.

- **Un invio arriva sul saldo spot**, non sui perp: prima si sposta con `usdClassTransfer` (firmato dalla chiave principale). Un deposito dal Bridge2, come quello dei wallet gestiti, va invece sui perp.
- **Chiave di sola operatività:** autorizzata con nome e scadenza; `extraAgents` la elenca come `{name, address, validUntil}`. Non può prelevare né trasferire (sopra).
- **Il cloid non è unico:** lo stesso ordine mandato due volte con lo stesso cloid diventa **due ordini aperti**; `orderStatus` per cloid dà l'ultimo e `cancelByCloid` cancella solo quello. La regola del motore (mai un secondo invio dello stesso ordine; senza risposta si cerca per id) è quindi necessaria, non solo prudente.
- **Lettura per cloid:** ordine aperto, poi `canceled` dopo `cancelByCloid`; un cloid mai visto dà `unknownOid`.
- **TP/SL agganciati (`normalTpsl`):** l'entrata IOC si esegue (`filled`), i due figli rispondono `waitingForTrigger` e compaiono subito fra gli ordini aperti **con il loro cloid**, come "Take Profit Market" e "Stop Market". Chiusa la posizione, la piattaforma li cancella da sé (`reduceOnlyCanceled`). Il rischio aperto del motore (figli senza cloid visti come ordini altrui) non c'è. Se un figlio scatta, il suo fill porta il suo oid, che il motore conosce già dagli ordini aperti.
- **Trailing stop nativo:** l'azione `trailingStop` è accettata e resta aperta come "Trailing Stop Market", ma **senza cloid**: il motore dovrebbe riconoscerlo dall'oid della risposta. Da decidere nella 3-7.
- **`expiresAfter` nel passato:** rifiutata come azione intera, "Action already expired".
- **`scheduleCancel`:** rifiutato, serve 1 milione di dollari di volume (sopra).
- **Fill:** ognuno con `tid`, oid, cloid (se l'ordine lo aveva), commissione in USDC (0,0067 per 15 USDC: 0,045%) e PnL chiuso.
- **Limite per indirizzo:** 18 richieste usate su 10.029 (il tetto cresce con il volume).

Le risposte vere (un ordine con TP e SL, un'azione scaduta) e le letture del conto usa e getta sono le fixture della suite di contratto di `HyperliquidVenue` (`packages/hyperliquid/fixtures/hyperliquid-execution.json`, registrate con `record-fixtures execution <run.json>`). Nessuna chiave e nessun indirizzo dell'utente nei file.

## Pacifica, controllo senza fondi (2026-12-25)
Primo passo del blocco 8-1 di [Agents 8](../piani/fase-agents-8.md), sulla **mainnet**, con chiavi usa e getta e conti vuoti. Le richieste
si firmano sul PC; il VPS le inoltra soltanto con `curl`, quindi non riceve chiavi. Ogni prova è stata ripetuta con lo stesso esito.

**Il VPS può operare?** Nessun blocco visto: le risposte sono identiche dal PC e dal VPS.

| Richiesta | Risposta |
|---|---|
| Prezzi | 200 |
| Apertura dello streaming | 101 (aperto) |
| Ordine da un conto vuoto | 403 "Account must have registered with platform by completing their first deposit" |
| Lo stesso con la firma sbagliata | 400 "signature does not match" |
| Collegare una chiave per gli ordini | 200, anche senza deposito |

- **Il 403 ha due significati:** "restricted region" secondo la documentazione, oppure conto senza deposito. L'adapter deve leggere il
  testo, non solo il numero.
- Tempi dal VPS: circa 0,3 secondi a richiesta, connessione compresa.

**Cosa può fare la chiave per gli ordini?** La stessa richiesta è stata firmata dal conto, dalla chiave collegata e da una chiave estranea.

| Operazione | Conto | Chiave collegata | Chiave estranea |
|---|---|---|---|
| Ordine, leva, margine isolato | conto senza deposito | conto senza deposito | non autorizzata |
| Prelievo di USDC | conto senza deposito | **conto senza deposito** | non autorizzata |
| Invio di USDC a un altro conto | conto senza deposito | **conto senza deposito** | non autorizzata |
| Deposito in un vault che non esiste | vault non trovato | **vault non trovato** | non autorizzata |
| Elenco delle chiavi collegate e di quelle di lettura | sì | sì | non autorizzata |
| Collegare chiavi, revocarle, cambiare gli indirizzi permessi | sì | **no**, firma rifiutata | firma rifiutata (provata solo la revoca) |

- **La chiave collegata supera il controllo di autorizzazione anche per prelievi e invii.** Non prova che l'operazione riesca: un divieto
  più preciso potrebbe arrivare dopo il controllo del conto. Si chiude solo con dei fondi. Fino ad allora va trattata come una chiave che
  può spostare tutto ciò che sta su Pacifica, a differenza di quella di Hyperliquid.
- **Limite sugli indirizzi IP: funziona.** Fino a 10 indirizzi per chiave. Fuori dall'elenco sono rifiutati ordini, prelievi e letture
  firmate. La revoca ha effetto subito.
- **Attenzione a IPv6:** il VPS esce in IPv6 se può, e un elenco con il solo IPv4 lo rifiuta. I contenitori dell'app escono solo in IPv4,
  quindi oggi basta quello; se un giorno Docker attiva IPv6, l'elenco va aggiornato prima.

**Limiti di lettura:** 100 crediti al minuto per IP secondo le risposte (`q=1000`, moltiplicato per 10), contro i 125 dei documenti. Il
numero dei crediti rimasti oscilla fra una risposta e l'altra: serve un margine.

**Non provato:** ritrovare un ordine rimasto senza risposta e il doppio invio dello stesso id (serve un conto con fondi); l'invio di SOL a
un altro conto, perché il nome dell'operazione nella documentazione non corrisponde alla firma attesa.

**Aggiunte del blocco 8-3** (stesso giorno, ancora senza fondi; prova in `spikes/execution/src/perp/pacifica-limit-first.mjs`):
- Il limite sugli indirizzi **non si può accendere prima** di collegare la chiave: per questo la chiave nasce "in attesa" nel signer
  ([ADR 0050](../adr/0050-conto-pacifica-nel-signer.md)).
- Una firma scaduta riceve 400 "signature expired"; un conto senza depositi 404, che per noi vuol dire saldo zero.
- Il valore del conto è saldo più guadagno delle posizioni ai prezzi correnti, senza il funding non ancora pagato (ricalcolato su un
  conto pubblico).
- La leva di partenza è la massima del mercato: `/account/settings` elenca solo i mercati cambiati.
- Le risposte di rifiuto possono contenere l'indirizzo di chi chiama: l'adapter lo toglie prima dei log.
- Deposito: chiamata al programma su Solana, da 10 USDC, circa 0,000005 SOL di rete. Prelievo: da 1 USDC, ne costa 1.

**Aggiunte del blocco 8-4** (stesso giorno, da documentazione, SDK, letture di conti pubblici e, dove scritto, dalla prima prova con fondi):
- **Il nostro id è un UUID**, lo stesso dell'ordine nel nostro database.
- **Uno stop che scatta finisce** (`stop_triggered`) e al suo posto nasce un ordine a mercato con un altro numero e senza il nostro id.
  Nelle risposte registrate i due distano al massimo 2 millesimi di secondo.
- Stop e take profit agganciati all'ingresso compaiono subito fra gli ordini aperti. Con una chiusura a mano
  Pacifica li toglie tutti nello stesso istante, insieme agli altri stop (visto con un ordine vero il 2026-12-25).
- **Più uscite sulla stessa posizione:** uno stop messo con `create_stop_order` si aggiunge e tiene il nostro id. Un take profit messo con
  `set_position_tpsl` toglie quello agganciato all'ingresso, si aggiunge agli altri con una quantità, e **perde il nostro id**: nelle
  risposte `client_order_id` è vuoto e la cancellazione con il nostro id riceve `UnusedClientOrderId`.
- **Le uscite agganciate valgono per tutta la posizione:** la loro quantità nelle risposte è 0.
- **Costo delle letture** (intestazione `q=1000`, in decimi di credito): conto, posizioni e ordini aperti 1; prezzi 1–2; storico di
  ordini e vendite circa 10; candele 12. La lettura delle posizioni può essere in ritardo, lo dice la documentazione.
- **Candele:** `/kline`, al massimo 4.000 per richiesta, con intervalli da 15 minuti a 1 giorno. Un mercato che non esiste dà un elenco
  vuoto, non un errore.
- Ordine minimo 10 USDC. Mercati: 80, di cui 7 fra le crypto dell'elenco con almeno 250.000 dollari di scambi in 24 ore.
- **Testnet:** un programma sulla devnet di Solana dà USDC finti, ma la rete chiede prima SOL di prova da
  [faucet.solana.com](https://faucet.solana.com), con un accesso GitHub.

## Trailing stop dei tre DEX (2026-12-26)
Dalle documentazioni ufficiali, dal giro con i fondi qui sopra (Hyperliquid) e da trailing veri di conti pubblici (Pacifica e Imperial).
Su Pacifica e Imperial **non è ancora stato provato con un ordine nostro**.

| | Hyperliquid | Pacifica | Imperial |
|---|---|---|---|
| **Come si chiama** | azione `trailingStop` | "order strategy" `trailing_stop`, dal 2026-09-13 | tipo d'ordine 4, `Ratchet` |
| **Distanza** | percentuale o dollari | percentuale (0,01%–99,99%) o dollari | solo dollari (`ratchetSize`) |
| **Prezzo seguito** | mark | mark, medio o ultimo | mark, come ogni suo scatto |
| **Prezzo di partenza** | sì | sì | sì, con `worstPrice`: comincia quando il prezzo lo supera di una distanza |
| **Quantità** | fissa | fissa, o tutta la posizione al momento dello scatto | percentuale della posizione |
| **Se la posizione finisce** | sparisce (`reduceOnlyCanceled`) | sparisce, se legato alla posizione (`position_exit`) | non documentato |
| **Modifica** | non documentata: si toglie e si rimette | sì, anche mentre segue il prezzo | sì (`ratchetSize`, `worstPrice`) |
| **Il nostro id** | no, risponde con il suo numero | no, risponde con `strategy_id` | no, risponde con `orderPda` |
| **Limiti** | non documentati | 100 strategie aperte per conto | 50 fra limiti e stop l'ora; non è scritto se il trailing conta |
| **Allo scatto** | ordine a mercato | ordine a mercato, una volta sola, anche parziale | a mercato entro lo scarto accettato; se fallisce, la posizione resta scoperta |

- Su Imperial `worstPrice` è obbligatorio: il trailing non vende mai a un livello peggiore, nemmeno se il prezzo lo salta. I trailing si
  leggono con `includeTrailingStops=true`; prezzi e distanza sono in unità di 10⁻⁹ dollari.
- Su Pacifica una strategia si legge per numero solo aggiungendo `?account=` (senza risponde 400). Quando scatta, l'ordine a mercato che lascia
  ha un numero suo e un id cliente inventato dal DEX.
- Su Hyperliquid il livello è `triggerPx`; il prezzo migliore è scritto solo in `triggerCondition`.
- Fonti: [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/trailing-stops),
  [Pacifica](https://docs.pacifica.fi/api-documentation/api/rest-api/order-strategies/strategy-parameters.md),
  [Imperial](https://docs.imperial.trade/trading/order-types.md) e la sua API. Decisione: [ADR 0058](../adr/0058-trailing-della-piattaforma.md).

## Effetti sul piano e sull'ADR 0042
- **Trailing:** su Hyperliquid diventa nativo (`trailingStop`, verificato, ma senza cloid). Il trailing sintetico del motore serve per gli swap e per le piattaforme che non lo hanno. Nella 3-7 resta lo stop nativo come rete di sicurezza.
- **`venue-deposit` su Hyperliquid:** è un invio di USDC al Bridge2, con un minimo di 5 USDC controllato dal signer.
- **Firma di Hyperliquid nel signer:** circa 200 righe e nessuna dipendenza nuova. I vettori dell'SDK diventano i test del blocco 3-4.
- **Motore:** limite di 10 utenti per IP nei flussi per utente, e budget delle azioni per indirizzo nel risk engine.
- **Dead man's switch:** non disponibile (`scheduleCancel` chiede 1 milione di volume). La protezione quando il motore è fermo resta lo stop nativo, sempre presente sugli ordini che aprono rischio.
- **Scelte da confermare:** Pacifica come seconda piattaforma; KyberSwap (più Velora) come aggregatore EVM; Jupiter `/build`.
