# 0008 — Wallet per famiglia di reti, scoperta delle chain, worker e code

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 1, blocco 1a](../piani/fase-1.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0005](0005-fornitori-dati-v1.md)

## Contesto
Nella Fase 0 un wallet era un account CAIP-10, legato a una sola chain (`eip155:42161:0x…`). Ma lo stesso indirizzo EVM è lo stesso wallet su Ethereum, Arbitrum, Base e su ogni altra rete EVM. Gli spike hanno mostrato che un utente è attivo su molte chain, anche su alcune dove non ha mai inviato una transazione (token ricevuti in airdrop).

Servono poi processi in background che fotografino i saldi e aggiornino i prezzi senza superare i limiti dei piani gratuiti: Alchemy ha segnalato raffiche di richieste, Zerion concede circa 300 chiamate al giorno, CoinGecko Demo 10.000 al mese.

## Decisione

### Wallet e copertura delle reti
- **Un wallet è un indirizzo dentro una famiglia di reti:** `namespace` CAIP-2 (`eip155`, `solana`, `steem`, `hive`, `bip122`) più indirizzo, nome account o, per Bitcoin, chiave pubblica estesa. Gli indirizzi EVM sono in minuscolo. Unicità per tenant su `(namespace, address)`.
- **Le chain attive si scoprono in automatico** e si salvano in `wallet_chains`. Una chain è attiva se:
  - via RPC il wallet ha un nonce o un saldo nativo (`ChainActivityProvider`);
  - oppure un fornitore di saldi vi trova token (airdrop senza transazioni).

  La scoperta ripassa tutte le chain del catalogo ogni `DISCOVERY_INTERVAL_HOURS` (default 24). Le chain non si tolgono mai da sole.
- **Ogni snapshot ha una riga in `balance_snapshot_runs`**: chain coperte, chain fallite con il motivo, fornitore per chain. Un asset assente a un certo istante vale zero **solo sulle chain coperte**; sulle chain fallite resta valido il dato precedente. Così un fornitore giù non fa sembrare il patrimonio crollato.
- **Catalogo EVM** in `packages/evm`, con 16 reti. L'asset nativo usa il coin type SLIP-44, verificato sul registro ufficiale il 2026-11-30. **Mantle è escluso**: MNT non ha un coin type SLIP-44, quindi manca un identificativo standard per il suo asset nativo.

### Dati globali
- `assets` (metadati CAIP-19) e `prices` (hypertable globale, chunk di 30 giorni, compressa per asset) restano in **sola lettura** per `defigents_app`.
- Il worker li scrive solo tramite funzioni `SECURITY DEFINER` di proprietà di `defigents_refdata`: `app.upsert_assets`, `app.record_prices`. Le funzioni:
  - validano l'input;
  - non cancellano mai un valore noto con un NULL;
  - non cambiano i decimali una volta noti;
  - non accettano prezzi negativi.
- Per pianificare il lavoro, il worker elenca i wallet di tutti i tenant con `app.wallet_refs()`, di proprietà di `defigents_scheduler`. La funzione restituisce **solo gli id**, mai indirizzi o etichette. Ogni lettura e scrittura successiva passa da `withTenant`.
- Entrambi i ruoli sono `NOLOGIN`, senza `BYPASSRLS`, e `defigents_app` non ne è membro. Lo stesso schema vale per `defigents_auth` (ADR 0006); i test di guardia lo verificano per ogni funzione definer.

### Router dei fornitori (`packages/providers`)
- **Un gate per servizio esterno**, condiviso dai suoi adapter. Per esempio Alchemy Portfolio e Alchemy RPC usano lo stesso budget. Il gate applica, in quest'ordine:
  1. circuit breaker (5 errori consecutivi aprono il circuito per 60 secondi, poi una sola chiamata di prova);
  2. quote giornaliere e mensili;
  3. intervallo minimo tra le chiamate (niente raffiche);
  4. ritentativi con backoff e `Retry-After`, solo per errori temporanei e rate limit. Un'attesa più lunga di 10 secondi non si fa: si passa al fornitore successivo.
- **Errori classificati** (`ProviderError.kind`): `transient`, `rate-limited`, `quota-exhausted`, `circuit-open`, `auth`, `rejected`, `invalid-response`.
  - I rate limit restituiti con HTTP 200 si riconoscono con una funzione per fornitore; per JSON-RPC c'è già `isJsonRpcRateLimit`.
  - I messaggi non contengono mai URL (alcuni includono la chiave), header o corpi delle risposte.
- **Fallback per elemento:** il router chiede ogni chain (o asset) al primo adapter adatto, raggruppando le richieste per adapter. Ciò che fallisce passa al successivo. Ogni adapter si prova al massimo una volta per elemento.
- **Prezzi in cache:** 5 minuti in memoria. Gli asset che nessuno sa prezzare non si richiedono per 6 ore, così i token spam non consumano il budget di CoinGecko.
- **Contract test per capacità:** ogni adapter passa la stessa suite su fixture registrate dal vivo, una volta sola, con `pnpm --filter <pacchetto> record-fixtures`.
  - Si usa un indirizzo pubblico noto e le chiavi diventano `test-key`.
  - In CI nessuna chiamata reale è possibile: una richiesta non registrata fa fallire il test.

