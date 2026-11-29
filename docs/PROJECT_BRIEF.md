# PROJECT BRIEF — DeFiGents (Crypto Command Center)

> Questo documento descrive il progetto che costruiremo insieme. Leggilo tutto prima di scrivere codice.
> È il riferimento per ogni decisione. Le scelte tecniche motivate stanno negli ADR in [`docs/adr/`](adr/);
> la ricerca sui fornitori di dati, con i test reali, è in [`docs/research/01-provider-dati-ed-esecuzione.md`](research/01-provider-dati-ed-esecuzione.md).
>
> **Revisione 2026-11-29.** Aggiornato dopo la revisione iniziale e gli spike sui provider: Node 24, tabelle globali
> e tabelle per tenant, `memberships`, identificativi CAIP, fornitori intercambiabili (capacità + registro),
> signer minimo con policy anche sulle firme off-chain, `VenueAdapter` per perp DEX e CEX, nuovo ordine della roadmap.

## 1. Visione

Un'app crypto "a 360°" self-hosted su VPS: tracciamento portfolio multi-chain (stile CoinStats), gestione airdrop e point farming, monitoraggio posizioni DeFi, motore di trading/automazione, e un radar che scopre opportunità DeFi nuove in modo ragionato (non seguendo l'hype).

Nasce come strumento personale ma deve essere **pronta a diventare un SaaS multi-utente in abbonamento**. Quindi: multi-tenant dal primo giorno, anche se all'inizio ci sarà un solo utente.

Focus principale: **DeFi on-chain**. Exchange centralizzati supportati ma secondari (oggi solo HTX/ex-Huobi).

## 2. Principi non negoziabili

