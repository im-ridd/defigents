# Fase 8a (anticipata) — Exchange in sola lettura

- **Stato:** confermata dall'utente il 2026-12-03: tutti e quattro gli exchange (HTX, Binance, Bybit, OKX), adapter
  nostri invece di CCXT; in corso
- **Base:** richiesta dell'utente del 2026-12-03 ("api degli exchange"), [brief §7 e Fase 8](../PROJECT_BRIEF.md),
  [ADR 0002](../adr/0002-capacita-e-registro-fornitori.md), [ADR 0004](../adr/0004-multi-tenancy-rls.md),
  [ADR 0006](../adr/0006-autenticazione-passkey.md)

## Obiettivo
Vedere nel portafoglio quello che sta sugli exchange centralizzati — saldi spot, prodotti di rendimento (Earn,
savings, staking) e, dove serve, futures — accanto ai wallet on-chain: nel totale, nelle coin, nel grafico e in
Earn. Solo lettura: nessun ordine, nessun prelievo.

## Decisioni dell'utente (2026-12-03)
1. **Exchange:** HTX, Binance, Bybit e OKX (l'utente ha fondi su tutti); si parte da HTX (il brief), poi Binance,
   Bybit, OKX.
2. **Adapter nostri invece di CCXT.** Il brief diceva CCXT. Per la sola lettura bastano adapter nostri: per
   ogni exchange bastano poche chiamate firmate (HMAC), passano dal nostro HttpClient (gate, limiti, errori
   tipizzati) e hanno i contract test con fixture registrate come tutti gli altri. CCXT conviene quando serviranno
   gli ordini (Fase 8 vera) o molti exchange.

## Blocchi, uno alla volta
1. **8a-1 — Custodia delle chiavi API (fatto il 2026-12-03, [ADR 0027](../adr/0027-custodia-chiavi-exchange.md)).** Tabella `exchange_accounts` del tenant (RLS), chiave e segreto
   cifrati con *envelope encryption* asimmetrica: l'API cifra con la chiave pubblica del worker, solo il worker
   (che ha la chiave privata, fuori dal database e dal codice) può decifrare. Così un'API compromessa non legge le
   chiavi. Mai mostrate dopo l'inserimento, mai nei log, nel registro delle attività solo exchange ed etichetta.
   Aggiungere richiede la ri-autenticazione con passkey (eliminare no: riduce il rischio).
2. **8a-2 — Verifica dei permessi (fatto il 2026-12-04 per HTX).** Appena inserita, il worker chiede all'exchange i permessi della chiave:
   rifiutata se può prelevare, avviso se può fare trading (consigliata una chiave di sola lettura). Il risultato si
   mostra accanto all'account.
3. **8a-3 — Saldi del primo exchange (HTX, fatto il 2026-12-04; da provare con la chiave dell'utente).** Adapter con contract test: saldi spot e prodotti di rendimento come saldi
   di un "wallet" dell'exchange (famiglia `cex`), prezzi dai ticker dell'exchange stesso e dai fornitori che usiamo
   già; Earn mostra i prodotti di rendimento come posizioni.
   *HTX:* firma v2 (HMAC-SHA256), permessi da `/v2/user/api-key`, saldi di tutti i conti (`/v1/account/accounts`):
   spot, margin (senza i debiti) e Earn (`deposit-earning`, `investment`); prezzi dai ticker pubblici di HTX (USDT
   = 1 dollaro). Futures non ancora (altro host). Le risposte private nei test sono costruite dagli esempi della
   documentazione: registrarle vorrebbe dire salvare i saldi dell'utente.
4. **8a-4 — Gli altri exchange (fatto il 2026-12-04; da provare con le chiavi dell'utente):**
   - *Binance:* firma HMAC-SHA256 in hex sulla query; permessi da `/sapi/v1/account/apiRestrictions`; spot
     (`/api/v3/account`, senza i token `LD…` già contati come Simple Earn), funding, Simple Earn flessibile e
     bloccato; prezzi da `/api/v3/ticker/price`.
   - *Bybit:* firma `timestamp + chiave + recv window + query` in hex; permessi da `/v5/user/query-api`
     (prelievo = `Withdraw` in `Wallet`); conto unificato, funding, Earn flessibile, on-chain e a termine; prezzi
     dai ticker spot.
   - *OKX:* firma Base64 di `timestamp + GET + percorso con query`, passphrase obbligatoria; permessi da
     `/api/v5/account/config`; conto trading (`eq`), funding, Simple Earn (savings), on-chain earn; prezzi dai
     ticker spot. Errori 501xx = chiave rifiutata.
   - Un prodotto Earn che la chiave non può leggere non blocca gli altri saldi.
5. **8a-5 — Storico** (depositi, prelievi, trade, ricompense): solo dopo aver visto i saldi; senza storico il
   grafico dell'exchange parte dal giorno in cui lo si aggiunge.

## Fuori da questa fase
Ordini, prelievi, trasferimenti fra exchange e wallet (Fase 8 vera, con il signer e le whitelist del brief).

## Criteri di completamento
- Le chiavi non sono leggibili né dal database né dall'API; nessuna chiave in log, fixture o commit.
- Un account con permesso di prelievo viene rifiutato con un messaggio chiaro.
- I saldi degli exchange entrano in totale, coin, grafico ed Earn.
- `pnpm check` verde, README e STATO aggiornati, cosa non verificato scritto.
