# Fase 1 — Portfolio in sola lettura e primo deploy

- **Stato:** approvata il 2026-11-29. Blocco 1a fatto il 2026-11-30 ([ADR 0008](../adr/0008-wallet-per-famiglia-worker-e-code.md)). Blocco 1b: Solana e Steem/Hive ([ADR 0009](../adr/0009-solana-steem-hive.md)), Bitcoin e Tron ([ADR 0010](../adr/0010-bitcoin-tron.md)) e TON ([ADR 0011](../adr/0011-ton.md)) fatti il 2026-11-30: blocco 1b completo. Blocco 1c fatto il 2026-11-30 ([ADR 0012](../adr/0012-viste-portafoglio.md)), provato dall'utente il 2026-11-30: richieste interfaccia in inglese, vista del singolo wallet, spam più aggressivo e storico precedente all'aggiunta del wallet. Le prime tre sono fatte, poi la navigazione è stata ridisegnata (selettore dei wallet in alto a destra, gestione nel menu dell'account) con nomi e loghi degli asset. Per lo storico c'è una proposta da confermare, legata allo storico delle transazioni. Blocco 1d preparato il 2026-11-30 ([ADR 0013](../adr/0013-deploy-vps-e-backup.md), [procedura](../deploy.md)): immagini, compose e backup provati in locale, da eseguire sul VPS. Su richiesta dell'utente, build e deploy passano da GitHub Actions come per le altre app del VPS (SSH come root, immagini costruite su GitHub e pubblicate su GHCR), provato in locale con un registro locale.
- **Riferimenti:** [brief §8.1–8.2 e §9](../PROJECT_BRIEF.md) · [ADR 0002](../adr/0002-capacita-e-registro-fornitori.md) (capacità e registro) · [ADR 0003](../adr/0003-identificativi-e-importi.md) (CAIP e importi) · [ADR 0004](../adr/0004-multi-tenancy-rls.md) (RLS e hypertable) · [ADR 0005](../adr/0005-fornitori-dati-v1.md) (fornitori scelti) · [ADR 0007](../adr/0007-esecuzione-ibrida.md) (esecuzione)

## Obiettivo
Vedere in un'unica pagina, da PC e da telefono, il patrimonio totale e la sua storia, su tutti i wallet e le reti dell'utente. Alla fine della fase l'app gira in produzione su `https://defigents.example.com`.

Fuori da questa fase: posizioni DeFi dettagliate (Fase 3), storico delle transazioni e PnL (Fase 4), qualsiasi firma (Fase 2 in poi).

## Blocchi
Ogni blocco si chiude con `pnpm check` verde. Prima di iniziarlo, un riassunto di due righe all'utente.

### 1a — Base del portafoglio e reti EVM
- **Porte nel core** (`packages/core`, senza I/O): `BalanceProvider`, `PriceProvider` e la scoperta delle chain attive per un indirizzo. Modelli `Balance`, `Price` e `Wallet`, con provenienza (`source`, `fetchedAt`).
- **Registro e router** in un pacchetto proprio:
  - scelta dell'adapter per capacità e chain, da configurazione;
  - fallback al successivo;
  - rate limit distribuito nel tempo (Alchemy ha già segnalato raffiche), quote giornaliere e mensili, cache, circuit breaker, ritentativi;
  - riconosce gli errori "rate limit" restituiti con HTTP 200.
- **Contract test per capacità:** una suite che ogni adapter deve passare, con fixture registrate.
- **Adapter:**
  - EVM: Alchemy Portfolio come prima scelta, Zerion di riserva, multicall `balanceOf` via viem come verità;
  - prezzi: DefiLlama Coins, più CoinGecko Demo per i metadati.
- **Database** (migrazione + test di guardia):
  - un wallet diventa *indirizzo per famiglia di reti* (`namespace` + indirizzo, oppure chiave pubblica estesa per Bitcoin), non più un CAIP-10 legato a una chain;
  - le chain su cui è attivo si salvano a parte, rilevate in automatico;
  - tabella globale `assets` (CAIP-19, simbolo, decimali, nome, logo, flag spam);
  - prezzi in una hypertable globale, in sola lettura per l'app;
  - `balance_snapshots` esiste già (vista `tenant_balance_snapshots`).
- **Worker** (`apps/worker`):
  - code BullMQ su Valkey (`maxmemory` + `noeviction`);
  - job "snapshot saldi per wallet" e "aggiorna prezzi", con intervalli configurabili e distribuiti;
  - scrive sempre con `withTenant`.
- **ADR 0008:** modello dei wallet per famiglia, copertura delle reti, worker e code.

### 1b — Altre reti
Solana (Helius DAS, verità via RPC) e Steem/Hive (nodi pubblici, poi il nodo dell'utente). Poi, senza urgenza e in quest'ordine:
- **Bitcoin:** indirizzi singoli e xpub/zpub, con derivazione locale e gap limit; dati da mempool.space o Esplora. La xpub è un dato privato.
- **Tron:** TRX e TRC-20 via TronGrid, chiave gratuita `TRONGRID_API_KEY`.
- **TON.**

### 1c — Interfaccia
- Aggiunta dei wallet incollando l'indirizzo, con riconoscimento della famiglia; etichette e tag.
- Patrimonio totale e grafico nel tempo; suddivisione per rete, asset e wallet.
- Token spam nascosti, mostrabili a richiesta.
- Responsive e installabile come PWA. Le API passano da `packages/api-contract`.

### 1d — Primo deploy sul VPS
Il VPS è condiviso con altri servizi: i dettagli stanno nelle note di sessione, non nel repository.
- Immagini Docker, `compose.prod.yaml` con limiti di CPU e RAM e una rete dedicata.
- Porte solo su `127.0.0.1`, diverse da quelle già usate: 3000, 3001, 8000–8002, 8090, 1317, 8545–8546, 9090, 26656–26657, 2001.
- **Niente Caddy: c'è già nginx su 80/443.** Si aggiunge un blocco `server` per `defigents.example.com`, con il certificato di certbot come per gli altri sottodomini `*.example.com`.
- Il record DNS `defi` → IP del VPS va creato in questo blocco.
- **`TRUST_PROXY`:** nginx gira sull'host e raggiunge i container dal bridge Docker, quindi `loopback` non basta.
- **`WEB_ORIGIN=https://defigents.example.com`:** le passkey sono legate a questo dominio. Il primo accesso in produzione si rifà con `pnpm setup-link`.
- **Backup cifrati del database copiati fuori dal server**, obbligatori perché il disco del VPS è un RAID0 senza ridondanza. Ripristino provato.

## Richieste dell'utente rimandate (dopo 1d)
- **Backup:** rimandati dall'utente il 2026-11-30 (wallet in sola lettura, poco spazio sul PC). Il VPS ha un RAID0: se si rompe un disco si rifanno account e wallet da capo. Restano un criterio di completamento della fase.
- **Ordine deciso il 2026-11-30:** disposizione dei dati e name service, poi lo storico delle transazioni, poi la Fase 2 (airdrop).
- **Fatto il 2026-11-30, su richiesta dell'utente dopo il deploy: inviti dal sito** ([ADR 0014](../adr/0014-inviti.md)). Account separati, niente registrazione aperta.
- **Fatto il 2026-11-30: aggiungere un dispositivo con un QR** ([ADR 0015](../adr/0015-aggiungere-un-dispositivo.md)), per usare il sito dal telefono con impronta o PIN.
- **Storico:** storico delle transazioni come funzione, e da lì i saldi precedenti all'aggiunta del wallet. Stima di costi e limiti delle API data all'utente il 2026-11-30.
- **Disposizione dei dati — fatto il 2026-11-30:** home a due colonne (riepilogo con grafico e asset a sinistra, wallet e reti a destra; una colonna sul telefono), primi 10 asset e prime 6 reti con "mostra tutto", righe degli asset senza scorrimento orizzontale; pagine di gestione con la stessa intestazione e colonna centrale. Verificato con screenshot da desktop e da telefono.
- **Name service — fatto il 2026-11-30** ([ADR 0016](../adr/0016-nomi-e-account.md)): ENS, SNS e TON DNS risolti dal worker; gli account Steem/Hive proposti solo dove esistono. Provato in locale con il worker su nomi pubblici.

## Regole che valgono per tutta la fase
- **Fixture senza dati dell'utente:** i test usano indirizzi pubblici noti o indirizzi resi anonimi. Gli indirizzi dell'utente sono dati privati e non finiscono nel repository.
- **Codice degli spike:** `spikes/providers/` contiene adapter funzionanti (Alchemy, Zerion, Helius, Aave, Hyperliquid, ricostruzione dalle receipt). Si usa come riferimento e si riscrive pulito: mai importarlo.
- **Chiavi dei fornitori:** solo da `.env`, validate con Zod, mai nei log. I nomi sono già in `.env.example`.
- **Dipendenze:** versioni esatte, pubblicate da almeno 7 giorni.

## Criteri di completamento
- Patrimonio totale corretto sui wallet reali dell'utente, confrontato a mano con almeno un altro strumento.
- Lo spegnimento di un fornitore fa scattare la riserva senza errori visibili all'utente (test).
- I test di guardia sull'isolamento coprono le nuove tabelle.
- L'app è raggiungibile su `https://defigents.example.com` da PC e telefono, il backup è stato ripristinato con successo e gli altri servizi non sono stati disturbati.
