# Ricerca 04 — Brief esterno sul motore degli agenti (ChatGPT)

- **Data:** 2026-12-15
- **Cosa è:** il prompt che l'utente ha ricevuto da ChatGPT per organizzare il lavoro degli agenti, conservato così
  com'era. Non è una decisione: l'analisi e le scelte stanno nell'[ADR 0042](../adr/0042-esecuzione-di-agents.md) e
  nel [piano Agents 3](../piani/fase-agents-3.md).

---

## DeFiGents — Agents Phase 2: Trading & Strategy Engine

Voglio iniziare una nuova fase di sviluppo di DeFiGents, concentrata sulla realizzazione del motore operativo degli agenti e delle strategie automatiche.

Repository: https://github.com/im-ridd/defigents

## 1. Prima di tutto: studia il progetto

Prima di proporre modifiche, leggi attentamente:

- `CLAUDE.md`
- `README.md`
- `docs/PROJECT_BRIEF.md`
- `docs/STATO.md`
- `docs/adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md`
- `docs/adr/0040-sezione-agents-e-motore-delle-strategie.md`
- `docs/adr/0041-sblocco-del-signer-della-piattaforma.md`
- `docs/piani/fase-agents-1a.md`
- `docs/piani/fase-agents-1b.md`
- `docs/piani/fase-agents-2.md`
- Le ricerche e gli spike relativi a market data, provider ed execution.

Non limitarti alla documentazione: esplora il codice effettivamente implementato, i package, gli adapter, il database, il signer, i worker e i test.

Gli Agents 1a, 1b e 2 risultano completati. Non ricostruire funzionalità già presenti.

Verifica lo stato reale del branch `main` e segnala eventuali differenze tra codice, ADR, roadmap e documentazione.

## 2. Visione del prodotto

DeFiGents permette a un utente di creare wallet gestiti dalla piattaforma, depositare e prelevare criptovalute e assegnare a ogni wallet un'attività automatizzata.

Ogni strategia deve poter gestire autonomamente il proprio capitale, entro budget e permessi autorizzati.

Le principali famiglie di attività saranno:

1. **Trading:** strategie direzionali, long/short, DCA, trend following, mean reversion, breakout, grid e gestione avanzata degli ordini.
2. **Funding Farming:** raccolta del funding, strategie spot-perp e perp-perp, delta neutral e ottimizzazione del rendimento.
3. **Points / Airdrop Farming:** automazione delle attività consentite sui protocolli, volume farming, monitoraggio dei punti e ottimizzazione del costo per punto.
4. **Arbitrage:** non prioritario. Per ora escludiamo l'arbitraggio competitivo che richiede infrastruttura a bassissima latenza.

Non voglio quattro sistemi indipendenti: voglio un'infrastruttura comune che permetta di sviluppare nuove strategie come plugin.

## 3. Architettura desiderata

Mantieni e sviluppa le decisioni già prese nell'ADR 0040.

Principi fondamentali:

- Il wallet è il confine di sicurezza.
- Il bot è un'istanza di una strategia.
- Una strategia ha una versione precisa, parametri, budget e stato.
- Un wallet viene assegnato a un solo bot alla volta nella configurazione standard.
- Le strategie che richiedono più wallet devono poterli coordinare esplicitamente.
- Il signer resta isolato.
- Il motore delle strategie non deve avere accesso alle chiavi private.
- Il Risk Engine deve essere indipendente dalle strategie.
- Ogni operazione deve essere tracciabile e riconciliabile.
- L'esecuzione deve essere deterministica e verificabile.

Valuta l'implementazione di `apps/engine` come servizio indipendente dal worker BullMQ, con market data streaming, stato persistente e gestione continua delle strategie.

## 4. Distinzione tra AI e motore quantitativo

Non voglio che un LLM decida ed esegua direttamente ogni operazione.

Il motore principale deve essere deterministico e basato su codice tradizionale.

L'AI potrà essere integrata successivamente per:

- Ricerca di nuove opportunità.
- Analisi del mercato.
- Generazione di ipotesi strategiche.
- Valutazione delle performance.
- Proposta di ottimizzazioni.
- Individuazione del deterioramento delle strategie.

