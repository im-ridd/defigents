# Ricerca 01 — Provider di dati ed esecuzione

> Stato: bozza di ricerca, da confermare con lo spike (sezione 5) prima di scrivere gli ADR.
> Verificata il 2026-11-28. I limiti dei piani gratuiti cambiano spesso: ogni numero qui va riverificato nella pagina ufficiale prima di dipenderne.

## 1. La lezione da cui partire

A maggio 2026 Dune ha annunciato la chiusura di **Sim API** (balances, activity, posizioni DeFi multichain), spenta il 1° agosto 2026. Chi ci aveva costruito sopra senza astrazione ha dovuto riscrivere.
A luglio 2026 anche **Zapper** (dashboard e API) ha annunciato la chiusura, effettiva dal 3 agosto 2026.
Nello stesso periodo Etherscan ha tolto Base, BNB, Optimism e Avalanche dal piano gratuito.

Conclusione: **nessun provider esterno è permanente**. L'app non deve "usare Zerion" o "usare Alchemy": deve chiedere una *capacità* ("dammi i saldi di questo indirizzo su questa chain") a un router che sceglie chi la fornisce.

## 2. Architettura anti-lock-in

### 2.1 Capacità, non provider
Il core definisce porte per **capacità**. Ogni provider è un adapter che dichiara quali capacità copre e su quali chain.

| Capacità | Domanda a cui risponde |
|---|---|
| `RpcTransport` | lettura/scrittura grezza sulla chain |
| `BalanceProvider` | quali asset e quanti, su un indirizzo |
| `HistoryProvider` | elenco grezzo delle transazioni/trasferimenti |
| `TxInterpreter` | cosa *significa* una tx (swap, claim, bridge, stake…) |
| `PositionProvider` | posizioni DeFi (lending, LP, perp, staking) |
| `PriceProvider` | prezzo attuale e storico di un asset |
| `MarketDataProvider` | TVL, fee, yield, sblocchi (radar) |
| `RewardsProvider` | ricompense e claim disponibili |
| `SecurityProvider` | spam, token malevoli, indirizzi a rischio, approvals |
| `SimulationProvider` | effetto atteso di una tx prima di firmarla |
| `RouteProvider` | come eseguire un intento (swap/bridge) al prezzo migliore |
| `VenueAdapter` | trading su perp DEX / CEX (ordini, posizioni, funding) |
| `ExecutionProvider` | chi firma: `LocalSigner` oggi, permessi delegati per il SaaS |

### 2.2 Le sei regole che evitano di rifare l'app
1. **Modello canonico interno.** Identificativi CAIP (`eip155:8453`, `eip155:1/erc20:0x…`), importi `bigint` + decimali. Nessun formato di un provider esce dal suo adapter.
2. **Router con fallback e budget.** Per ogni capacità e chain una lista ordinata di provider presa da config. Il router gestisce rate limit, quota giornaliera/mensile, cache, salute del provider (circuit breaker) e passa al successivo se uno fallisce.
3. **Dati grezzi conservati.** Ogni risposta grezza utile (tx, log, payload) viene salvata con `provider` e versione. Se cambiamo normalizzatore o provider, **ri-normalizziamo senza riscaricare**.
4. **Provenienza su ogni dato.** Ogni saldo/posizione/prezzo porta `source`, `fetched_at`, `confidence`. Così si possono confrontare due provider e la UI può dire "dato di Zerion, 3 minuti fa".
5. **Contract test per capacità.** Una sola suite di test per `BalanceProvider`, che ogni adapter deve passare (con fixture registrate). Sostituire un provider = scrivere l'adapter e far passare la stessa suite.
6. **La chain è la verità, gli aggregatori sono acceleratori.** Per i dati critici (health factor, saldi dei wallet operativi, verifica pre-firma) si legge direttamente via RPC. Gli aggregatori servono per ampiezza e velocità (scoprire tutto ciò che un wallet possiede su 40 chain).

