# Smart Money — piano breve

- **Stato:** confermato dall'utente il 2026-12-05: al massimo 30 wallet seguiti per workspace, deploy a fine SM-1d,
  e una scoperta dei trader da seguire già nella prima versione. Decisioni in
  [ADR 0032](../adr/0032-wallet-seguiti-smart-money.md); ricerca e spike in [ricerca 03](../research/03-smart-money.md).
- **Scelte dell'utente:** Hyperliquid ed EVM, budget zero, Nansen gratuito (10 crediti al giorno).

## Le fasi della sezione
1. **SM-0 — Spike (fatto il 2026-12-05).** Dati, costi, copy simulato, test sui periodi passati, gruppi congelati
   per il test in avanti (da rilanciare verso il 19/12 e il 02/01).
2. **SM-1 — Scoprire, seguire, vedere le mosse** (questo piano).
3. **SM-2 — Punteggio rivisto** con i risultati del test in avanti e mesi di dati in più.
4. **SM-3 — Copy simulato in avanti.** Un portafoglio virtuale per wallet seguito, con ritardo, commissioni, leva
   massima e uscita oltre una perdita.
5. **Copy vero.** Dopo le Fasi 6 (signer) e 7 (strategie). Per terzi serve prima la verifica legale MiCA.

## SM-1 in blocchi
1. **SM-1a — Hyperliquid in sola lettura.**
   - In `core`: capacità `PerpAccountReader` (posizioni, trade da una data, curve del conto) e
     `TraderLeaderboardProvider` (classifica); modello dei perp e id `venue:hyperliquid`; trasformazione dei trade
     in mosse (`open`, `increase`, `reduce`, `close`, `flip`).
   - Pacchetto `packages/hyperliquid`: client dell'API `info` con budget di peso, adapter, fixture registrate (vault
     HLP, classifica ridotta), contract test in `@defigents/providers/testing`.
2. **SM-1b — Database, analisi e worker (fatto il 2026-12-05).**
   - Ruolo `defigents_tracker`, tabelle `followed_wallets` (tenant) e `tracked_*` e `trader_candidates`
     (globali, `tracked_events` hypertable), funzioni definer, test di guardia. `tracked_balances` e
     `tracked_sync` servono solo agli EVM: passano a SM-1c.
   - In `core`: metriche dei trader (quindicine in profitto, drawdown, stile, direzione), funzioni pure dallo spike.
   - Lavori: classifica ogni giorno, analisi dei candidati distribuita nella giornata, posizioni dei seguiti ogni
     minuto, trade ogni 2 minuti, curve ogni ora; stop per gli indirizzi non più seguiti; righe in `job_status`.
   - Registrazione in `apps/worker/src/services.ts`.
   - Prova dal vivo (2026-12-05): 47.328 trader in classifica, 9.320 candidati (conto ≥ 25.000 $ e volume nel
     mese), download in 8 s, ~5 s per analisi; memoria del processo a **515 MB** durante la lettura del file:
     da guardare sul VPS al deploy.
3. **SM-1c — Nansen ed EVM (fatto il 2026-12-05).**
   - Pacchetto `packages/adapters-smart-money` con Nansen, chiave facoltativa: lista smart money Hyperliquid ed EVM
     ogni giorno, entro i 10 crediti gratuiti.
   - Tabelle `tracked_balances` e `tracked_sync` con le loro funzioni definer.
   - `HistoryRequest.notBefore` e il suo rispetto in `AlchemyHistory`, con il contract test; per i seguiti EVM:
     scoperta delle reti, storico dal giorno in cui si segue, mosse swap/send/receive con filtri spam e soglia,
     saldi ogni ora.
   - Fatto così: liste di Nansen in una tabella a parte (`smart_money_lists`, per fonte) invece di una colonna
     "fonti" sui candidati; terza coda `smart-money-evm` (reti dei seguiti ogni ora, ciascun indirizzo una volta al
     giorno; mosse ogni 15 minuti; saldi ogni ora); per i seguiti EVM solo Alchemy (storico, attività, saldi), così
     il budget di Zerion resta all'utente. Senza la chiave Alchemy o Nansen i lavori relativi non partono.
   - **Prima del deploy:** aggiungere `NANSEN_API_KEY` al `.env` del VPS (facoltativa: senza, niente liste Nansen).
4. **SM-1d — API e interfaccia.**
   - Contratto in `api-contract`, rotte per scoperta, seguire, smettere, rinominare, lista, dettaglio e feed.
   - Sezione Smart Money: Discover con le lenti, feed, lista, pagina del trader, aggiunta. Controllo a 390 px e
     su desktop con gli screenshot.

Ogni blocco si chiude con `pnpm check` verde e un commit. **Deploy a fine SM-1d.**

## Fuori da SM-1
- Alert su un movimento (con la fase degli alert, anche Telegram).
- Solana e gli altri perp DEX.
- Etichette Arkham.
- Copy di qualsiasi tipo.
