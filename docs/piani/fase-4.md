# Fase 4 (anticipata) — Storico delle transazioni

- **Stato:** approvata il 2026-11-30 (tutto lo storico, riempito pian piano; ordine dei blocchi come sotto). L'utente ha chiesto lo storico prima degli airdrop (Fase 2).
- **Riferimenti:** [brief §8 e §9](../PROJECT_BRIEF.md) · [ricerca §7–8](../research/01-provider-dati-ed-esecuzione.md) (storico e ricostruzione dalle receipt) · [ADR 0002](../adr/0002-capacita-e-registro-fornitori.md) · [ADR 0003](../adr/0003-identificativi-e-importi.md) · [ADR 0004](../adr/0004-multi-tenancy-rls.md)

## Obiettivo
Per ogni wallet, l'elenco delle transazioni con i movimenti esatti (cosa è entrato, cosa è uscito, la fee) e, da lì,
il valore del portafoglio **anche prima che il wallet fosse aggiunto**.

Fuori da questa fase, per ora: PnL e costo medio, export CSV fiscale, scanner delle approvazioni. Si appoggiano sullo
stesso storico e arrivano dopo.

## Principi
- **Gli hash si scoprono da più fonti, gli importi si ricostruiscono dalla chain.** Lo spike del 2026-11-29 ha
  mostrato che nessun fornitore è completo da solo (Zerion 65–86%, Alchemy Transfers 51–97%), mentre la
  ricostruzione dalle receipt ha dato importi esatti in tutti i casi confrontabili.
- **Dati grezzi salvati:** si possono rielaborare quando le regole di interpretazione migliorano, senza rifare le chiamate.
- **Riempimento graduale in background:** prima le transazioni recenti, poi sempre più indietro, entro i limiti
  gratuiti dei fornitori. Lo storico completo di un wallet attivo EVM può richiedere ore o qualche giorno, ma le
  ultime settimane arrivano subito.
- **Spam:** le transazioni di soli token spam (airdrop truffa) sono nascoste come per i saldi.

## Blocchi

### 4a — Modello e reti EVM
**Prima parte fatta il 2026-11-30** ([ADR 0017](../adr/0017-storico-transazioni.md)): modello, Alchemy + receipt, pagina Activity e sezione in home. Le transazioni inviate senza trasferimenti si trovano col nonce. Manca il controllo automatico contro gli snapshot (con il blocco 4d).

- **Core:** capacità `HistoryProvider` (scoperta degli hash, a pagine), `TxDataSource` (tx e receipt) e modello
  `LedgerEvent` (movimenti in entrata e in uscita per asset, fee, tipo, protocollo, provenienza).
- **Database:** transazioni e movimenti per tenant (hypertable con vista protetta, ADR 0004), più lo stato del
  riempimento per wallet e chain.
- **Adapter:** scoperta con Alchemy Transfers, Zerion come secondo parere entro la quota giornaliera; receipt via RPC
  (Alchemy, dRPC). Trasferimenti interni di ETH da Etherscan/Blockscout gratuiti dove esistono; su Base e BNB
  non c'è una fonte gratuita e la transazione viene marcata "importo nativo da verificare".
- **Classificazione iniziale:** invio, ricezione, swap, approvazione, fee. Le regole per protocollo (Aave, CoW,
  bridge Hyperliquid) dopo.
- **Interfaccia:** sezione "Activity" in home (ultime transazioni dello scope selezionato) e una pagina
  "History" con filtri per wallet, rete e tipo.

### 4b — Solana e Steem/Hive
**Solana e Steem/Hive fatti il 2026-12-01** (ADR 0017). Solana: firme via RPC e saldi prima/dopo di ogni transazione, già esatti. Steem/Hive: solo i trasferimenti tra account (richiesta dell'utente); ricompense, power e mercato interno andranno nella vista earn/staking.

- **Solana:** firme per indirizzo e transazione via RPC (Helius). Le differenze tra saldi prima e dopo, incluse
  nella transazione, sono già il movimento esatto.
- **Steem/Hive:** `get_account_history` dai nodi, già esatto e gratuito.

### 4c — Bitcoin, Tron, TON
**Fatto il 2026-12-01** (ADR 0017): Bitcoin da Esplora (anche con xpub/zpub), Tron da TronGrid con ricostruzione dalla chain, TON dagli eventi di TonAPI.

Esplora, TronGrid e TonAPI hanno storici a pagine: poche chiamate, importi già esatti.

### 4d — Valore del portafoglio nel passato
**Fatto il 2026-12-01** (ADR 0017): ricostruzione all'indietro dal primo snapshot, riconciliazione automatica (reti "approssimate" sotto il grafico), prezzi giornalieri da DefiLlama, intervallo "All". Steem/Hive restano approssimate finché le ricompense non entrano nello storico (vista earn/staking).

- Saldi giornalieri ricostruiti all'indietro: saldo di oggi meno i movimenti.
- Prezzi storici giornalieri da DefiLlama (gratuito).
- Il grafico del valore parte dalla prima transazione, non più dal giorno in cui il wallet è stato aggiunto.

## Scelte da confermare con l'utente
1. **Profondità:** tutto lo storico, riempito pian piano (proposta), oppure un limite (per esempio 2 anni).
2. **Ordine dei blocchi:** EVM, poi Solana e Steem/Hive, poi le altre reti, poi il valore nel passato (proposta).
   In alternativa il valore nel passato subito dopo EVM.

## Criteri di completamento
- Su almeno un wallet reale per famiglia, le transazioni dell'ultimo mese coincidono con un explorer.
- Il saldo ricostruito all'indietro, riportato a oggi, coincide con lo snapshot attuale (controllo automatico).
- I limiti gratuiti dei fornitori non vengono mai superati (quote e rate limit nel registro).