Moduli dell'app (portfolio, airdrop, alert, radar, strategie) comunicano tramite **eventi di dominio** (`BalanceChanged`, `PositionHealthChanged`, `RewardClaimable`…), non chiamandosi a vicenda: aggiungere o togliere un modulo non rompe gli altri.

### 2.3 Esecuzione basata su intenti
L'app non costruisce mai "una tx su Uniswap". Produce un **intento** ("scambia 100 USDC in ETH su Arbitrum, slippage max 0,5%"). Un `RouteProvider` (LI.FI, CoW, Jupiter…) lo trasforma in tx; il signer la verifica con la policy, la simula e la firma.
Quando esce un aggregatore o un protocollo migliore, si aggiunge un `RouteProvider`: signer, policy e UI non cambiano.

## 3. Mappa dei provider per capacità

Legenda: ✅ verificato nelle fonti ufficiali · ⚠️ fonti discordanti o non ufficiali, da verificare.

### 3.1 RPC (EVM)
| Provider | Piano gratuito | Note |
|---|---|---|
| RPC pubbliche (chainlist) | gratis, limiti variabili | ultima riserva, inaffidabili |
| **dRPC** | ✅ 50M CU / 30 giorni, 20 CU a chiamata (riletto il 2026-12-25 nella documentazione; prima 210M), su nodi pubblici; niente `trace`/`debug`/`filter` | bilancia su 120+ chain |
| **Alchemy** | ✅ 30M CU/mese, ~1.000 CU/s | archive incluso; include anche Token API e simulazione |

Uso: catena di fallback Alchemy → dRPC → pubbliche, gestita dal router.

### 3.2 Saldi EVM
| Provider | Piano gratuito | Note |
|---|---|---|
| **Alchemy Token API** | dentro i 30M CU | trova i token senza token list, una chain per chiamata |
| **Zerion API** | ⚠️ ~2K richieste/giorno (fonti discordanti) | portfolio multichain in una chiamata, include DeFi |
| Multicall `balanceOf` via RPC | gratis | serve conoscere i token (dallo storico): è la verifica "di verità" |
| GoldRush (ex Covalent) | ⚠️ ora sembra solo trial 14 giorni, poi da $10/mese | scartato come primario |
| Moralis | ⚠️ non chiaro se esista ancora un piano gratuito | scartato come primario |

### 3.3 Storico transazioni EVM
| Provider | Piano gratuito | Note |
|---|---|---|
| **Blockscout PRO API** | ⚠️ 100K crediti/giorno (~5.000 chiamate), 5 rps, una chiave per 100+ chain | sostituto naturale di Etherscan |
| **Etherscan API v2** | ✅ gratis su ~90% delle chain, **non** Base/BNB/OP/Avalanche | ABI e sorgenti verificati restano gratis ovunque |
| Alchemy Transfers API | dentro i 30M CU | trasferimenti per indirizzo, veloce |

### 3.4 Interpretazione delle transazioni (il problema più difficile)
Capire che una tx è "uno swap da A a B con fee X" è il cuore del ledger.
| Opzione | Note |
|---|---|
| **Zerion transactions** | tx già interpretate (trade, send, receive, approve, claim…) multichain |
| Noves Translate | classificazione multichain; ⚠️ prezzi non pubblici, probabilmente a pagamento |
| Decoder nostri | per i protocolli che usi davvero, a partire da ABI + eventi |
| rotki (riferimento) | open source, 140+ protocolli decodificati. **Licenza AGPLv3**: si studia, non si copia codice in un SaaS |

Strategia: Zerion come prima interpretazione, decoder nostri che hanno la precedenza dove esistono, dati grezzi sempre conservati per ri-normalizzare.

### 3.5 Posizioni DeFi
| Provider | Piano gratuito | Note |
|---|---|---|
| **Zerion positions** | ⚠️ incluso nel piano free (quota giornaliera) | ampio, ma non in tempo reale |
| ~~Zapper API~~ | **chiuso il 3 agosto 2026** | siti con nomi simili (es. `zapper.network`) non sono ufficiali: da evitare |
| DeBank Cloud | a pagamento (unità prepagate) | il più completo, da valutare per il SaaS |
| Adapter nostri via RPC | gratis | **obbligatori** per health factor e liquidazione (Aave, Morpho, Uniswap v3, Hyperliquid…) |

