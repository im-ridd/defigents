# 0046 — Posizioni DeFi su Solana

- **Stato:** Accettato
- **Data:** 2026-12-23
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0018](0018-earn-e-posizioni.md) ·
  [ADR 0019](0019-rendimenti-dei-pool.md) · [ADR 0026](0026-staking-nativo-tron-solana-ton.md)

## Contesto
Zerion, che dà le posizioni DeFi su EVM, nel piano gratuito non dà quelle su Solana. In Earn c'era solo lo staking nativo.
L'utente oggi non usa protocolli su Solana e ha chiesto di coprire quelli che si trovano. I due più grandi per depositi sono
prestiti: Jupiter Lend (circa 900 milioni di dollari) e Kamino (circa 870).

## Decisione
- **Le API pubbliche dei protocolli**, un adapter ciascuna in `adapters-portfolio`, provate dal vivo il 2026-12-23:
  - **Kamino** (`/portfolio/{wallet}`, senza chiave): prestiti, Multiply e leva con la salute, vault Earn e di credito
    privato, vault di liquidità, staking, prelievi in coda. I tassi vengono dal mercato o dal vault della posizione
    (una lettura ogni 30 minuti, condivisa fra i wallet); se mancano, la posizione si vede senza.
  - **Jupiter Lend** (`/lend/v1`, chiave facoltativa): i depositi di Earn come una posizione, ogni prestito aperto come una
    sua, nei mercati `main` ed `ethena`. La salute è la soglia di liquidazione per la garanzia, diviso il debito.
- **I tassi della fonte vengono prima di quelli di DefiLlama** (`apr` sulle righe e sulla posizione): sono del mercato
  esatto, non del pool più grande del protocollo. Il rendimento netto di Kamino conta anche quello che i token rendono da
  soli (JLP, SOL in staking); Jupiter Lend non lo dà, e lì un prestito con quelle garanzie sembra peggiore del vero: la
  scheda lo dice.
- **Più lettori per la stessa rete.** Prima leggeva solo il primo. Ogni lettore dichiara i suoi protocolli: se uno non
  risponde si sostituiscono le posizioni degli altri e le sue restano quelle di prima. Chi non li dichiara legge tutta la
  rete: se ce n'è più di uno (i due nodi di Cosmos Hub e di Cronos POS) si usa solo il primo, e se fallisce lascia ferma
  tutta la rete, come prima. *Corretto il 2026-12-24:* online per qualche ora li leggeva entrambi, e la posizione doppia
  impediva di salvare lo staking di Cosmos Hub.
- **I token delle posizioni si registrano** con il loro simbolo: un wallet può non averne nessuno fuori dal protocollo, e
  senza questo non avrebbero né nome né prezzo. SOL avvolto resta "SOL": Jupiter Lend lo chiama "Wrapped SOL", e il nome
  sarebbe cambiato per tutti.
- **Fixture senza indirizzi veri:** registrate su wallet pubblici trovati sulla chain, con indirizzi e prestiti sostituiti.

### Secondo passo: i pool di liquidità (2026-12-23)
- **Meteora (DLMM):** la sua API pubblica dà ogni posizione aperta con quanto contiene, commissioni e premi da ritirare e
  se è dentro il suo intervallo di prezzi. Il tasso è quello delle posizioni del wallet, non la media del pool.
- **Orca:** non ha un'API per le posizioni di un wallet. Si leggono dalla chain gli account della posizione, del pool e dei
  due estremi dell'intervallo, e si calcolano importi, commissioni e premi (`whirlpools.ts` e
  `concentrated-liquidity.ts` in `packages/solana`). Confrontato con le librerie ufficiali di Orca su 133 posizioni vere di
  wallet pubblici: nessuna differenza. L'API di Orca aggiunge nomi e tassi dei pool; se non risponde, le posizioni si
  vedono senza.
- **Raydium:** le posizioni con un intervallo si trovano dagli NFT del wallet e si leggono dall'indirizzo che Raydium usa
  per descrivere quegli NFT; le quote dei pool senza intervallo sono token del wallet, riconosciuti dalla sua API.
- **Una posizione per pool.** Più posizioni nello stesso pool si sommano. Chi è fuori dal suo intervallo non guadagna
  niente: quella parte ha il tasso a zero, e il titolo dice quante sono ("4 of 5 out of range").
- **Il tasso** è il ritmo delle ultime 24 ore per un anno, tolta la parte che si tiene il protocollo. Per Orca e Raydium è
  la media del pool: un intervallo stretto guadagna di più, finché il prezzo resta dentro. Quello che i due token
  guadagnano o perdono di prezzo non è contato, e la scheda lo dice.

## Alternative scartate
- **API Portfolio di Jupiter** (molti protocolli in una chiamata): senza chiave risponde 404 e la sua pagina di
  documentazione rimanda alla pagina iniziale.
- **Leggere tutto dagli account sulla chain:** esatto e senza terzi, ma ogni protocollo ha i suoi formati e tassi di
  cambio. Si fa solo per Orca, che non lascia altra strada. Da riconsiderare quando Agents depositerà davvero: lì gli
  importi vanno verificati sulla chain.
- **Le librerie ufficiali di Orca:** portano nel worker un client Solana intero e codice WebAssembly per poche formule. Sono
  servite solo per il confronto, fuori dal repository.

## Conseguenze
- A ogni snapshot l'indirizzo di ogni wallet Solana va anche a Kamino, Jupiter e Meteora, come già a Helius. Raydium riceve
  i token del wallet e le sue posizioni, non l'indirizzo; Orca solo i pool in cui il wallet è entrato. Un wallet senza
  posizioni costa quattro chiamate per i prestiti e circa sei per i pool, di cui di solito al massimo quattro a Helius.
- Queste API possono cambiare senza preavviso: una risposta non riconosciuta lascia le posizioni di prima e finisce nei log.
- **Non si leggono:** i pool DAMM di Meteora (circa 45 milioni di dollari, contro i 109 dei DLMM), le quote messe nelle
  vecchie farm di Raydium (14 pool, il più grande da 135.000 dollari) e le sue posizioni bloccate, i gruppi di posizioni di
  Orca, gli altri DEX. I premi di Orca sono fermi all'ultima operazione fatta nel pool.

## Quando rivederla
- Se l'utente apre posizioni vere su Solana (da confrontare), se una delle API chiude o chiede una chiave, o quando Agents
  dovrà depositare.
