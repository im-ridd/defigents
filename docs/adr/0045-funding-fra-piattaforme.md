# 0045 — Funding fra piattaforme: due gambe opposte, prima in paper

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-23). Vale per la prova in paper (5-1); ordini veri e
  motore a due gambe avranno le loro decisioni quando ci si arriva.
- **Data:** 2026-12-23
- **Base:** [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) · [ADR 0044](0044-strategie-e-bot.md) ·
  [ADR 0034](0034-contesto-di-mercato.md) (funding orario) · [ricerca 09](../research/09-funding-fra-piattaforme.md) ·
  piano: [Agents 5](../piani/fase-agents-5.md)

## Contesto
Stare short dove i long pagano di più e long, sulla stessa coin e per la stessa quantità, dove pagano di meno: il prezzo si
annulla e resta la differenza di funding. La ricerca 09 dice che il guadagno c'è ma è fragile: circa il 10% annuo nelle
combinazioni migliori con ordini a mercato, 5–6% senza una sola coin, contro il 3,6–5,2% di un deposito di USDC. Prima di
rischiare fondi serve una prova con prezzi e book veri.

L'utente vuole usare la stessa tecnica anche **solo per fare punti airdrop** (2026-12-23): in quel caso il funding deve
coprire i costi, non per forza rendere.

## Decisione
- **Prova in paper senza motore né signer.** Le regole stanno in `packages/strategies/src/funding` (pure, provate da
  sole); il **worker** fa un passo ogni ora, e subito dopo un avvio o uno stop. Il funding si incassa a ore e le coppie si
  rivedono una volta al giorno: non serve un processo sempre acceso sui prezzi.
- **Una porta nuova, `PerpQuoteProvider`** (prezzi, funding, volumi e book pubblici di una piattaforma), con la sua suite di
  contratto e cinque adapter: Hyperliquid, Pacifica, Extended, Lighter, Aster. Un mercato chiuso, sospeso o tolto
  non compare. Il funding di Pacifica ed Extended entra anche in `market_metrics`.
- **Tabelle globali** (`funding_trials`, `funding_trial_equity`, `funding_trial_events`), come `strategy_runs`: non ci sono
  né wallet né utenti. L'API legge; si scrive solo con le funzioni di `defigents_strategist`. Solo l'operatore le vede.
- **Due obiettivi, stesse regole:**

  | | Reddito | Punti |
  |---|---|---|
  | Si entra con un netto annuo di almeno | 10% | 0% |
  | Si esce con una differenza sotto | 3% | −3% |
  | Coppie ammesse | tutte | almeno una gamba dove ci sono punti |
  | Ordine di scelta | il netto | prima le coppie con due gambe a punti, poi il netto |

  Punti oggi: Pacifica, Extended, Aster. La scheda mostra volume, posizioni per ore e quanto è costato il volume.
- **Regole comuni:** funding medio di 7 giorni (almeno 72 ore note), costi spalmati su 14 giorni, 5 coppie al massimo,
  leva 2, 80% del capitale al lavoro, 250.000 dollari di volume al giorno su ogni gamba, differenze oltre il 100% annuo
  escluse, prezzi delle due gambe entro l'1% per entrare e chiusura oltre il 5%.
- **I soldi stanno dove stanno:** capitale diviso in parti uguali, e quello di una piattaforma fa da margine solo lì. Sotto
  il 25% di margine arriva altro capitale (1 USDC a spostamento), sotto il 15% si chiude.
- **Eseguito sui book veri** letti in quel momento, con le commissioni taker di base: si paga ciò che si pagherebbe.
  Aster ha un secondo gruppo di coin (fra le nostre, MEME) con commissione taker allo 0,1% invece dello 0,04%.
- **Solo book veri:** i mercati di Extended a richiesta di prezzo (RFQ) sono esclusi, perché il loro book non è una coda
  di ordini in cui si può entrare.
- **Niente volume finto né più wallet per lo stesso airdrop** (ADR 0040): i punti vengono da posizioni tenute per davvero.