### 3.6 Prezzi
| Provider | Piano gratuito | Note |
|---|---|---|
| **DefiLlama Coins** (`coins.llama.fi`) | ✅ gratis, senza chiave | prezzo per indirizzo di contratto su ogni chain, anche storico: primario |
| **CoinGecko Demo** | ✅ 10K chiamate/mese, ~100/min | metadati, loghi, categorie |
| GeckoTerminal / DexScreener | gratis con limiti | token di coda lunga presenti solo sui DEX |
| Oracoli on-chain (Chainlink, Pyth) | gratis via RPC | per i calcoli critici (liquidazioni) |

### 3.7 Dati di mercato per il radar
| Provider | Note |
|---|---|
| **DefiLlama** (TVL, fee, revenue, yield) | gran parte gratis. ⚠️ l'endpoint `/yields/pools` risulta Pro nella documentazione nuova, ma `yields.llama.fi` esiste ancora: da verificare. Contiene `apyBase` (rendimento reale) e `apyReward` (incentivi) → metrica di sostenibilità gratis |
| DefiLlama Pro | ⚠️ prezzo discordante ($40–300/mese): sblocchi token, flussi. Per dopo |

### 3.8 Solana
| Provider | Piano gratuito | Note |
|---|---|---|
| **Helius** | ✅ 1M crediti/mese, DAS a 10 crediti, 2 rps per DAS | `getAssetsByOwner` per i saldi; `getTransfersByAddress` solo a pagamento |
| RPC pubblica Solana | gratis, molto limitata | riserva |
| Jupiter | gratis | prezzi e swap su Solana |

### 3.9 Steem / Hive
Il **tuo nodo Steem** (sola lettura, priorità bassa) più i nodi API pubblici di Steem e Hive. Nessun costo.

### 3.10 Sicurezza, spam, approvals
| Provider | Note |
|---|---|
| **GoPlus Security** | ✅ libreria di indirizzi malevoli gratuita; token security e approval security (⚠️ limiti del piano free da verificare) |
| Scanner approvals nostro | eventi `Approval`/`ApprovalForAll` + allowance attuale via RPC (lo stesso metodo di Revoke.cash) |
| Euristiche nostre | token list, liquidità, nomi/simboli sospetti |

### 3.11 Ricompense e claim
| Provider | Note |
|---|---|
| **Merkl API** (`/v4/users/{address}/rewards`) | ✅ gratis, multichain; restituisce importo maturato, già riscosso e le prove Merkle per riscuotere. Copre Morpho e molti protocolli che distribuiscono incentivi tramite Merkl |
| drops.bot | ⚠️ API a pagamento: claimable/claimed/missed per indirizzo |
| Schede manuali | indispensabili: **non esiste un'API universale "sono idoneo?"**, ogni progetto ha le sue regole |

### 3.12 Perp DEX e punti
| Venue | Note |
|---|---|
| **Hyperliquid** | API info pubblica e gratuita; **agent wallet**: può aprire e chiudere ordini ma **non prelevare** (permesso delegato già pronto) |
| Altri perp DEX | API proprie, ognuna diversa → un `VenueAdapter` ciascuno. CCXT ne copre già alcuni |
| Punti | quasi mai con API ufficiale: adapter "best effort" + inserimento manuale sempre disponibile |

### 3.13 Simulazione pre-firma
| Opzione | Note |
|---|---|
| `eth_simulateV1` | metodo standard, supportato da vari nodi/provider |
| `alchemy_simulateAssetChanges` | restituisce direttamente le variazioni di saldo |
| Tenderly | variazioni di asset e saldi; ⚠️ limiti del piano free da verificare |
| Fork locale (anvil) | gratis, più lento, massima indipendenza |