### Worker (`apps/worker`)
- **BullMQ su Valkey** (`maxmemory` + `noeviction`, già in `compose.dev.yaml`), coda `portfolio`, un solo processo con concorrenza 1. I fornitori hanno comunque limiti di velocità, e un solo processo mantiene esatti i rate limiter in memoria.
- **Job:**
  - `plan-snapshots` ogni `SNAPSHOT_INTERVAL_MINUTES`: accoda uno `snapshot-wallet` per wallet, con ritardi distribuiti sull'intervallo e id di job uguale all'id del wallet, così non ci sono doppioni;
  - `refresh-prices` ogni `PRICES_INTERVAL_MINUTES`: prezza gli asset non spam visti negli ultimi 30 giorni.
- **Le quote vivono in Valkey** (script Lua atomico), quindi un riavvio non azzera il budget giornaliero di Zerion.
- **Ordine dei fornitori**, da ADR 0005; un adapter senza chiave non viene registrato:
  - saldi: `alchemy-portfolio` → `zerion` → `alchemy-rpc` → `drpc`;
  - attività: `alchemy-rpc` → `drpc`;
  - prezzi: `defillama` → `coingecko`.
- **La lettura via RPC è anche l'ultima riserva per i saldi.** Non può scoprire i token, quindi legge il nativo e i token ERC-20 non spam già noti su quella chain: al massimo 300, via Multicall3.

## Alternative scartate
- **Wallet come CAIP-10 per chain:** un indirizzo EVM diventa 16 righe da tenere allineate, e l'utente dovrebbe sapere in anticipo dove è attivo.
- **Un ruolo database con login per il worker:** separazione più netta, ma un'altra password da gestire. Il ruolo applicativo può comunque impostare qualsiasi tenant, quindi il guadagno è piccolo. Le funzioni definer bastano a impedire scritture accidentali sui dati globali.
- **Rate limit distribuito su Valkey:** serve solo con più processi che chiamano gli stessi fornitori. Oggi il worker è uno solo; l'interfaccia `QuotaStore` permette di aggiungerlo.
- **Cron di sistema invece delle code:** niente ritentativi, niente distribuzione nel tempo, niente visibilità sui job falliti.

## Conseguenze
- La migrazione 0004 converte i wallet esistenti: famiglia dal primo segmento del CAIP-10, indirizzo dall'ultimo. La 0005 elimina `account_id`.
- `AssetInfo.decimals` è facoltativo: CoinGecko conosce i loghi ma non sempre i decimali. Il database tiene i primi decimali noti.
- Le fixture di Alchemy Portfolio e Zerion sono accorciate (prima pagina, pochi token) per restare leggibili. Riregistrarle costa poche chiamate dei piani gratuiti.
- `msgpackr-extract`, il modulo nativo opzionale di BullMQ, non viene compilato (pnpm blocca gli script di build). BullMQ usa l'implementazione JavaScript, più lenta ma irrilevante a questi volumi.

## Quando rivederla
- Quando servono più worker in parallelo: rate limit e circuit breaker passano su Valkey.
- Se un fornitore di saldi copre bene la scoperta delle chain (per esempio un endpoint "chain attive" affidabile): può sostituire la scansione completa giornaliera.
- Se SLIP-44 assegna un coin type a MNT: Mantle entra nel catalogo.
- Se il volume di `prices` cresce molto (SaaS): politiche di compressione e retention automatiche su TimescaleDB.

## Aggiornamento 2026-12-12 — reti dormienti
- **Contesto:** una rete restava attiva per sempre dopo una sola transazione, o per un token qualsiasi ricevuto. Sui
  wallet dell'utente Gnosis risultava attiva su 8 wallet e Berachain su 9 solo per token spam ("VISIT … TO CLAIM
  REWARDS"): ogni ora se ne leggevano saldi e storico a vuoto, con i fornitori al limite.
- **Decisione:** una rete è attiva solo se il wallet ci tiene qualcosa di reale: la coin nativa o un token che nessun
  fornitore né l'euristica ha giudicato spam. La scoperta legge i saldi di tutte le reti della famiglia (non più
  l'attività via RPC): le reti lette senza niente di reale diventano **dormienti** (`wallet_chains.dormant_since`),
  quelle che non si sono potute leggere restano com'erano. Una rete dormiente non si legge a ogni snapshot e il suo
  storico non avanza; resta nell'elenco e torna attiva, con lo storico, quando una scoperta ci trova di nuovo fondi.
- **Wallet vuoti:** la scoperta a ogni snapshot resta solo per i wallet che non hanno mai avuto fondi (appena
  aggiunti) e per quelli di Agents; un wallet svuotato aspetta l'intervallo come gli altri.
- **Conseguenze:** i fondi che arrivano su una rete dormiente di un wallet della home si vedono alla scoperta
  successiva (al più `DISCOVERY_INTERVAL_HOURS`, 24 ore), o subito con il pulsante di aggiornamento, che chiede
  sempre la scoperta su tutte le reti (flag `discover` del job di snapshot); lo storico di una rete svuotata resta
  quello già letto.
