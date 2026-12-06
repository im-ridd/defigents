# 0033 — Smart Money: storie, posizionamento e contesto di mercato

- **Stato:** Accettato (2026-12-06: ordine e perimetro confermati dall'utente)
- **Data:** 2026-12-06
- **Base:** [ADR 0032](0032-wallet-seguiti-smart-money.md) · [piano](../piani/fase-smart-money-2.md) ·
  [ricerca 03](../research/03-smart-money.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
Con SM-1 la sezione Smart Money ha i dati (trader, posizioni, mosse) ma non li spiega: il feed è un elenco di
ordini, e chi lo guarda non capisce dove va la smart money. L'utente (2026-12-06) vuole una sezione che aiuti a
**capire come si muovono** i trader bravi e a **provare a seguirli**, con un contesto di mercato; le news vengono
dopo, con l'agente.

## Decisione
1. **Storie invece di ordini.** Le mosse di un trader sulla stessa coin, a meno di 4 ore l'una dall'altra, sono
   una storia con un inizio e una fine della posizione. Il tipo della storia viene da dove parte e dove arriva la
   posizione (da zero: aperta; a zero: chiusa; segno cambiato: girata; da zero a zero: aperta e chiusa). Il calcolo
   è puro, in `core`, così si prova senza database e vale per ogni venue.
2. **Importanza relativa al trader.** Una mossa conta per quanto pesa sul **suo** conto o sulla **sua** posizione,
   non per il valore assoluto: 50.000 $ sono rumore per una balena e tutto per un trader piccolo. Soglie iniziali:
   aperture, chiusure, giri e swap oltre l'1% del conto o 50.000 $; aumenti e riduzioni oltre il 25% della
   posizione **o del conto** (con la leva una balena può aggiungere metà del conto restando sotto il 25% della
   posizione). Gli **invii e le ricezioni non contano mai**: spostano soldi fra wallet (spesso fra HyperCore e
   HyperEVM), non sono una scommessa. Visto sui dati veri del 2026-12-06, dove riempivano il feed.
3. **Riassunto calcolato, non scritto da un modello.** Il riassunto delle 24 ore è un conteggio (esposizione netta
   per coin, numero di trader, coin più mosse), spiegabile e verificabile. Un testo scritto da un agente può venire
   dopo, sopra questi numeri.
4. **Posizionamento da posizioni salvate in serie** (SM-2b): seguiti più i migliori candidati analizzati, così la
   vista ha senso anche con pochi wallet seguiti. In concreto (2026-12-06):
   - il gruppo sono i **100 migliori candidati analizzati** nell'ordine della lente "costanti" (Discover), senza
     bot, market maker, scalper e conti inattivi; il worker ne legge i conti ogni 15 minuti (~100 letture di peso
     2) e ne sostituisce le posizioni in `candidate_positions` (tabella globale);
   - ogni lettura salva anche il conteggio per coin (trader long e short, dollari long e short) in
     `positioning_history`, una hypertable globale **già aggregata** e oraria (vince l'ultima lettura dell'ora):
     da lì le variazioni a 24 ore e 7 giorni;
   - i **seguiti** si contano al volo dalle posizioni lette ogni minuto, **senza storico**: è per workspace e una
     serie per workspace non vale il costo; le loro variazioni si leggono nelle storie del feed;
   - il conteggio è una funzione pura in `core`, la stessa per i due gruppi.
5. **Contesto di mercato da fonti pubbliche senza chiave** (SM-2c), ciascuna dietro una capacità con il suo adapter
   e i contract test (ADR 0002), lette dal worker e salvate in tabelle globali.

## Alternative scartate
- **Riassunto scritto da un LLM subito:** costa, può inventare, e senza numeri sotto non si verifica.
- **Soglie assolute (es. sopra 100.000 $):** nasconderebbero tutti i trader piccoli e mostrerebbero ogni ritocco
  delle balene.
- **Nansen per flussi e posizionamento:** i crediti gratuiti bastano solo per le liste (ADR 0032).

## Conseguenze
- La pagina della coin mostra chi dei migliori trader e dei seguiti ha la coin in perp su Hyperliquid, e da che
  lato; un clic porta alla pagina del trader per seguirlo.
- Il feed diventa leggibile senza perdere il dettaglio: le transazioni restano a un tocco.
- Il PnL salvato per ordine è al netto delle commissioni: una storia che non chiude niente mostra le commissioni,
  non un PnL negativo.
- Nuove tabelle globali per il posizionamento e i dati di mercato (scritte da funzioni `SECURITY DEFINER`, ADR
  0008).
- Le soglie sono una prima scelta: si rivedono guardando il feed con dati veri.

## Quando rivederla
- Se le storie raggruppano mosse che l'utente vuole vedere separate (o il contrario), si cambia la finestra di 4
  ore.
- Se una fonte pubblica chiude o mette una chiave: si toglie dal registro, la scheda mostra le altre.
- Con il test in avanti (19/12): il posizionamento dei candidati si pesa con il punteggio rivisto.
