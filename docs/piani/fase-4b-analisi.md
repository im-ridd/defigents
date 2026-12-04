# Fase 4b — Analisi delle coin: PnL e composizione

- **Stato:** decisioni dell'utente del 2026-12-04 (sotto); si parte da 4b-1
- **Base:** richiesta dell'utente del 2026-12-04 ("analisi che si possono fare con i dati delle coin", prima degli
  airdrop), [brief Fase 4](../PROJECT_BRIEF.md) (il PnL era previsto nel ledger),
  [ADR 0017](../adr/0017-storico-transazioni.md) (storico), [ADR 0021](../adr/0021-grafici-di-prezzo.md) (prezzi)

## Obiettivo
Rispondere a due domande che oggi l'app non sa rispondere:
1. **Quanto sto guadagnando o perdendo**, per coin e in totale: prezzo medio di carico, guadagno non realizzato
   (su quello che ho) e realizzato (su quello che ho venduto o scambiato).
2. **Com'è fatto il portafoglio**: quanto pesa ogni coin, ogni categoria e ogni posto (wallet, exchange, staking,
   DeFi), e quanto è concentrato.

Delle altre analisi proposte sono state aggiunte le **commissioni** (4b-5). Soldi fermi e rendite, confronto con
BTC/ETH, rischio e segnali sono rimandati: per l'utente (2026-12-04) sono utili ma non prioritari, prima vengono
gli airdrop.

## Cosa abbiamo già
- **Movimenti di ogni transazione** per wallet, con data e tipo (invio, ricezione, swap, ricompensa, staking).
- **Prezzi storici** per ogni coin mossa, dal primo movimento ([price backfill](../adr/0021-grafici-di-prezzo.md)),
  e i cambi EUR e BTC di ogni giorno.
- **Saldi attuali** di wallet, exchange, staking e voci manuali (con la data d'acquisto).

Cosa manca: **lo storico degli exchange** (leggiamo solo i saldi, non gli ordini) e lo storico delle reti ancora
"approssimate". Per quelle coin il costo parte dal primo giorno in cui l'app le ha viste (decisione 3).

## Blocchi, uno alla volta
1. **4b-1 — Composizione (fatto il 2026-12-04, da provare).** Una pagina **Analytics** (`/analytics`, decisione 4),
   aperta da una card riassuntiva della home ("See all"), con:
   - quota di ogni coin (le prime e "altre"), di ogni categoria (stablecoin, famiglia BTC, famiglia ETH, altre coin,
     in staking e DeFi) e di ogni posto (wallet, exchange, staking, DeFi);
   - concentrazione: peso della prima coin e delle prime cinque, "numero effettivo di coin" (quante coin di uguale
     peso darebbero la stessa concentrazione), quota in stablecoin;
   - nella valuta scelta sul totale. Calcolo nell'API, funzioni pure in `core` con test.
2. **4b-2 — Motore del PnL (fatto il 2026-12-04, [ADR 0028](../adr/0028-profitti-e-perdite.md)).** Un registro per coin di tutti i wallet del workspace,
   movimento per movimento in ordine di tempo:
   - **acquisto:** ricezione da fuori, swap in entrata, voce manuale → il costo è il valore al prezzo di quel giorno;
   - **trasferimento interno** tra due wallet del workspace → nessun acquisto né vendita, il costo segue le coin;
   - **vendita:** swap in uscita → guadagno realizzato = valore al momento − costo medio delle coin uscite;
   - **invio fuori** (a un indirizzo che non è nostro) → le coin escono al costo medio, senza guadagno (non sappiamo
     se è una vendita: potrebbe essere un regalo o un exchange non collegato);
   - **ricompense e airdrop:** acquisti al valore del giorno in cui arrivano; **commissioni di rete:** si aggiungono
     al costo della coin che le paga;
   - **coin già presenti prima dello storico** (exchange, reti approssimate, staking senza movimenti): acquisto al
     prezzo del primo giorno in cui l'app le ha viste;
   - nella valuta scelta con il cambio del giorno di ogni movimento, così il PnL in euro di chi ha comprato quando
     l'euro valeva di più è quello vero.
3. **4b-3 — PnL nell'app (fatto il 2026-12-04).** Nella pagina Analytics: il PnL totale e la tabella per coin (prezzo medio, investito,
   valore, non realizzato e realizzato). Nella pagina della coin: le sue cifre. Nella lista delle coin: una colonna
   PnL (al tocco, come la variazione 24h); nella card Analytics della home: il PnL totale. ADR sul metodo.
   Se il calcolo a ogni richiesta è lento (migliaia di movimenti), il worker lo salva e lo aggiorna con lo storico.
4. **4b-5 — Commissioni di rete (fatto il 2026-12-04).** Nella pagina Analytics, sezione "Network fees": totale
   pagato, ultimi 30 giorni, media per transazione, commissioni delle transazioni fallite, quota per rete e barre
   per mese (`GET /tenants/:id/analytics/fees`). Ogni commissione al prezzo del suo giorno, mostrata nella valuta
   scelta al cambio di oggi, come le rendite di Earn. Solo le commissioni pagate on chain dai wallet: quelle di
   trading degli exchange non le leggiamo. Le commissioni senza un prezzo del giorno sono contate a parte.
   Trovato nel farlo: il POL di Polygon ha prezzi solo dal 2023-10-26 (prima era MATIC, cambio 1:1), quindi le
   commissioni e i movimenti su Polygon precedenti non avevano prezzo; ora lo storico dei prezzi usa MATIC prima
   di quel giorno.
5. **4b-4 (dopo, se serve) — Costo corretto a mano** per una coin: il prezzo del primo giorno (decisione 3) è
   un'approssimazione, chi sa quanto ha pagato potrà scriverlo.

## Decisioni dell'utente (2026-12-04)
1. **Metodo del costo: prezzo medio ponderato** (come Binance e la maggior parte delle app). Non è un calcolo
   fiscale.
2. **Ricompense e airdrop: costo = valore il giorno in cui arrivano.** Il loro guadagno è già in Earn; il PnL
   misura come si muove il prezzo dopo.
3. **Coin senza storico (exchange, reti approssimate): costo = prezzo del giorno in cui l'app le ha viste la prima
   volta.** Il loro PnL parte da quel giorno; la pagina della coin lo dice.
4. **Dove: dentro Portfolio, senza una voce nuova nella barra.** Una pagina Analytics raggiunta da una card
   riassuntiva della home, poi (scelta dell'utente del 2026-12-04) da un pulsante con un grafico a torta accanto al
   valore totale, senza cifre prima del clic: composizione e PnL per coin; il PnL della singola coin anche nella sua
   pagina e come colonna nella lista. Wallets e Networks restano card aperte, con "Show all".
5. **Commissioni di rete nel costo** (proposta, nessuna obiezione dell'utente).

## Fuori da questa fase
- Ordini e storico degli exchange (le API lo danno, ma è un blocco a sé: per Binance una chiamata per coppia).
- PnL per periodo (ultimo mese, anno) e grafico del PnL nel tempo: dopo il PnL totale.
- Export CSV e calcolo fiscale.

## Come verifichiamo
Test del motore su casi costruiti (acquisto, vendita parziale, trasferimento interno, swap, ricompensa, costo
ignoto) e su uno storico reale di sviluppo confrontato a mano; schermate su telefono e desktop; `pnpm check` verde.
