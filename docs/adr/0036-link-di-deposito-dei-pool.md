# 0036 — Link di deposito dei pool (Earn)

- **Stato:** Accettato (2026-12-08)
- **Data:** 2026-12-08
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) ·
  [ADR 0020](0020-ricerca-dei-rendimenti.md)

## Contesto
Le idee di Earn avevano due link: la pagina del pool su DefiLlama e il sito generico del protocollo (es. la home di
GMX). Per depositare l'utente doveva poi cercare il pool da solo nell'app del protocollo.

La lista dei pool di DefiLlama (`yields.llama.fi/pools`) non contiene il link al pool. Lo contiene il dettaglio di un
singolo pool, `yields.llama.fi/poolsEnriched?pool=<id>`, nel campo `url`. Non esiste una chiamata che lo dia per tutti
i pool insieme. Provato il 2026-12-08:
- Aave, Morpho, Euler, Fluid, Kamino portano alla pagina della riserva o del mercato;
- Uniswap porta alla creazione della posizione, con le coin già scelte;
- Curve, GMX ed Ethena portano solo alla pagina generale del protocollo, comunque migliore della home.

## Decisione
1. **Capacità `PoolLinkProvider`** in `core` (`getDepositUrl(poolId)`, null se il pool è sconosciuto o non ha un link
   https). Il primo adapter è `DefiLlamaPoolLinks` in `adapters-prices`. Ha fixture registrate
   (`record-fixtures:pool-links`) e la suite di contratto `describePoolLinkProviderContract`. Gli id dei pool sono
   quelli di `DefiLlamaYields`.
2. **Tabella globale `pool_links`** (`pool_id`, `url`, `source`, `checked_at`), separata da `yield_pools`, che viene
   sostituita per intero ogni ora. Viene scritta solo da `app.save_pool_links` (definer di `defigents_refdata`,
   ADR 0008), che tiene solo link https fino a 2048 caratteri e cancella i link dei pool che non sono più nella
   lista.
3. **Lavoro `refresh-pool-links`** ogni ora: 120 pool per giro, prima quelli mai chiesti e poi quelli controllati
   da più di 30 giorni, i più grandi per primi. Se una chiamata fallisce, il giro si ferma, salva quello che ha
   già letto e segnala l'errore. Si fa una chiamata al secondo verso DefiLlama.
4. **API e web**: `depositUrl` nelle idee e nei pool di Explore. Se c'è, il secondo link diventa
   "Deposit on {protocollo}"; altrimenti resta "Open {protocollo}".

## Alternative scartate
- **Costruire i link a mano per ogni protocollo** (schemi degli URL di Aave, Morpho…): sono troppi protocolli e gli
  schemi cambiano senza preavviso.
- **Chiedere il link quando si apre la pagina**: ogni apertura farebbe una chiamata per ogni idea mostrata, e la
  pagina dipenderebbe da un fornitore lento.
- **Una colonna in `yield_pools`**: la tabella viene riscritta ogni ora e i link andrebbero persi, oppure
  bisognerebbe complicare la sostituzione per conservarli.

## Conseguenze
- Il primo giorno dopo il deploy i link arrivano poco a poco (120 pool all'ora, prima quelli con più depositi);
  intanto le idee mostrano "Open {protocollo}" come prima.
- Il link viene dal protocollo tramite DefiLlama: se un protocollo lo cambia, lo ritroviamo al controllo successivo
  (entro 30 giorni).
- Circa 2.900 chiamate al giorno verso un'API gratuita, a una al secondo.

## Quando rivederla
Se DefiLlama aggiunge il link alla lista dei pool (basterebbe una chiamata), se limita le chiamate per pool, o se
troppi link portano solo alla home del protocollo.