### 3.14 Esecuzione (route)
| Provider | Note |
|---|---|
| **LI.FI** | swap + bridge multichain; chiave API gratuita (alza i limiti). ⚠️ verificare le fee |
| CoW Swap | intenti con protezione MEV |
| 1inch / 0x / Velora | aggregatori swap |
| Jupiter | Solana |
| Across / Relay | bridge |

### 3.15 Permessi delegati (SaaS futuro)
| Opzione | Maturità |
|---|---|
| **Safe + Zodiac Roles Modifier v2** | la più matura oggi: auditata, usata in produzione da tesorerie DAO (kpk/karpatkey). Ruoli per contratto, metodo e parametri |
| EIP-7702 + session key | disponibile (es. thirdweb), meno standardizzata |
| ERC-7715 / ERC-7710 | ⚠️ ancora **Draft** a fine 2026, anche se MetaMask e Coinbase la usano già. Da aspettare |

Strategia: l'astrazione `ExecutionProvider` esiste da subito; per il SaaS si parte da Safe + Roles e si aggiunge 7715 quando diventa finale.

## 4. Considerazioni trasversali
- **Il gratuito basta per l'uso personale, non per il SaaS.** Con molti utenti servono piani a pagamento (es. Zerion Builder ~$149/mese). È un costo da mettere nel prezzo dell'abbonamento: il router a quote rende il passaggio un cambio di config.
- **Privacy.** Ogni aggregatore a cui passi i tuoi indirizzi impara che appartengono alla stessa persona (la tua chiave API). Per i wallet più sensibili si può forzare "solo RPC diretta" da config.
- **Licenze.** rotki è AGPLv3: niente copia di codice. CCXT è MIT. Le API commerciali hanno termini d'uso (es. vietato creare più chiavi per sommare i free tier).

