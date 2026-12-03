# 0026 — Staking nativo di Tron, Solana e TON

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 1b, blocco 1b-6](../piani/fase-1b.md) · [ADR 0018](0018-earn-e-posizioni.md) ·
  [ADR 0017](0017-storico-transazioni.md) · [ADR 0024](0024-cosmos-thorchain.md)

## Contesto
L'utente (2026-12-03) vuole lo staking nativo delle reti che leggiamo già, in Earn come lo Steem Power. Oggi:
- **Tron:** i TRX in staking (Stake 2.0) e in uscita sono già nel saldo (ADR 0010); mancano la posizione, i voti ai
  Super Representative e le ricompense da riscuotere. Lo storico conta i premi riscossi come ricevute normali.
- **Solana:** gli stake account (conti del programma di stake) non sono nel saldo: chi fa staking vede meno SOL.
- **TON:** i TON nei nominator pool non sono nel saldo; lo storico conta depositi e prelievi come invii e ricevute.
  Lo staking liquido (tsTON, stTON) è già un jetton nei saldi.

## Decisione
- **Le coin in staking sono nel saldo** (come Cosmos, ADR 0024), e la posizione in Earn le mostra divise:
  - Tron: in staking, in uscita (con la data della prima che si libera), ricompense da riscuotere (`getReward`),
    voti per Super Representative, chiamati con il loro sito (`listwitnesses`, letto una volta l'ora).
  - Solana: gli stake account di cui il wallet è *withdrawer* (`getProgramAccounts` sul programma di stake);
    attivi e in attivazione = in staking, in disattivazione o disattivati = in uscita; i validatori come vote
    account. Si sommano al SOL in tutti gli adapter di saldo (RPC e Helius DAS).
  - TON: i nominator pool del wallet (TonAPI `/staking/nominator/{account}/pools`), per nome del pool; i pool
    liquidi sono esclusi (il loro jetton è già nei saldi). L'elenco dei pool si legge una volta l'ora.
- **Storico coerente:** spostare coin nello staking non muove nulla.
  - Solana: il movimento di SOL somma il wallet e i suoi stake account conosciuti (l'elenco si aggiorna ogni ora e
    non si svuota), quindi delegare o ritirare costa solo la commissione e diventa `stake`.
  - TON: `DepositStake`/`WithdrawStake` verso un nominator pool non muovono nulla (`stake`); verso un pool liquido i
    TON escono (si riceve il jetton).
  - Tron: le operazioni di staking e voto sono `stake`, i premi riscossi `reward` (contano in Earn).
  - La migrazione 0048 fa rileggere gli storici di Tron, Solana e TON.
- **Nessun tasso per ora:** né Tron né Solana né TON danno un tasso pronto per la posizione; la card mostra le
  quantità senza APR.

## Alternative scartate
- **Staking solo come posizione, fuori dal saldo:** totale più basso del vero per chi fa staking.
- **Un asset separato per le coin in staking:** stesso problema di storico, e la coin comparirebbe due volte.

## Conseguenze
- Le ricompense di Solana (accreditate allo stake account a ogni epoca) e dei nominator pool di TON crescono senza
  transazioni: nel valore passato appaiono come differenza non spiegata (rete "approssimata").
- Gli stake account chiusi prima che li conoscessimo restano invii e ricevute: nel periodo in cui erano attivi il
  grafico mostra meno SOL del vero.
- Ogni lettura del saldo di Solana costa una chiamata in più (`getProgramAccounts`), quella di TON una o due.

## Quando rivederla
Per aggiungere i tassi (APR di Tron dai voti, rendimento degli stake account da `getInflationReward`, APY dei pool
TON) o le ricompense di Solana come movimenti datati.
