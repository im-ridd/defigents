# 0062 — Il filtro «Bitcoin calmo» e le due strategie che lo usano

- **Stato:** Accettato (piano [Agents 12](../piani/fase-agents-12.md) confermato dall'utente il 2026-12-29, senza il bot per il mercato agitato).
- **Data:** 2026-12-29
- **Base:** [ricerca 17](../research/17-fasi-di-mercato.md) · [ADR 0044](0044-strategie-e-bot.md) (strategie e bot)

## Contesto
Dal 2020 i due bot di rottura guadagnano quando Bitcoin è calmo e perdono quando è agitato. È successo sui prezzi del passato: per sapere se
continua serve una prova in paper, accanto alle strategie di oggi, che devono restare identiche.

## Decisione
- **La misura:** oscillazione di BTC = deviazione standard dei suoi ultimi 30 rendimenti giornalieri. È **calmo** se non supera la mediana
  dei suoi ultimi 1.095 giorni (almeno 365), altrimenti **agitato**. Conta sempre BTC, anche per i bot su ETH e SOL. I numeri sono quelli
  della ricerca, congelati in `BTC_SWINGS` (`packages/strategies/src/market/btc-swings.ts`).
- **Quando si sa:** alla chiusura del giorno, 00:00 UTC. Se la candela nuova tarda vale la lettura del giorno prima, per un giorno solo; poi, come con
  una storia troppo corta, lo stato è sconosciuto e il bot non entra.
- **Una condizione nuova,** `btc-swings`, fra quelle delle strategie. Il passo della strategia riceve lo stato insieme alla fase di mercato
  (`readingsAt`): stesso codice per backtest, paper e live. Il motore leggeva già le candele giornaliere di BTC: nessuna richiesta in più.
- **Solo sugli ingressi.** Uscite, stop, trailing e rischio non cambiano, anche se BTC si agita con una posizione aperta.
- **Due strategie a sé, non «versioni 2»:** `breakout-calm` e `support-resistance-calm`, nate da `calmOnly` che copia la versione congelata e
  aggiunge la condizione. Il piano le chiamava versioni 2, ma una versione nuova invita chi usa la vecchia a passare alla nuova, e qui le due
  devono girare insieme. In app: «Breakout, 3-day high, calm BTC only» e «Breakout, nearest level, calm BTC only». Solo in paper.
- **Il Lab dice** se BTC è calmo o agitato e da quando; il verdetto delle due prove arriva dopo 270 giorni e 100 operazioni ciascuna.

## Verificato
- **La misura è la stessa:** sui prezzi della ricerca, 5.607 giorni su 5.607 con lo stesso stato.
- **I prezzi no:** la ricerca usava le chiusure di Coin Metrics, l'app quelle di Binance e Hyperliquid. Dal 2020 lo stato cambia in 77 giorni su
  2.549 (3%), tutti entro il 6% dal confine. Il risultato resta: Breakout +0,33% a operazione da calmo e −0,18% da agitato (ricerca: +0,32% e −0,18%).
- **Le operazioni, una per una** (`spikes/strategies/src/a12-proof.ts`, 2020–2026, sei combinazioni): i bot di oggi danno le stesse 4.718 operazioni di prima;
  quelli nuovi non aprono mai a mercato agitato.
- **Tolte le pause dopo le perdite, ogni differenza si spiega.** Delle 3.181 operazioni aperte da calmo dai bot di oggi, i nuovi ne ritrovano 3.179; le altre due mancano
  perché avevano già una posizione. Le 87 in più sono ingressi che i bot di oggi saltavano perché avevano già una posizione.
- **Con le pause** le due strategie si allontanano di più (2.886 ritrovate su 2.930): dopo quattro perdite un bot sta fermo 24 ore, e le perdite non sono più le stesse.

## Alternative scartate
- **Spegnere e accendere i bot a mano o con un job:** la regola starebbe fuori dal backtest.
- **Usare la fase di mercato** (`regime`, ADR 0034): misura la direzione, non l'agitazione.
- **Una misura per ogni moneta:** la ricerca non l'ha provata; quella di BTC è la sola verificata.
- **Il bot per il mercato agitato** (ricerca 20): ha mancato una condizione su sette e l'utente non l'ha confermato.

## Limiti
- Se BTC resta agitato le due strategie possono non aprire niente per settimane.
- Alla candela che chiude a mezzanotte, se quella giornaliera arriva dopo, si decide con la lettura del giorno prima.

## Quando rivederla
Dopo 3 mesi per i guasti, dopo circa 9 per il verdetto, con le soglie del piano. Prima di qualunque ordine vero serve una versione nuova.