## Ordini limite simulati (5-2)
Lo studio dice che con ordini limite si passerebbe da circa il 10% al 13–16% annuo, ma solo se si eseguono. Si misura senza
toccare le prove, che restano a mercato:
- **Ogni 30 minuti** il worker prende a turno fino a 6 coppie fra quelle aperte e quelle migliori delle prove in corso e
  annota due ordini da 1.000 dollari al miglior prezzo dei book veri, più il costo di entrare subito a mercato.
- **Al giro dopo** legge gli scambi delle due piattaforme (`tape`, nuovo metodo di `PerpQuoteProvider`). Un ordine conta come
  eseguito **solo se si è scambiato oltre il suo prezzo**: allo stesso prezzo c'era già qualcuno in coda prima.
- **Regola:** 25 minuti di attesa; dopo la prima gamba, l'altra ha 5 minuti e poi si prende a mercato al prezzo di quel
  momento. Se non si esegue nessuna delle due, si entra a mercato.
- **Da dove vengono gli scambi:** candele di un minuto con volume per Hyperliquid, Pacifica, Lighter e Aster (confrontate con
  gli scambi veri di Pacifica, Lighter e Aster); per Extended gli ultimi 50 scambi, perché le sue candele si muovono anche
  senza scambi.
- **Tabella globale** `funding_limit_probes`, scritta solo da due funzioni di `defigents_strategist`. L'API ne fa il riassunto
  degli ultimi 30 giorni, solo per l'operatore.

Limiti: 50 scambi su Extended non coprono mezz'ora sulle coin più trattate, e quelle coppie restano fuori (la scheda dice
quante); la quantità scambiata oltre il prezzo non si confronta con quella dell'ordine; per l'uscita si assume lo stesso
costo dell'entrata.

## Alternative scartate
- **Una terza prova con ordini limite:** poche coppie al mese; i tentativi ogni mezz'ora danno centinaia di casi.
- **Contare gli ordini toccati al prezzo esatto:** gonfierebbe il risultato, la coda davanti non si vede.
- **Usare il motore dei bot:** è fatto per un wallet, un mercato e candele; qui servono due piattaforme e nessun ordine.
  Lo si estenderà quando gli ordini saranno veri.
- **Partire con fondi veri su due piattaforme:** serve un motore a due gambe e il risultato atteso è ancora incerto.
- **Più revisioni al giorno, o finestra di 3 giorni:** nello studio le operazioni quasi raddoppiano e il netto scende.
- **Una strategia a parte per i punti:** cambiano solo due soglie e l'ordine di scelta.
- **dYdX:** il book costa oltre l'1% per 1.000 dollari.

## Limiti della simulazione
- Gli spostamenti di margine sono immediati; dal vero richiedono minuti o ore.
- Non si applicano i lotti minimi: con pochi dollari per gamba le quantità vere sarebbero un po' diverse.
- Le due gambe si aprono insieme; una eseguita e l'altra no non si vede qui.
- Il funding di un'ora è quello letto durante l'ora (il previsto), non il saldo finale. Se manca, si usa il tasso letto
  al passo: le ore stimate si contano nello stato.
- Per aprire una coppia non si spostano fondi da altre piattaforme; se una piattaforma resta senza margine si chiudono
  tutte le sue coppie.
- Il valore dei punti non è stimato: si vede solo quanto costano.

## Conseguenze
- Cinque API pubbliche in più da tenere d'occhio; Pacifica è la più stretta (125 crediti al minuto), quindi una chiamata
  ogni 7 secondi e una revisione che può durare qualche minuto.
- L'elenco delle piattaforme con punti e le commissioni stanno nel codice (`FUNDING_VENUE_TERMS`): si aggiornano a mano.

## Quando rivederla
- Dopo circa quattro settimane di prova: si va avanti solo se il netto supera chiaramente un deposito di USDC.
- Se cambiano le commissioni o finisce un programma di punti.
- Prima di qualunque ordine vero: mandati per piattaforma, ordine composto, chiusura di emergenza di una gamba sola.

## Nota del 2026-12-28: tassi delle monete tenute
Si registravano solo i tassi delle 40 monete più scambiate: una coppia aperta su una moneta uscita dall'elenco (WLFI, dal 26
dicembre) andava avanti con il tasso del momento e, finita la media dei 7 giorni, non si sarebbe più chiusa per la differenza
calata. Ora ogni ora si registrano anche le monete tenute dalle prove e dai piani punti. Le regole non cambiano.