## 5. Prossimo passo proposto: spike di validazione
Prima di scegliere, misuriamo. Uno script usa e getta (fuori dall'app) che, sui **tuoi indirizzi pubblici reali**, interroga i provider candidati per ogni capacità e confronta:
- copertura (quanti token/posizioni trova ciascuno rispetto alla verità via RPC);
- precisione dei valori;
- latenza;
- consumo di quota.

Il risultato diventa un ADR per capacità, con i "criteri di uscita" (quando e perché cambiare provider).

## 6. Primi risultati dello spike (2026-11-29)

Codice: [spikes/providers/](../../spikes/providers/). Campione: 2 wallet EVM, 1 Solana, 1 account Steem e Hive. Portafogli piccoli, con molto spam e poche posizioni DeFi: i numeri valgono per la *copertura*, non ancora per la DeFi complessa.

### Saldi: copertura del valore on-chain
| Provider | Wallet 1 | Wallet 2 | Solana | Note |
|---|---|---|---|---|
| Alchemy Portfolio | 100% | 100% | — | include tutto lo spam; non supporta Mantle, Sonic, Blast |
| Zerion | 100% | 100% | 100% | filtra lo spam (scarta solo token senza prezzo); saldi spam a volte vecchi |
| Helius DAS | — | — | 100% | saldi identici alla chain |
| Blockscout (free) | 4,5% | 80,5% | — | **BNB non supportata; Base, Polygon e zkSync solo a pagamento** |
| Etherscan (free) | 3,6% | 80,5% | — | **non gratis su Base, BNB, OP, Avalanche, Gnosis**; Scroll, zkSync e Blast non più supportati |

Steem e Hive: i nodi pubblici rispondono e concordano (api.justyy.com ~240 ms, il più veloce).

### Scoperte che cambiano i piani
1. **Il piano gratuito di Zerion è un tier "demo" da circa 300 chiamate al giorno** (letto dagli header), non 2.000. Va bene per il portfolio personale aggiornato poche volte al giorno, non per il polling. Inoltre su Solana non dà le posizioni DeFi.
2. **Blockscout ed Etherscan gratuiti non bastano come storico multichain**: insieme coprono bene Ethereum e Arbitrum, ma lasciano scoperte BNB, Base e Polygon, dove c'è valore reale. Per lo storico serve un'altra strada: Alchemy Transfers API, Zerion transactions o un piano a pagamento.
3. **Alchemy va configurato**: le reti si abilitano una per una nella dashboard (Avalanche, Linea, Scroll, Mantle, Sonic e Berachain risultavano disabilitate). Gnosis e Blast non esistono come sottodominio Alchemy.
4. **dRPC gratuito fa da riserva**, ma senza Blast (a pagamento) e con timeout su Mantle.
5. **DNS instabile**: alla prima esecuzione molte chiamate sono fallite con `EAI_AGAIN`/`ENOTFOUND` su host che poi rispondevano. Il router dell'app dovrà ritentare automaticamente i guasti di rete temporanei (già fatto nello spike).

### Test DeFi e perp (piccoli depositi di USDC su Aave Arbitrum e su Hyperliquid, dal wallet hot)
| Cosa | Lettura diretta (verità) | Zerion | Alchemy |
|---|---|---|---|
| Aave v3 Arbitrum | il deposito esatto all'unità minima, **non usato come collaterale** | il valore giusto come "deposit" ✅ | solo il token `aArbUSDCn`, senza capire che è Aave |
| Hyperliquid | il deposito nel conto spot (al netto della fee), nessuna posizione | **non lo vede** | **non lo vede** |

Lezioni:
1. **`getUserAccountData` di Aave non basta**: conta solo i depositi abilitati come collaterale, quindi un deposito semplice risulta a zero. L'adapter deve leggere ogni riserva (aToken e debito) più la configurazione dell'utente. Lo spike lo fa ora con 3–4 chiamate per chain.
2. **Gli aggregatori non coprono i perp DEX con chain propria**: Hyperliquid richiede un `VenueAdapter` dedicato. La buona notizia è che la sua API pubblica è gratuita e completa: saldi spot e perp, posizioni, dex HIP-3, volume e fee.
3. **Zerion riconosce il protocollo, Alchemy vede solo il token**: per le posizioni serve Zerion (ampiezza) più adapter on-chain (precisione, health factor, flag collaterale).

### Test con un prestito (WETH come collaterale, WBTC in prestito)
Health factor letto dal contratto e ricalcolato a mano (collaterale × soglia di liquidazione 84% ÷ debito) **coincidono alla seconda cifra decimale** ✅. Zerion vede le stesse tre righe (deposit USDC, deposit WETH, loan WBTC) e il netto coincide (scarto di $0,01).

## 7. Storico transazioni (spike del 2026-11-29)

Codice: `npm run history` in [spikes/providers/](../../spikes/providers/). Confronto tra Zerion transactions (4 pagine, 400 tx al massimo), Alchemy Transfers e Etherscan, solo sul periodo coperto da tutti. Le tx viste da un solo provider sono verificate on-chain.

| | Zerion | Alchemy Transfers | Etherscan (free) |
|---|---|---|---|
| Copertura wallet 1 (~600 tx) | 65% | 97% | 55% |
| Copertura wallet hot (~280 tx) | 86% | 51% | 30% |
| Tx inventate (verifica on-chain) | 0 | 0 | 0 |
| Importi uguali tra Zerion e Alchemy | 93% / 99% | | |

**Cosa manca a ciascuno:**
- **Zerion** non perde mai una transazione partita dal wallet. Manca però:
  - quasi solo *entrate* di token e NFT spam (che è un bene);
  - tutta **Berachain**;
  - **3 entrate reali sul wallet hot**: due piccole entrate di USDC nativi e una di sUSDai. Probabilmente sono consegne fatte da contratti di terzi (bridge, distribuzioni).
  - Il free tier limita la profondità: ogni 100 tx costano una chiamata.
- **Alchemy Transfers** ha la copertura più alta dove è abilitato, ma:
  - **niente data** su zkSync, Linea, Berachain, Unichain e HyperEVM;
  - **niente trasferimenti "internal" sulle L2**: nei casi di rimborsi o swap verso ETH il netto risulta sbagliato;
  - su zkSync **conta la fee come trasferimento di ETH**;
  - non copre Blast, né Mantle col piano attuale.
- **Etherscan free**: solo le chain gratuite (non Base, BNB, OP, Avalanche, Gnosis).

**Interpretazione (Zerion)** sulle tue operazioni di oggi:
- giuste: `approve`, `deposit` (supply Aave), `trade` via CoW Swap (cambio collaterale aUSDC → aWETH);
- imprecise: il **borrow risulta `receive`** (si capisce solo dal token di debito ricevuto), il **deposito su Hyperliquid risulta `send`** (app "Hyperliquid") e il cambio collaterale risulta `execute`.

Spam: Zerion marca come spam il 31% delle tx del wallet hot.

### Conclusione per il ledger
Nessun provider è completo da solo. Il ledger dovrà:
1. **scoprire** gli hash da più fonti (Zerion più Alchemy, Etherscan dove è gratis) e unirli per `chain:hash`;
2. **ricostruire gli importi da noi** leggendo la receipt della tx via RPC: eventi `Transfer`, più valore e trasferimenti interni dove servono. È la sola fonte esatta;
3. usare l'**interpretazione di Zerion come suggerimento**, corretta da regole per protocollo (debito Aave = borrow, bridge verso Hyperliquid = deposito su venue, fee zkSync = fee);
4. salvare i dati grezzi per poter **rielaborare** quando le regole migliorano.

## 8. Ricostruzione dalle receipt (spike del 2026-11-29)

Codice: `npm run receipts` in [spikes/providers/src/receipts/](../../spikes/providers/src/receipts/). Prende 20 tx dallo storico (le recenti, quelle dove Zerion e Alchemy non concordano, quelle mancate da Zerion) e ricostruisce i movimenti da: tx, receipt (eventi `Transfer` e wrap/unwrap) e trasferimenti interni.

**Risultato: la ricostruzione coincide con Zerion in tutti i 13 casi confrontabili** e corregge tutti i 6 casi in cui Alchemy sbagliava:
- swap su Arbitrum con rimborso in ETH: il rimborso arriva dai trasferimenti interni (Etherscan) e il netto torna esatto;
- zkSync: le fee pagate al bootloader sono riconosciute come fee, non come movimento.

**La nostra classificazione è migliore di quella di Zerion** sulle operazioni di oggi:

| Tx | Zerion | Ricostruzione |
|---|---|---|
| Borrow WBTC | `receive` | `aave-v3:borrow` |
| Attivazione collaterale | `execute` | `aave-v3:collateral-on` |
| Swap collaterale via CoW | `trade` | `aave-v3:withdraw + supply + cow:trade` |
| Deposito Hyperliquid | `send` | `hyperliquid:deposit (CCTP)` |
| Approve per Aave | `approve` | `erc20:approve-illimitato` (utile allo scanner approvals) |

**Hyperliquid, la differenza tra depositato e accreditato spiegata**: il deposito ora passa da Circle CCTP (`CctpExtension`, non più `Bridge2`). Gli USDC vengono bruciati su Arbitrum e coniati su Hyperliquid (dominio 19), con `maxFee` di 0,20 USDC per il trasferimento veloce. Senza leggere la receipt questa fee sarebbe invisibile.

**Trasferimenti interni (ETH mossi dai contratti):**

| Fonte | Esito |
|---|---|
| Alchemy `debug_traceTransaction` | non disponibile nel piano free |
| Etherscan `txlistinternal` per hash | ok su Arbitrum, Ethereum, Polygon |
| Blockscout `internal-transactions` | ok su Optimism (aggiunto in un file + una riga) |
| **Base, BNB** | **nessuna fonte gratuita**: servirà un piano a pagamento o un RPC con trace |

### Architettura validata: porte + registro
Lo spike usa la struttura che proponiamo per l'app ([ports.ts](../../spikes/providers/src/receipts/ports.ts), [registry.ts](../../spikes/providers/src/receipts/registry.ts)):
- `TxDataSource` (tx + receipt), `InternalTransferSource`, `ProtocolDecoder` sono interfacce;
- `registry.ts` è **l'unico punto** che decide quali servizi usare e in che ordine: chiede al primo, se fallisce passa al successivo e registra quale ha risposto;
- aggiungere un servizio più completo = scrivere l'adapter e metterlo in lista. Verificato con Blockscout: nessun'altra modifica.

### Proposta provvisoria (da confermare con wallet più ricchi di DeFi)
- **Saldi EVM:** Alchemy Portfolio come primario, Zerion come secondo parere e filtro spam, verità via RPC per i wallet operativi.
- **Saldi Solana:** Helius DAS, con l'RPC pubblica come verità.
- **Steem/Hive:** nodi pubblici con fallback, poi il tuo nodo.
- **Prezzi:** DefiLlama (ha prezzato tutti i token di valore).
- **Posizioni DeFi:** Zerion per scoprirle, adapter on-chain per i protocolli usati davvero (primo: Aave v3).
- **Perp DEX:** un adapter per venue (primo: Hyperliquid, API pubblica).
- **Storico:** scoperta da Zerion + Alchemy Transfers, importi ricostruiti dalle receipt via RPC (vedi sezione 7).

## Fonti
- Dune Sim in chiusura: https://zerion.io/blog/migrating-from-dune-sim-to-zerion-api/ · https://www.alchemy.com/blog/migrating-from-sim-to-alchemy-data-apis
- Etherscan free tier: https://kb.etherscan.com/whats-changing-in-the-free-api-tier-coverage-and-why · https://docs.etherscan.io/etherscan-v2/supported-chains
- Blockscout PRO API: https://docs.blockscout.com/devs/pro-api-info · https://docs.blockscout.com/devs/plans-and-credits
- Alchemy free tier: https://www.alchemy.com/support/free-tier-details · https://www.alchemy.com/docs/reference/pricing-plans
- Zerion pricing: https://developers.zerion.io/pricing · https://chainwire.org/2026/01/22/zerion-opens-enterprise-wallet-data-api-to-all-developers/
- DeBank Cloud: https://docs.cloud.debank.com/en/readme/open-api
- Zapper (chiusura): https://www.theblock.co/post/407634/defi-dashboard-zapper-shut-down-after-7-years · https://cointelegraph.com/news/defi-dashboard-zapper-to-shut-down-after-seven-years
- Moralis: https://docs.moralis.com/get-started/pricing
- GoldRush: https://goldrush.dev/pricing/
- Helius: https://www.helius.dev/docs/billing/plans
- CoinGecko: https://www.coingecko.com/en/api/pricing · https://docs.coingecko.com/docs/errors-and-rate-limits
- DefiLlama: https://api-docs.defillama.com/ · https://github.com/defillama/yield-server
- GoPlus: https://docs.gopluslabs.io/reference/malicious-address-api
- Merkl: https://docs.merkl.xyz/integrate-merkl · https://developers.merkl.xyz/api-reference/get/v4/users/%7Baddress%7D/rewards
- drops.bot: https://solanacompass.com/projects/drops
- Hyperliquid agent: https://docs.chainstack.com/reference/hyperliquid-exchange-approve-agent · https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
- Tenderly: https://docs.tenderly.co/simulations/asset-balance-changes
- Alchemy simulation: https://www.alchemy.com/docs/reference/alchemy-simulateassetchanges
- LI.FI: https://docs.li.fi/api-reference/rate-limits
- dRPC: https://blog.drpc.org/upcoming-changes-to-drpcs-free-plan-effective-june-1-2025/ · https://docs.drpc.org/howitworks/ratelimiting
- rotki: https://github.com/rotki/rotki
- Zodiac Roles: https://github.com/gnosisguild/zodiac-modifier-roles
- ERC-7715: https://eco.com/support/en/articles/15254038-erc-7715-session-keys-2026-granular-permissions-explained