1. **Rischio limitato dal capitale, non dalle funzionalità.** La sicurezza non deve mai bloccare una funzione utile o la sperimentazione. Il rischio si controlla con isolamento, limiti configurabili e pochi fondi sui wallet operativi, non togliendo feature. Meglio una funzione comoda in più e meno soldi esposti. Le protezioni hanno default prudenti ma sono regolabili dall'utente (con conferma esplicita), salvo il nucleo minimo: chiavi cifrate, isolamento del signer, audit log.
2. **Estendibilità a plugin.** Aggiungere una chain, un protocollo, un exchange, una strategia o una fonte dati deve significare scrivere un adapter che implementa un'interfaccia, senza toccare il core.
3. **Read e Write separati.** Il 95% dell'app è in sola lettura. L'esecuzione di transazioni vive in un servizio isolato (signer) con un policy engine.
4. **Non-custodial per gli utenti futuri.** Il SaaS non deve mai custodire chiavi private di altri utenti. Per l'automazione degli utenti terzi si usano permessi delegati e limitati (smart account / session key) o firma lato utente.
5. **Free-first sui dati.** Si parte con RPC pubbliche e API gratuite. Ogni provider è dietro un'interfaccia `DataSource`, così si può passare a uno a pagamento cambiando config.
6. **Autonomia a livelli.** Ogni wallet operativo e ogni strategia ha un livello: `manuale` (propone, l'utente approva), `semi-auto` (esegue entro regole e soglie, notifica), `autonomo` (libero entro il budget assegnato). Default `manuale`; l'utente può alzare il livello quando vuole. Il budget del wallet è il vero limite di rischio: un wallet "sandbox" con pochi fondi può avere policy molto permissive per sperimentare.
7. **Tutto è osservabile.** Ogni azione che muove fondi produce un record di audit immutabile.
8. **Fornitori intercambiabili.** Nessun servizio esterno è permanente: nel 2026 hanno chiuso Dune Sim e Zapper, ed Etherscan ha reso a pagamento diverse chain. Il codice chiede *capacità* (saldi, storico, posizioni, prezzi…) a un registro che sceglie il fornitore da config, con fallback, quote e cache. Aggiungere o sostituire un servizio significa scrivere un adapter e metterlo in lista. Vedi [ADR 0002](adr/0002-capacita-e-registro-fornitori.md).
9. **La chain è la verità.** Gli aggregatori servono per l'ampiezza; i dati critici (saldi dei wallet operativi, health factor, importi del ledger, verifica prima della firma) si leggono o si ricostruiscono direttamente via RPC.

## 3. Stack

- **Linguaggio:** TypeScript strict ovunque (Node 24 LTS). TypeScript 6.0 finché `typescript-eslint` non supporta la 7 ([ADR 0001](adr/0001-monorepo-e-tooling.md)).
- **Monorepo:** pnpm workspaces + Turborepo.
- **Web:** Next.js (App Router) + Tailwind + shadcn/ui, responsive e installabile come PWA.
- **API:** Fastify + Zod (validazione di ogni input) + OpenAPI generato.
- **Worker:** BullMQ su Redis (sync, indicizzazione, radar, strategie).
- **Database:** PostgreSQL + TimescaleDB (serie storiche prezzi/saldi), ORM Drizzle, migrazioni versionate.
- **Blockchain:** viem (EVM), @solana/web3.js / @solana/kit (Solana), @cosmjs (Cosmos), dsteem/dhive (Steem/Hive), SDK ufficiali per le altre famiglie.
- **Exchange:** CCXT.
- **Test:** Vitest, test di integrazione con fork locali (anvil/foundry per EVM).
- **Deploy:** Docker Compose su VPS, Caddy come reverse proxy con TLS.

## 4. Struttura del monorepo

```
apps/
  web/            # dashboard Next.js
  api/            # API Fastify (auth, portfolio, airdrop, radar, strategie)
  worker/         # job BullMQ: sync, indexing, radar, alert, strategie
  signer/         # servizio ISOLATO: chiavi, policy engine, firma, invio tx
packages/
  core/           # modello dati di dominio, interfacce, event bus, errori
  db/             # schema Drizzle, migrazioni, repository, RLS
  chains/         # registry delle chain + adapter per famiglia, UN PACCHETTO PER FAMIGLIA
    evm/ solana/ cosmos/ bitcoin/ graphene/ move/ ...   # così nessun servizio si porta dietro tutte le dipendenze
  providers/      # adapter dei fornitori di dati per capacità (Alchemy, Zerion, Helius, DefiLlama...) + registro
  protocols/      # ProtocolAdapter on-chain: aave, uniswap, morpho...
  venues/         # VenueAdapter: perp DEX (Hyperliquid...) e CEX (HTX via CCXT)
  points/         # tracker di programmi a punti / airdrop
  radar/          # pipeline di discovery + scoring opportunità
  strategies/     # strategie di trading come plugin
  risk/           # limiti, kill switch, simulazione tx
  notify/         # Telegram, email, web push
  config/         # tsconfig, eslint, prettier condivisi
docs/
  PROJECT_BRIEF.md
  adr/            # Architecture Decision Records
```

## 5. Modello di estensione (interfacce chiave)

Definisci queste interfacce in `packages/core`. Sono indicative: raffinale, ma mantieni lo spirito.

Regole trasversali ([ADR 0003](adr/0003-identificativi-e-importi.md)):
- identificativi standard **CAIP**: chain `eip155:42161`, asset `eip155:42161/erc20:0x…`, account `eip155:42161:0x…`;
- importi sempre **`bigint` in unità base + decimali**, mai `number`; prezzi come decimali esatti;
- ogni dato porta la **provenienza** (`source`, `fetchedAt`), e le risposte grezze dei fornitori si conservano per poterle rielaborare.

```ts
// Registry chain: aggiungere una chain EVM = una entry di config, zero codice.
interface ChainConfig {
  id: string;               // "ethereum", "arbitrum", "solana", "steem"...
  family: 'evm' | 'solana' | 'cosmos' | 'bitcoin' | 'graphene' | 'move' | 'ton' | 'tron' | 'starknet' | string;
  chainId?: number;
  nativeAsset: AssetRef;
  rpcUrls: string[];        // più RPC con fallback e rate limiting
  explorerApi?: { kind: 'etherscan-v2' | 'blockscout' | string; url: string };
  enabled: boolean;
}

interface ChainAdapter {
  family: string;
  getBalances(address: string, chain: ChainConfig): Promise<Balance[]>;
  getHistory(address: string, chain: ChainConfig, cursor?: string): Promise<Page<RawTx>>;
  normalize(tx: RawTx): Promise<LedgerEvent[]>;      // swap, bridge, stake, claim...
  detectActivity?(address: string): Promise<string[]>; // su quali chain l'indirizzo è attivo
  buildTx?(intent: TxIntent): Promise<UnsignedTx>;    // usato dal WORKER: il signer valida i byte, non costruisce
}

// Perp DEX e CEX: trading off-chain (order book), non transazioni on-chain.
interface VenueAdapter {
  id: string;                // "hyperliquid", "htx"...
  getAccount(account: string): Promise<VenueAccount>;      // saldi, margine, posizioni
  getFills?(account: string, since: Date): Promise<Fill[]>; // volume, fee, PnL, funding → costo per punto
  placeOrder?(order: OrderIntent): Promise<OrderResult>;    // firma via ExecutionProvider (agent wallet / API key)
}

interface ProtocolAdapter {
  id: string;               // "aave-v3", "uniswap-v3", "<perp-dex>"...
  chains: string[];
  getPositions(address: string): Promise<Position[]>; // lending, LP, perp, staking
  getHealth?(position: Position): Promise<HealthInfo>; // health factor, liq price
  actions?: ProtocolAction[]; // azioni eseguibili (via signer)
}

interface PointsProgramAdapter {
  id: string;
  getPoints(address: string): Promise<PointsSnapshot>;
  getActivity(address: string, since: Date): Promise<FarmingActivity>; // volume, fee, pnl
}

interface DataSource<T> { id: string; fetch(query: unknown): Promise<T>; rateLimit: RateLimit; }

interface Strategy {
  id: string;
  paramsSchema: ZodSchema;
  onEvent(event: MarketEvent, ctx: StrategyContext): Promise<OrderIntent[]>;
}
```

Regole:
- Ogni adapter è un package/cartella autonoma con i propri test e si registra in un registry centrale.
- I **fornitori di dati** implementano interfacce per capacità (`BalanceProvider`, `HistoryProvider`, `PositionProvider`, `PriceProvider`, `TxDataSource`, `InternalTransferSource`…). Ogni capacità ha una **suite di contract test** che ogni adapter deve passare. Il registro sceglie per chain e capacità, con fallback ([ADR 0002](adr/0002-capacita-e-registro-fornitori.md)).
- Gli adapter **non** firmano mai nulla: producono al massimo `UnsignedTx`/`TxIntent` che vanno al signer.
- Tutti gli eventi on-chain vengono normalizzati in un **ledger unificato** (`LedgerEvent`) che è la fonte di verità per PnL, storico ed export fiscale. Gli hash si scoprono da più fornitori; gli **importi si ricostruiscono dalle receipt** (eventi `Transfer`, wrap, trasferimenti interni); l'interpretazione dei fornitori è solo un suggerimento, corretto dai `ProtocolDecoder` (ricerca, sezioni 7–8).

## 6. Modello dati (prima versione)

Due tipi di tabelle ([ADR 0004](adr/0004-multi-tenancy-rls.md), in Fase 0):
- **globali** (dati di riferimento uguali per tutti, scritte solo dal worker, senza RLS): `chains`, `assets`, `prices`, metadati dei protocolli, risposte grezze dei fornitori su dati pubblici;
- **del tenant** (con `tenant_id` e Row Level Security di Postgres): tutto il resto.

Tabelle principali:

- `tenants`, `users`, `memberships` (utente ↔ tenant con ruolo owner/admin/viewer), `sessions`, `passkeys`, `api_tokens`
- `wallets` (indirizzo, famiglia, label, tag, read-only/execution)
- `exchange_accounts` (credenziali cifrate, permessi dichiarati)
- `chains` (registry, modificabile da config)
- `assets` (id canonico cross-chain, contratti per chain, metadati, flag spam)
- `balances_snapshots` (hypertable Timescale)
- `prices` (hypertable Timescale)
- `ledger_events` (evento normalizzato: tipo, asset in/out, fee, protocollo, tx hash)
- `positions` (DeFi: lending, LP, perp, staking, con stato di salute)
- `points_programs`, `points_snapshots`, `farming_activity`
- `airdrops` (progetto, criteri, task, scadenze, stato, claim)
- `opportunities` (output del radar, con score e motivazione)
- `strategies`, `strategy_runs`, `orders`
- `alerts_rules`, `notifications`
- `audit_log` (append-only garantito dai permessi DB, con catena di hash per rendere evidente ogni manomissione)

## 7. Sicurezza — requisiti concreti

**Autenticazione e accessi**
- Login con passkey (WebAuthn) e codici di recupero monouso; Sign-In With Ethereum opzionale (SaaS). Niente TOTP come credenziale autonoma: sarebbe l'anello debole ([ADR 0006](adr/0006-autenticazione-passkey.md)).
- Sessioni brevi, cookie httpOnly/secure/sameSite strict, protezione CSRF.
- Azioni sensibili (aggiungere chiavi, modificare limiti, attivare strategie live) richiedono ri-autenticazione.
- RBAC: owner, admin, viewer. Multi-tenancy con RLS di Postgres, testata con test dedicati.

**Segreti**
- API key degli exchange cifrate con envelope encryption (chiave master fuori dal DB, caricata all'avvio). Mai nei log.
- API key exchange con permesso di prelievo: verificalo via API quando possibile e **avvisa chiaramente**; consentile solo con conferma esplicita e whitelist di indirizzi di prelievo (utile per arbitraggio/ribilanciamento).
- Segreti di infrastruttura via file `.env` non versionati + sops/age, mai nel codice.

**Signer (servizio isolato)**
- Container separato, nessuna porta esposta all'esterno, comunica solo con il worker su rete interna con autenticazione mTLS o token firmati.
- Chiavi **sempre cifrate con una passphrase scelta dall'utente**: derivazione con Argon2id (parametri robusti, salt per chiave) + cifratura autenticata (AES-256-GCM o XChaCha20-Poly1305). La passphrase non viene mai salvata né loggata; le chiavi in chiaro esistono solo in memoria del signer, dopo lo sblocco.
- Stato "bloccato" di default dopo ogni riavvio; sblocco esplicito dall'utente (con ri-autenticazione), blocco automatico configurabile dopo inattività e blocco immediato col kill switch. Azzera i buffer delle chiavi quando si blocca.
- Chiavi mai esportabili via API.
- Usato solo per **hot wallet dedicati** con saldi limitati. I fondi principali restano su wallet hardware tracciati in sola lettura.
- Il signer **non costruisce** transazioni: riceve byte già costruiti dal worker, li decodifica, applica la policy, simula, firma e invia. Così resta un'immagine minima con poche dipendenze.
- In Node l'azzeramento delle chiavi in memoria è *best effort* (chiavi come `Uint8Array`, librerie `@noble`): accettabile per hot wallet con pochi fondi, da documentare in un ADR.
- La policy copre **ogni richiesta di firma**, non solo le transazioni: firme EIP-712 (`permit`, Permit2, ordini), azioni dei perp DEX e autorizzazioni **EIP-7702** (bloccate di default: delegano l'intero indirizzo).
- **Policy engine** prima di ogni firma, **configurabile per wallet** (preset: `strict`, `standard`, `sandbox`, `custom`): allowlist o denylist di contratti e metodi, importo massimo per tx, limite giornaliero per wallet e per strategia, approvals illimitate (bloccate di default, consentibili), chain consentite. Le regole sono modificabili da UI con ri-autenticazione; ogni modifica finisce nell'audit log.
- Un'azione bloccata dalla policy non è un vicolo cieco: l'utente riceve una notifica con il motivo e può approvarla una tantum.
- **Simulazione** di ogni tx prima dell'invio (`eth_simulateV1`, simulazione del fornitore o fork locale) e confronto dei cambi di saldo attesi.
- **Kill switch** globale e per strategia, raggiungibile dalla UI e da Telegram. Telegram può solo **ridurre** il rischio (letture, blocco, kill switch), mai sbloccare il signer o avviare strategie.
- Dopo un riavvio il signer è bloccato, quindi le strategie autonome si fermano: il sistema avvisa su Telegram. Il blocco per inattività si riferisce all'utente, non all'uso del signer.
- Backup cifrato del keystore (è già cifrato con la passphrase, quindi si può salvare in sicurezza).
- Ogni firma scrive in `audit_log`.

**Utenti SaaS futuri**
- Mai custodire chiavi di terzi. Automazione per gli utenti solo tramite smart account (ERC-4337 / EIP-7702) con session key limitate (contratto, metodo, importo, scadenza) oppure tramite firma manuale dal loro wallet.
- Prevedi fin da ora questa astrazione (`ExecutionProvider`: `BrowserWalletExecutor` per firmare dal proprio wallet, `LocalSigner` per le automazioni personali, `SessionKeyExecutor` per SaaS), vedi [ADR 0007](adr/0007-esecuzione-ibrida.md). Per il SaaS la base più matura oggi è Safe + Zodiac Roles Modifier; ERC-7715/7710 è ancora in bozza. Per i perp DEX esistono già permessi delegati (es. agent wallet Hyperliquid: trading sì, prelievo no).

**Infrastruttura VPS**
- Accesso SSH solo con chiave, firewall che espone solo 80/443, fail2ban, aggiornamenti automatici di sicurezza.
- Pannelli admin raggiungibili solo via VPN (es. Tailscale/WireGuard).
- Backup cifrati e testati del database.
- Rate limiting sull'API, header di sicurezza, dipendenze bloccate con lockfile e audit automatico.

**Deploy su VPS condivisa**
L'app gira sulla stessa VPS di altri servizi (alcuni critici). Regole:
- Docker rootless o utente di sistema dedicato; rete Docker dedicata, isolata da quella degli altri servizi.
- Postgres e Redis propri dell'app, non condivisi.
- Nessun container (di questo progetto) monta il docker socket; nessun volume condiviso con altri servizi.
- Limiti di CPU/RAM su tutti i container dell'app, così non possono rubare risorse agli altri servizi.
- Signer: immagine minimale con il minimo di dipendenze, nessuna porta esposta, rete in uscita limitata agli RPC, filesystem in sola lettura dove possibile.
- `pnpm install --frozen-lockfile`, audit delle dipendenze in CI, aggiornamenti delle dipendenze revisionati.
- Postgres e Redis dimensionati per non disturbare gli altri servizi: limiti di memoria espliciti (`shared_buffers` contenuto, Redis `maxmemory` + `noeviction` per BullMQ).
- Se sulla VPS c'è già un reverse proxy su 80/443, Caddy si mette dietro di esso invece di occupare le porte (da verificare al deploy).
- Struttura il Docker Compose in modo che il signer si possa spostare su un'altra VPS in futuro cambiando solo config (comunicazione via rete privata/VPN).

**Hygiene on-chain**
- Scanner degli approval aperti per ogni wallet, con evidenza di quelli illimitati o verso contratti rischiosi.
- Filtro spam/scam token nel portfolio.

## 8. Moduli funzionali

### 8.1 Portfolio
- Aggiunta wallet per indirizzo; rilevamento automatico delle chain su cui è attivo.
- Saldi multi-chain, prezzi, net worth nel tempo, allocazione per chain/asset/protocollo.
- Storico normalizzato, PnL realizzato/non realizzato, costo medio.
- Export CSV per la dichiarazione fiscale italiana (predisporre il formato, non serve la logica fiscale completa all'inizio).

### 8.2 Chain supportate
- Parti da: famiglia EVM (Ethereum, Arbitrum, Base, Optimism, BNB, Polygon + qualsiasi altra via config), Solana, Steem/Hive.
- Poi, in ordine di priorità (reti dove l'utente ha fondi): Bitcoin, Tron, TON; quindi Cosmos, Sui/Aptos, Starknet.
- Fonti gratuite: RPC (Alchemy, dRPC, pubbliche) con fallback, Zerion e Alchemy per saldi e storico, Helius per Solana, nodi pubblici per Steem/Hive. Etherscan e Blockscout gratuiti **non** coprono BNB, Base e Polygon (verificato). Scelte e criteri di uscita: [ADR 0005](adr/0005-fornitori-dati-v1.md).

### 8.3 Airdrop e point farming
- Scheda per ogni progetto: criteri noti, task, scadenze, wallet coinvolti, stato, link.
- Tracker dei **programmi a punti** (in particolare perp DEX): punti nel tempo, volume, fee pagate, PnL di trading, funding. Quasi nessun programma ha API ufficiali: adapter "best effort" e inserimento manuale sempre disponibile.
- Metrica chiave: **costo per punto** (fee + PnL negativo + funding + gas + costo del capitale ÷ punti guadagnati) e confronto tra programmi, con un **valore atteso per punto** a scenari (FDV ipotizzati), così si capisce dove conviene farmare.
- Claim disponibili: Merkl API (gratuita, multichain) più schede manuali; non esiste un'API universale di idoneità agli airdrop.
- La scelta dei perp DEX da integrare si fa in una sessione dedicata (ne nascono di continuo): ogni venue è un `VenueAdapter`.
- Alert su claim aperti, snapshot annunciati, scadenze.
- Strategia opzionale di **farming delta-neutral** (posizioni opposte su due venue per generare volume con esposizione netta vicina a zero), come plugin di `strategies` con limiti stretti.

### 8.4 DeFi
- Posizioni su lending, LP (inclusi range Uniswap v3-like), staking/restaking, perp.
- Health factor, prezzo di liquidazione, LP fuori range: tutti con alert.
- Confronto rendimenti tra protocolli per lo stesso asset.

### 8.5 Radar opportunità ("smart, non la folla")
Pipeline nel worker:
1. **Discovery:** nuovi protocolli e pool (DefiLlama, GeckoTerminal/DexScreener), nuove chain e deployment, programmi a punti annunciati, forum di governance, attività GitHub.
2. **Arricchimento:** TVL e suo trend, fee/revenue reali, emissioni, età e verifica dei contratti, proxy aggiornabili e chi controlla le admin key, audit, profondità di liquidità, calendario sblocchi token.
3. **Segnali anti-folla:**
   - crescita di TVL/utenti *organica* (non spiegata solo da incentivi);
   - **sostenibilità del rendimento** = real yield ÷ rendimento totale;
   - ingresso di wallet "smart money" (wallet etichettati con storico buono, scelti dall'utente) *prima* che salga il volume social;
   - rapporto attenzione social / metriche on-chain: alto on-chain e basso social = interessante, il contrario = probabile hype.
4. **Risk score** separato dall'opportunity score (rischio contratto, centralizzazione, liquidità, rischio di depeg, età).
5. **Triage con LLM:** un agente riassume ogni opportunità in poche righe (cos'è, perché ora, rischi, azione possibile) e scarta il rumore. Il modello è dietro un'interfaccia, configurabile.
6. **Output:** feed di opportunità con score, motivazione e fonti; l'utente può approvare, ignorare o mettere in watchlist. L'esecuzione resta manuale o passa da regole con limiti espliciti.

### 8.6 Trading e automazione
- Strategie come plugin: DCA, grid, ribilanciamento, arbitraggio CEX↔DEX e cross-chain, copy-trading di wallet seguiti.
- Ciclo obbligatorio: **backtest → paper trading → live con limiti**.
- Ogni strategia ha budget, perdita massima, numero massimo di ordini e kill switch.

### 8.7 Alert
- Motore di regole "se X allora Y" (prezzo, health factor, nuovo claim, opportunità sopra soglia, movimento su un wallet seguito).
- Canali: Telegram bot (con comandi di sola lettura + kill switch), web push, email.

## 9. Roadmap

Lavora una fase alla volta. A fine fase: test verdi, README aggiornato, breve riepilogo di cosa è stato fatto e cosa resta.

Ordine rivisto il 2026-11-29: il ledger è la parte più costosa e non serve ad airdrop e posizioni, quindi viene dopo.

- **Fase 0 — Fondamenta:** monorepo, tooling, Docker Compose (Postgres+Timescale, Redis), auth con passkey, multi-tenancy con RLS, audit log, CI con lint/test/typecheck, `CLAUDE.md` con le convenzioni del progetto. In tre blocchi: 0a tooling, 0b database e sicurezza dei dati, 0c auth e interfaccia base.
- **Fase 1 — Portfolio read-only:** registry chain e fornitori, adapter EVM + Solana + Steem/Hive, prezzi, snapshot saldi, dashboard net worth. **Primo deploy sulla VPS** a fine fase (con Caddy).
- **Fase 2 — Airdrop & punti:** schede progetto, claim (Merkl), tracker punti per i perp DEX usati, costo per punto, alert. **Prime azioni firmate dal wallet esterno** (MetaMask, Trust Wallet, Phantom; WalletConnect su mobile), a partire dai claim ([ADR 0007](adr/0007-esecuzione-ibrida.md)).
- **Fase 3 — DeFi positions:** Zerion per scoprire, adapter on-chain per i protocolli usati (primo: Aave v3, lettura per riserva), primo `VenueAdapter` (Hyperliquid), health factor e alert.
- **Fase 4 — Ledger:** storico da più fornitori, ricostruzione dalle receipt, PnL, export CSV, filtro spam, scanner approvals.
- **Fase 5 — Radar v1:** discovery + arricchimento + scoring + triage LLM + feed in UI.
- **Fase 6 — Signer & execution:** servizio signer isolato, policy engine, simulazione, kill switch, audit. Solo hot wallet dedicati, per le automazioni (le operazioni manuali si firmano dal wallet esterno dalla Fase 2).
- **Fase 7 — Strategie:** framework di backtest e paper trading, poi prime strategie live con limiti (incluso delta-neutral farming).
- **Fase 8 — Exchange:** adapter CCXT (HTX per primo), sola lettura, poi eventuale trading.
- **Fase 9 — SaaS:** piani in abbonamento, billing, onboarding, `SessionKeyExecutor` per gli utenti terzi. Prima: verifica legale (MiCA, segnali/copy-trading), VPS separata dagli altri servizi, piani a pagamento dei fornitori nel prezzo.

## 10. Come lavorare

- Prima di iniziare ogni fase proponimi un piano breve (file da creare, scelte tecniche) e aspetta conferma.
- Per ogni scelta architetturale importante scrivi un ADR in `docs/adr/`.
- Se una scelta di questo brief ti sembra sbagliata o rischiosa, dimmelo e proponi un'alternativa invece di seguirla in silenzio.
- Codice: TypeScript strict, niente `any`, errori tipizzati, validazione Zod ai confini, test per ogni adapter (con fixture registrate, non chiamate live in CI).
- Mai committare segreti, chiavi o seed. Mai loggare dati sensibili.
- Commenti e nomi nel codice in inglese; documentazione e comunicazione con me in italiano.

**Stato:** ricerca sui fornitori completata (spike in `spikes/providers/`); Fase 0 completata (0a tooling, 0b database e sicurezza dei dati, 0c accesso con passkey e interfaccia base). In corso: Fase 1 ([piano](piani/fase-1.md)).
