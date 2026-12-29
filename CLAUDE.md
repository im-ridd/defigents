# CLAUDE.md — convenzioni del progetto DeFiGents

Valgono insieme alle regole globali dell'utente (architettura, qualità SonarQube, verifica). Riferimenti:
[brief](docs/PROJECT_BRIEF.md) · [ADR](docs/adr/README.md) · [ricerca fornitori](docs/research/01-provider-dati-ed-esecuzione.md) · **stato, fase in corso e prossimi passi: [docs/STATO.md](docs/STATO.md)**.

## Lingua
- Codice, nomi, commenti e messaggi di commit: **inglese**.
- Documentazione (`docs/`, README) e comunicazione con l'utente: **italiano**.
- **Interfaccia web e messaggi d'errore dell'API: inglese, al 100%** (richiesta dell'utente del 2026-11-30). Formati di numeri e date `en-US`.
- Messaggi interni (log, errori dei fornitori): inglese per il codice nuovo; quelli in italiano rimasti si traducono quando si tocca il file.

## Comandi
- `pnpm install` — dipendenze (pnpm 10 via `packageManager`; Node 24, vedi `.node-version`).
- `pnpm check` — lint + typecheck + test + formattazione su tutto il monorepo.
- **Prima di dichiarare finito un lavoro** (scelta dell'utente del 2026-12-29): lint, typecheck, test e formattazione delle parti toccate e dei pacchetti
  che le usano. Il giro completo lo fa la CI a ogni push, e il deploy parte solo se passa. `pnpm check` completo in locale resta obbligatorio per
  ciò che muove soldi: signer, ordini, invii, prelievi e scambi con la nostra firma. I controlli lenti sui servizi esterni vanno in sottofondo.
- `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm format`.
- `pnpm infra:up` / `pnpm infra:down` — Postgres + TimescaleDB e Valkey in Docker (serve Docker Desktop avviato).
- `pnpm dev` — API (porta 3001) e web (porta 3000) in sviluppo; `pnpm build` — build di produzione del web.
- `pnpm setup-link` — link monouso di primo accesso (usa la connessione owner).

## Struttura
- `apps/` — servizi (web, api, worker, signer, engine: il motore di ordini e bot di Agents). `packages/` — librerie condivise. `packages/core`, `packages/strategies` (indicatori e strategie di Agents, ADR 0044) e `packages/eye-test` (prova dell'occhio, ADR 0061) non dipendono da I/O, rete o UI: ESLint vieta gli import `node:` fuori dai test.
- `tools/` — strumenti fuori dal workspace e dalla CI (es. `tools/talib-reference`, valori di riferimento degli indicatori calcolati con TA-Lib in Docker; `tools/eye-test`, prepara le prove dell'Eye test).
- `spikes/` — prototipi usa e getta, **fuori dal workspace** e fuori dalle regole di qualità. Non importare mai codice da lì: si riscrive pulito.
- Un pacchetto per famiglia di chain e per gruppo di adapter, così ogni servizio importa solo ciò che usa (il signer deve restare minimo): `providers` (registro, router, contract test), `evm` (catalogo + RPC), `solana`, `graphene` (Steem/Hive), `bitcoin` (anche Dogecoin), `tron`, `ton`, `cosmos` (Cosmos Hub, THORChain), `kaspa`, `secrets` (sealed box delle chiavi exchange), `exchanges` (adapter in sola lettura degli exchange), `adapters-portfolio`, `adapters-prices`, `adapters-market` (contesto di mercato pubblico), `adapters-alerts` (canali degli avvisi: bot Telegram), `adapters-swaps` (route degli swap: Jupiter, KyberSwap, Velora), `adapters-deposit-swaps` (preventivi degli swap con indirizzo di deposito, ADR 0056; prezzi dei ponti Across e Mayan, ADR 0063; elenchi delle coin della pagina Swap, ADR 0065), `hyperliquid` (conti, mercati, candele e ordini dei perp), `pacifica` (conti, depositi, mercati, candele e ordini dei wallet gestiti su Pacifica), `imperial` (lo stesso su Imperial, ADR 0057), `arch` (conto, ponte, versamenti, prelievi, mercati, candele e ordini su Arch, ADR 0060). Le scelte concrete dei fornitori stanno solo in `apps/worker/src/services.ts`.

## Regole di architettura
- **Capacità, non fornitori** (ADR 0002): il codice chiede una capacità a un registro; ogni fornitore è un adapter con contract test. Mai chiamare un'API esterna fuori dal suo adapter.
- **Identificativi CAIP e importi `bigint` + decimali** (ADR 0003). Mai `number` per importi, mai `float` per prezzi o valori.
- **La chain è la verità**: dati critici letti o ricostruiti via RPC.
- **Multi-tenancy con RLS** (ADR 0004): ogni accesso ai dati del tenant passa da `withTenant`.
  - Nuova tabella con `tenant_id` → `ENABLE` + `FORCE ROW LEVEL SECURITY` e policy nella migrazione (i test guardia falliscono altrimenti).
  - Nuova **hypertable del tenant** → niente RLS, nessun permesso a `defigents_app`, vista `tenant_<nome>` con `security_barrier` e `WITH CASCADED CHECK OPTION`; handle Drizzle in `packages/db/src/views.ts` (fuori da `schema/`).
  - Nuova **tabella o hypertable globale** (senza `tenant_id`, es. `assets`, `prices`) → `defigents_app` solo `SELECT`; si scrive tramite funzioni `SECURITY DEFINER` di un ruolo dedicato `NOLOGIN` (ADR 0008). Aggiungerla a `GLOBAL_TABLES` / `GLOBAL_HYPERTABLES` nei test guardia.
  - **Tabelle del signer** (`managed_keys`, `signer_platform`, ADR 0039) → nessun permesso a `defigents_app`; permessi diretti solo al ruolo con login `defigents_signer`, e quel ruolo non tocca altro. Registrarle in `SIGNER_TABLES` dei test guardia.
  - Ogni funzione `SECURITY DEFINER` → `search_path` fissato, `EXECUTE` tolto a `PUBLIC`, proprietario registrato in `DEFINER_OWNERS` dei test guardia.
  - Migrazioni: `pnpm db:generate` per le tabelle; SQL a mano (`drizzle-kit generate --custom`) per ruoli, policy, grant, trigger.
  - Errori del database: usare `databaseError()` per leggere SQLSTATE e messaggio originale (Drizzle li incapsula in `cause`).
  - Tabelle dell'**utente** (autenticazione): RLS su `app.current_user_id()` e accesso con `withUser`. Le ricerche prima del login passano solo da funzioni `SECURITY DEFINER` di proprietà di `defigents_auth` (ADR 0006, i test guardia lo verificano).
- **API** (ADR 0006): il contratto HTTP sta in `packages/api-contract` (Zod), condiviso da API e web. Errori sempre `{ error: { code, message } }`. Le azioni sensibili chiamano `requireRecentReauth`; quelle che riducono il rischio no.
- **Web**: Next.js 16 ha API diverse dalle versioni precedenti: leggere la guida in `node_modules/next/dist/docs/` prima di scrivere codice.
- **Colori e testo del web** (ADR 0067): solo i nomi di `apps/web/src/app/theme.css` (`text-mute`, `bg-panel`…), nei grafici `color()` di `lib/theme.ts`; verde solo per guadagni, long, entrate e stati accesi.
- Il **signer** (`apps/signer`) non importa pacchetti del workspace (né `core` né `db`): base d'errore `SignerError` e SQL suoi, così il deploy lo riavvia solo quando cambia il suo contenuto (dopo un riavvio va sbloccato, ADR 0041).
- Gli adapter non firmano mai: producono al massimo transazioni non firmate per il signer.
- Validazione con Zod a ogni confine (input API, risposte dei fornitori, config).
- Fornitori che mandano importi come numeri JSON (Solana, Helius) → `HttpClient` con `preciseIntegers: true` e schemi che rifiutano numeri non esatti (ADR 0009). Le fixture si salvano con `preciseJson` e si leggono con `parsePreciseJson`.
- Errori tipizzati (sottoclassi di `DomainError` con `code` stabile), niente `any`, niente `!` fuori dai test.
- Complessità cognitiva ≤ 15 (ESLint `sonarjs/cognitive-complexity` come errore).
- Import relativi con estensione `.ts`; solo ESM; niente `enum` né parameter properties (`erasableSyntaxOnly`).

## Segreti e dati personali
- **Mai leggere `.env`** né stampare chiavi: si verificano solo per nome e lunghezza. I log passano da una funzione di redazione.
- L'utente tende a compilare direttamente i file `*.example`: dopo ogni sua modifica controllare che i template siano vuoti e che `git status` non includa `.env` o `wallets.yaml`.
- Mai committare segreti, chiavi, seed o indirizzi personali. Gli indirizzi pubblici dei wallet sono comunque dati privati dell'utente.
- Dipendenze: versioni esatte, pubblicate da **almeno 7 giorni** (`minimumReleaseAge` in `pnpm-workspace.yaml`). Le eccezioni temporanee vanno in `overrides`, con l'impegno di toglierle.

## Modo di lavorare
- Una fase alla volta; prima di ogni fase un piano breve da far confermare.
- Ogni scelta architetturale importante → ADR in `docs/adr/` (template: contesto, decisione, alternative, conseguenze, quando rivederla).
- Se una richiesta o una scelta del brief sembra sbagliata o rischiosa, dirlo e proporre un'alternativa.
- Test per ogni adapter con fixture registrate, mai chiamate live in CI: ogni adapter passa la suite di `@defigents/providers/testing` per la sua capacità. Le fixture si registrano con `pnpm --filter <pacchetto> record-fixtures`, solo su indirizzi pubblici noti; dopo la registrazione verificare che nessuna chiave sia finita nei file.
- Strategie di Agents (ADR 0044): da `paper` in poi la definizione di una versione è congelata; ogni modifica è una versione
  nuova che riparte da `draft`. Avvii live, passaggi di stato, stop e pubblicazione li fa solo l'utente dall'app.
- Schede degli airdrop (analisi di un candidato del radar, scrittura e caricamento come bozza): seguire la skill
  `.claude/skills/airdrop-card`.
- A fine fase: prove verdi (vedi Comandi), README aggiornato, riepilogo di cosa è fatto, cosa resta e cosa non si è potuto verificare.