Le modifiche proposte dall'AI devono essere validate prima di diventare operative.

## 5. Cosa voglio ottenere

Analizza come suddividere lo sviluppo nelle seguenti aree:

### A. Execution Foundation

- Order Manager.
- VenueAdapter.
- Market data.
- Order lifecycle.
- Gestione di ordini market, limit, post-only e reduce-only.
- Stop loss, take profit, trailing stop, OCO e ordini parziali.
- Position management.
- Signer e autorizzazioni specifiche per le operazioni di trading.
- Idempotenza e gestione dei timeout.
- Riconciliazione tra stato locale e stato reale delle piattaforme.
- Risk management.
- Accounting per strategia.

### B. Trading Engine

- Market data streaming.
- Registry degli indicatori.
- Strategy Engine.
- Condizioni di ingresso e uscita.
- Position sizing.
- Gestione del rischio.
- Backtesting.
- Paper trading.
- Esecuzione live.

Voglio che backtesting, paper e live riutilizzino il più possibile la stessa logica strategica.

### C. Funding Farming

- Raccolta e confronto dei funding rate.
- Calcolo del rendimento netto.
- Gestione di posizioni hedge.
- Monitoraggio del margine e del rischio.
- Supporto iniziale a Hyperliquid.
- Architettura estendibile ad altre venue.

### D. Points Farming

- Collegamento delle strategie ai programmi a punti già presenti.
- Tracking di volume, commissioni, funding e PnL.
- Calcolo del costo per punto.
- Automazione delle attività consentite.
- Ottimizzazione del capitale destinato al farming.

## 6. Requisiti particolarmente importanti

Voglio che vengano approfonditi:

1. Gestione delle disconnessioni WebSocket e dei dati obsoleti.
2. Recupero dello stato dopo riavvii del motore.
3. Gestione di ordini parzialmente eseguiti.
4. Protezione contro ordini duplicati.
5. Riconciliazione delle posizioni con le piattaforme.
6. Accounting separato per ogni strategia.
7. Commissioni, slippage, funding e costi reali nei backtest.
8. Gestione delle liquidazioni e delle distanze dai prezzi di liquidazione.
9. Kill switch globale, per wallet e per bot.
10. Sicurezza delle chiavi operative e dei permessi di firma.

Non ampliare genericamente i permessi del signer. Valuta interfacce di firma specifiche per ogni tipo di operazione, mantenendo le policy indipendenti.

## 7. Modalità di lavoro

Per questa fase non scrivere ancora codice.

Voglio che tu proceda in questo ordine:

**Step 1 — Repository Audit**

Analizza il codice esistente e identifica cosa possiamo riutilizzare, cosa manca e quali componenti devono essere modificati.

**Step 2 — Architecture Review**

Valuta criticamente l'ADR 0040 e il Project Brief. Non devi considerarli perfetti: se trovi scelte sbagliate, fragili o migliorabili, spiegami perché e proponi alternative.

**Step 3 — Architecture Proposal**

Proponi l'architettura tecnica completa, i flussi operativi, le interfacce, i servizi, le tabelle e le dipendenze.

**Step 4 — Roadmap**

Suddividi lo sviluppo in piccoli rilasci indipendenti, ciascuno con obiettivi verificabili e test di accettazione.

**Step 5 — Approval**

Fermati e attendi la mia approvazione prima di modificare qualsiasi file o scrivere codice.

## 8. Regole di sviluppo

- TypeScript strict.
- Niente `any`.
- Zod per la validazione dei confini.
- Importi finanziari in unità esatte.
- Test unitari, di integrazione e contract test.
- Nessuna chiamata live ai provider nella CI.
- Dipendenze nuove solo se realmente necessarie.
- Ogni decisione architetturale importante deve avere un ADR.
- Un rilascio alla volta.
- `pnpm check` deve rimanere verde.
- Aggiorna `STATO.md` e la documentazione a ogni rilascio.

Comunicazione e documentazione in italiano, codice e nomi tecnici in inglese.

**Il risultato che voglio è un'infrastruttura professionale, estendibile e affidabile per gestire strategie automatiche su DeFiGents, non un semplice insieme di bot che inviano ordini.**