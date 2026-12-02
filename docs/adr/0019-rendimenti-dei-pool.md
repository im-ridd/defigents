# 0019 — Rendimenti dei pool DeFi (DefiLlama Yields)

- **Stato:** Accettato
- **Data:** 2026-12-02
- **Base:** [piano della Fase 3](../piani/fase-3.md) · [ADR 0018](0018-earn-e-posizioni.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
L'utente vuole l'APR di ogni posizione (staking, lending, farming), il valore totale in Earn con il rendimento
medio, e più avanti i suggerimenti ("hai ETH: Lido 2,9%"). Zerion dà le posizioni ma non il loro rendimento.

## Decisione
- **Capacità `YieldPoolProvider`** in `core`: i pool DeFi con TVL, APY (base e reward), stablecoin, rischio di
  perdita impermanente e i token depositati in CAIP. Suite di contratto in `@defigents/providers/testing`.
- **Fornitore: DefiLlama Yields** (`yields.llama.fi/pools`, gratis, senza chiave): una chiamata per tutti i pool
  (circa 16.000, 11 MB). Si tengono solo le reti che leggiamo e i pool sopra 1 milione di dollari di TVL (circa
  2.000). Il worker li rilegge ogni 6 ore.
- **Tabella globale `yield_pools`**: sola lettura per l'app; il worker sostituisce in blocco la lettura di un
  fornitore con `app.replace_yield_pools` (SECURITY DEFINER di `defigents_refdata`).
- **APR delle posizioni:** una riga depositata o in staking prende l'APY del pool più grande dello stesso
  protocollo, sulla stessa rete, con lo stesso token; una posizione di liquidità quello del pool con tutti i suoi
  token. L'APR della posizione è la media pesata sul valore. Per lo Steem/Hive Power vale il reddito delle deleghe
  pagate distribuito su tutto il Power posseduto. Il costo dei prestiti non è noto: sulle posizioni con debito si
  vede l'APY del deposito.
- **Totali di Earn:** valore di tutte le posizioni (depositi, staking e ricompense meno i debiti) e APR medio
  pesato su quelle con un rendimento noto, indicando su quanta parte vale.

## Alternative scartate
- **APR dagli eventi on-chain di ogni protocollo:** esatto ma un adapter per protocollo; rimandato a quando
  servirà un protocollo specifico.
- **Leggere i pool a ogni richiesta dell'API:** 11 MB a ogni apertura della pagina.

## Conseguenze
- I nomi dei protocolli di Zerion e di DefiLlama coincidono quasi sempre (`aave-v3`, `uniswap-v3`, `lido`); quando
  non coincidono la posizione resta senza APR.
- La stessa tabella servirà ai suggerimenti di rendimento.

## Quando rivederla
- Se DefiLlama limita o cambia l'API dei rendimenti, o se servono i tassi dei prestiti (endpoint `lendBorrow`).
