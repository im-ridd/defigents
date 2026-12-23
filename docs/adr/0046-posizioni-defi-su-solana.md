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
  risponde si sostituiscono le posizioni degli altri e le sue restano quelle di prima. Chi non li dichiara, se fallisce,
  lascia ferma tutta la rete, come prima.
- **I token delle posizioni si registrano** con il loro simbolo: un wallet può non averne nessuno fuori dal protocollo, e
  senza questo non avrebbero né nome né prezzo.
- **Fixture senza indirizzi veri:** registrate su wallet pubblici trovati sulla chain, con indirizzi e prestiti sostituiti.

## Alternative scartate
- **API Portfolio di Jupiter** (molti protocolli in una chiamata): senza chiave risponde 404 e la sua pagina di
  documentazione rimanda alla pagina iniziale.
- **Leggere gli account sulla chain:** esatto e senza terzi, ma ogni protocollo ha i suoi formati e tassi di cambio. Da
  riconsiderare quando Agents depositerà davvero: lì gli importi vanno verificati sulla chain.

## Conseguenze
- A ogni snapshot l'indirizzo di ogni wallet Solana va anche a Kamino e a Jupiter, come già a Helius: quattro chiamate per
  wallet.
- Kamino e Jupiter possono cambiare le loro API senza preavviso: una risposta non riconosciuta lascia le posizioni di prima e
  finisce nei log.
- Il secondo passo sono i pool di liquidità (Meteora, Orca, Raydium).

## Quando rivederla
- Se l'utente apre posizioni vere su Solana (da confrontare), se una delle API chiude o chiede una chiave, o quando Agents
  dovrà depositare.
