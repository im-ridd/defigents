# 0001 — Monorepo e tooling

- **Stato:** Accettato
- **Data:** 2026-11-29

## Contesto
L'app ha più servizi (web, API, worker, signer) che condividono modello di dominio e interfacce, e deve crescere a plugin senza toccare il core. Le regole globali di sviluppo chiedono codice conforme a SonarQube (complessità cognitiva ≤ 15), test, lint e analisi statica su tutta l'area toccata.

## Decisione
- **Node 24 LTS** (Active LTS; la 22 è in manutenzione fino ad aprile 2027).
- **pnpm 10** tramite Corepack (`packageManager` nel `package.json`), **Turborepo 2** per orchestrare build, lint, typecheck e test con cache.
- **TypeScript 6.0**, `strict` più `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`. Solo ESM.
  TypeScript 7 (compilatore nativo) è uscito, ma `typescript-eslint` supporta fino a `<6.1`: senza lint type-aware perderemmo controlli importanti.
- **ESLint 10** flat config con `typescript-eslint` (`strictTypeChecked`) ed `eslint-plugin-sonarjs` (complessità cognitiva 15 come errore). **Prettier** per la formattazione.
- **Vitest** per i test, con `projects` per pacchetto.
- Configurazioni condivise in `packages/config` (tsconfig, ESLint, Prettier).
- I pacchetti interni espongono il sorgente TypeScript (niente build intermedia); le app producono il bundle di produzione.
- CI su GitHub Actions: install con lockfile bloccato, lint, typecheck, test, `pnpm audit`, scansione segreti (gitleaks).
- Infrastruttura locale con Docker Compose: **PostgreSQL 17 + TimescaleDB 2.32** e **Valkey 9** (fork di Redis con licenza BSD, compatibile con BullMQ, senza vincoli per un futuro SaaS). Porte solo su `127.0.0.1`, limiti di CPU e memoria come sulla VPS.

## Alternative scartate
- **npm/yarn workspaces**: pnpm è più rigoroso sulle dipendenze fantasma e più veloce.
- **Nx**: più potente ma più pesante; Turborepo basta.
- **Biome** al posto di ESLint + Prettier: non ha le regole SonarJS richieste.
- **TypeScript 7**: vedi sopra.

## Conseguenze
- Serve Corepack (incluso in Node 24): i comandi si lanciano con `corepack pnpm …` o dopo `corepack enable`.
- Gli spike in `spikes/` restano fuori dal workspace (usa e getta, npm proprio).

## Quando rivederla
- `typescript-eslint` supporta TypeScript 7 → migrare (build e typecheck molto più veloci).
- Node 26 diventa LTS (ottobre 2026 + 6 mesi di stabilizzazione).
