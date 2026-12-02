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
  token. L'APR della posizione è la media pesata sul valore. Il costo dei prestiti non è noto: sulle posizioni con
  debito si vede l'APY del deposito.
- **Steem/Hive Power: APR base della chain (2026-12-02, richiesta dell'utente).** La posizione mostra solo quanto
  rende il Power da solo, senza curation né deleghe: la quota dell'inflazione che ogni blocco versa al fondo di
  vesting (`vesting_reward_percent`) diviso il fondo. L'inflazione (9,78% meno 0,01% ogni 250.000 blocchi, minimo
  0,95%) si paga sulla supply virtuale; Hive esclude i dollari della tesoreria (`hive.fund`), Steem no. Un secondo
  fornitore, `graphene-staking`, lo legge dai nodi e lo scrive in `yield_pools` come un pool per chain. Confronto
  con la crescita misurata del rapporto VESTS nell'ultimo mese: Steem 2,46% calcolato contro 2,50% misurato, Hive
  3,08% contro 3,0%. Il rendimento delle deleghe pagate (cur8) resta nella scheda Deleghe e si somma solo nel
  totale di Earn.
- **Totali di Earn:** valore di tutte le posizioni (depositi, staking e ricompense meno i debiti) e APR medio
  pesato su quelle con un rendimento noto, indicando su quanta parte vale; per il Power l'APR base più quello che
  pagano le deleghe, distribuito su tutto il Power.

- **Suggerimenti di rendimento (2026-12-02):** per ogni coin tenuta per almeno 10 dollari (spam escluso), i pool
  sulla stessa rete che la accettano, solo di protocolli noti (elenco in `yield-suggestions.ts`: Lido, Rocket
  Pool, Jito, Aave, Compound, Spark, Morpho, Kamino, Curve, Uniswap…), con TVL di almeno 10 milioni (lo staking
  della chain stessa, come il power up di Steem/Hive, sempre), APR fra 0 e 50%, mai con perdita impermanente;
  staking e prestiti a un solo token, liquidità solo in coppie senza perdita impermanente. Si toglie ciò che i
  wallet fanno già (stesso protocollo, rete e token in una posizione). Al massimo due protocolli per coin e
  meccanismo, ordinati per quanto renderebbero in un anno. Si mostrano nella scheda del meccanismo come
  informazione, non come consiglio. API `GET /tenants/:id/earn/suggestions`.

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
