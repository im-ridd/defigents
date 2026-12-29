# 0064 — Avvisi di trading: l'app propone, l'utente decide, il registro è uguale per tutti

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-29). L'app non ordina mai da sola: l'ordine del blocco 14-3 lo conferma l'utente.
- **Data:** 2026-12-29
- **Base:** piano [Agents 14](../piani/fase-agents-14.md) · [ricerca 25](../research/25-figure-del-grafico.md) (uscita da un canale laterale) ·
  [ADR 0062](0062-filtro-bitcoin-calmo.md) (breakout a Bitcoin calmo)

## Contesto
L'utente vuole avvisi che propongono un'operazione e decidere a mano. Per sapere se la sua scelta migliora i segnali, serve un registro di
**tutti** gli avvisi con com'è finito ognuno, preso o saltato, calcolato sempre allo stesso modo.

## Decisione
- **Tre segnali con le regole congelate** in `packages/strategies/src/ideas`: `range-break` (4 ore, 30 monete), `breakout` e `nearest-level`
  (1 ora, BTC, ETH e SOL, solo a Bitcoin calmo). Gli ultimi due usano le strategie `breakout-calm` e `support-resistance-calm` del catalogo,
  senza riscriverle.
- **Ogni segnale legge le candele della sua ricerca:** Binance per il canale, Hyperliquid per i breakout. Prezzi pubblici, nessuna chiave.
- **Il piano si scrive una volta sola:** ingresso alla chiusura della candela, stop, obiettivo o stop che segue il prezzo, scadenza.
- **Si segue sulle candele chiuse, nel caso peggiore:** se una candela tocca stop e obiettivo vale lo stop; se il prezzo salta oltre lo stop
  si chiude all'apertura. Il risultato è in multipli di quanto si rischia, con i costi della ricerca.
- **Un solo avviso aperto per segnale e moneta.**
- **Un avviso vale solo se la candela è appena chiusa:** entro un quarto della sua durata (un'ora sulle 4 ore, un quarto d'ora sull'ora). Con il
  worker fermo più a lungo l'avviso si perde: il prezzo non è più quello.
- **Tabella globale `trade_ideas`,** in sola lettura per l'app; il worker scrive con due funzioni di `defigents_strategist`
  ([ADR 0008](0008-worker-e-dati-globali.md)). Il piano non si può cambiare, e nemmeno un avviso già finito. La scelta dell'utente sta in una
  tabella sua, `trade_idea_choices` (14-2).
- **Un job ogni cinque minuti,** dal primo minuto dopo l'ora: legge solo quando si è chiusa una candela nuova. Una moneta che fallisce non ferma
  le altre e si riprova al giro dopo; tre di fila fermano il giro, perché vuol dire che la fonte è giù.


**Con il blocco 14-2 (avviso, pagina e scelta):**
- **La scelta si fa una volta sola e in tempo:** entro una candela del segnale (4 ore, o una), prima che l'avviso finisca e finché il prezzo è a meno di mezzo
  stop dall'ingresso. Dopo vale come non risposto. Si salva anche il prezzo di quel momento. Il database rifiuta comunque una seconda scelta e
  quelle su un avviso già finito.
- **Verdetto:** serve che siano finiti 200 avvisi, con almeno 60 presi e 60 saltati. I presi "vanno meglio" solo se la loro media supera quella dei
  saltati di almeno due errori standard; altrimenti la scelta non aggiunge niente, e la pagina lo dice.
- **Telegram:** categoria propria (`ideas`), un messaggio per avviso, al massimo cinque al giorno (UTC); il quinto lo dice. Il messaggio si scrive
  nella stessa transazione dell'avviso: non può partire senza, né andare perso.
- **A favore e contro sono solo informazioni,** ricavate dai fatti salvati con l'avviso: volume, Bitcoin calmo o agitato e quanto si è mosso in un giorno,
  lato, altri avvisi aperti nello stesso verso.
- **Solo per l'operatore della piattaforma,** come il resto del Lab. Grafico e prezzo vengono da Hyperliquid.

**Con il blocco 14-3 (l'ordine già compilato):**
- **Si apre il modulo d'ordine di sempre,** riempito con il piano dell'avviso: nessuna strada nuova verso gli exchange, stessa passkey, stessi limiti, signer
  invariato. Ogni campo si può ancora cambiare.
- **L'importo viene dal rischio:** quanto si accetta di perdere allo stop (10 $ se non si tocca), diviso per la distanza fra il prezzo di adesso e lo
  stop. Se supera il massimo per ordine si taglia, e la pagina lo dice.
- **Solo dopo *I'd take it*, e finché l'avviso vale** (stesso tempo e stessa distanza della scelta). La distanza si ricontrolla sul prezzo dell'exchange scelto:
  così si scarta anche un contratto con lo stesso nome ma un'altra unità.
- **Uscite:** stop, obiettivo e ora di chiusura per il canale; stop e trailing stop in dollari per i breakout. L'uscita propria dei breakout (il prezzo
  che rompe dall'altra parte) non si può mettere in un ordine: la pagina avverte che resta all'utente.
- **Il registro non cambia:** il risultato è sempre quello del piano, anche se l'ordine vero va diversamente o non c'è.

## Verificato
- **Canale, stessi segnali della ricerca:** 1.217 su 1.217 e nessuno in più, 1.208 finiti nella stessa candela. Uguali anche leggendo solo le ultime
  999 candele, come fa il job.
- **Breakout contro il backtest** (2022 – 2026, senza le regole sui soldi): 916 ingressi su 916 e 1.829 su 1.840; stessa ora di uscita nel 97 – 99% dei
  casi. Uguali leggendo solo le ultime 2.000 candele: 309 controlli su 309.
- **Il job vero sugli ultimi 14 giorni** di prezzi pubblici, senza salvare (`node src/a14-replay.ts 14` in `spikes/strategies`): 13 avvisi, tutti
  dal canale perché Bitcoin è agitato.

## Alternative scartate
- **Il motore dei bot (`apps/engine`):** tiene conti e ordini; qui non ce ne sono.
- **Calcolare gli esiti solo degli avvisi presi:** non si saprebbe se la scelta aggiunge qualcosa.
- **Prezzi al secondo per stop e obiettivo:** più lavoro e un risultato diverso da quello misurato nella ricerca.

## Limiti
- **Niente funding né differenza fra i prezzi di Binance e quelli del DEX** su cui si opererebbe.
- **Le 30 monete sono una lista fissa** del 2026-12-29: se una esce da Binance, i suoi avvisi si fermano.
- **Gli avvisi arrivano a gruppi:** il 17 dicembre 2026 ne sarebbero usciti sei tutti long in un giorno. Prenderli tutti è una scommessa sola.

## Quando rivederla
A 100 avvisi risolti per segnale (si toglie quello in perdita) e a 200 per giudicare la scelta dell'utente.
