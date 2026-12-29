# Agents 14 — Avvisi di trading, decide l'utente — piano breve

- **Stato:** confermato dall'utente il 2026-12-29. **14-1 in produzione** dal 2026-12-29 alle 13:35 UTC ([ADR 0064](../adr/0064-avvisi-di-trading.md)); **14-2 in produzione** dallo stesso giorno alle 14:37 UTC; **14-3 in produzione** dalle 16:03 UTC; il prossimo è 14-4.
- **Chiesto dall'utente:** un avviso che propone un'operazione con i dati a favore e contro; poi guarda il grafico e decide a mano.
- **Base:** ricerche [14](../research/14-canali.md), [16](../research/16-rimbalzi-dopo-movimenti-bruschi.md), [17](../research/17-fasi-di-mercato.md), [20](../research/20-strategie-per-mercato-agitato.md) e [25](../research/25-figure-del-grafico.md).
- **Obiettivo:** sapere se la scelta dell'utente migliora i segnali. Ogni avviso si registra con com'è finito, preso o saltato.
- **Fuori da questa fase:** ordini automatici, altri utenti. [Agents 11](fase-agents-11.md) (Smart moves) resta in cantiere.

## I segnali
| Segnale | Candele | Monete | Quanti al mese | In passato | Decisione |
|---|---|---|---:|---|---|
| **Uscita da un canale laterale** | 4 ore | 30 | circa 12 | +2 $ ogni 10 rischiati sulle dieci grandi, +1,5 sulle altre | **subito** |
| **Breakout a Bitcoin calmo** | 1 ora | BTC, ETH, SOL | circa 37, zero a Bitcoin agitato | 3 vinte su 10, ma le vinte rendono il triplo | **subito** |
| **Trend lento (Ichimoku)** | 1 giorno | le dieci grandi | pochi | già in prova nel Lab | dopo, 14-4 |
| **Rimbalzo dopo un crollo** | 5 minuti | BTC, ETH, SOL | circa 3 | 9 vinte su 10, ma una perdita ne cancella molte | dopo, solo da guardare |
| Rimbalzi dentro il canale, testa e spalle, cup & handle, doppi minimi, triangoli, divergenze | | | | come entrare a caso, o peggio | no |

**Perché il rimbalzo è solo da guardare:** nella ricerca 20, sulle altre monete, entrando 5 minuti dopo il guadagno quasi sparisce. Chi riceve un avviso sul telefono arriva quasi sempre dopo.

## Che cosa vede l'utente
In inglese nell'app e su Telegram. Per esempio:

> **ETH broke out of its range · short idea**
> Range 3,000 – 3,200, held for 6 days. Closed at 2,985.
> For: volume above usual · Bitcoin is falling too
> Against: Bitcoin is agitated
> In the past: 344 similar cases, half won, +2 on average for every 10 risked
> Stop 3,105 · Target 2,805 · Valid for 4 hours

1. Il messaggio apre la pagina dell'avviso: grafico con il canale disegnato, stop e obiettivo.
2. L'utente sceglie **I'd take it** o **Pass**. Dopo 4 ore, o se il prezzo si è già allontanato troppo, l'avviso scade e vale come non visto.
3. In fondo, il registro: presi, saltati e non visti, con com'è finito ognuno.

**I "For" e "Against" sono informazioni, non un voto:** nessuno ha ancora dimostrato di migliorare il segnale.

## Regole
- **Il risultato si calcola uguale per tutti,** con il piano scritto nell'avviso e i costi, anche se l'utente chiude prima o non apre niente.
- **La scelta si salva prima di sapere com'è finita** e non si cambia più.
- **Verdetto:** a 100 avvisi risolti solo un'indicazione; a 200, con almeno 60 presi e 60 saltati, si confrontano i due gruppi. Se i presi non vanno meglio, la scelta non aggiunge niente e si dice.
- **Un segnale si toglie** se dopo 100 casi è in perdita dopo i costi.
- Al massimo 5 messaggi al giorno; gli altri restano nella pagina. Categoria Telegram propria, che si spegne da sola.
- Le regole dei segnali sono congelate: sono quelle della ricerca.

## Blocchi
1. **14-1, i segnali.** ADR. Le due regole in `packages/strategies`, senza rete; un lavoro alla chiusura delle candele; il registro con gli esiti. **Prova:** gli stessi segnali della ricerca, uno per uno, sulle stesse candele.
2. **14-2, avviso e pagina.** Telegram, pagina nel Lab con grafico, scelta e registro. Telefono (390 px) e PC. **Da qui si comincia a usarlo, senza soldi.**
3. **14-3, l'ordine già compilato.** Il pulsante apre il modulo di oggi con moneta, lato, stop, obiettivo e importo calcolato su quanto si vuole rischiare. L'utente sceglie il DEX e conferma con la passkey. Il signer non cambia.
4. **14-4, altri segnali.** Trend lento e rimbalzo dopo un crollo.

## 14-1, com'è andata
- **I segnali dell'app sono quelli della ricerca:** 1.217 su 1.217 per il canale; 916 su 916 e 1.829 su 1.840 per i due breakout.
- **Le 30 monete del canale:** le dieci della ricerca più le venti più scambiate su Hyperliquid fra quelle controllate. Scelte per volume, non per risultato.
- **Sulle venti monete più scambiate non ancora viste** il canale resta in utile (+0,13), ma con meno certezza (t 1,7).
- **Gli ultimi 14 giorni rifatti con il lavoro vero:** 13 avvisi, tutti finiti, 7 in utile e 6 in perdita: +4 volte quanto rischiato su uno. Sei erano long dello stesso giorno, il 17 dicembre. Due settimane non provano niente.

## 14-2, com'è andata
- **Pagina:** Agents → Lab → *Trade ideas*. Elenco, registro e un avviso alla volta con grafico, stop, obiettivo, a favore e contro.
- **Troppo lontano** vuol dire mezzo stop: con lo stop al 4%, la scelta si chiude quando il prezzo si è mosso del 2% dall'ingresso.
- **Provata** con gli avvisi veri delle ultime tre settimane, su telefono (390 px) e PC, senza database e con scelte finte.
- **Da vedere in produzione:** il primo messaggio su Telegram e la prima scelta dell'utente.

## 14-3, com'è andata
- **Dopo *I'd take it*** compare *Trade it for real*: exchange, rischio in dollari e il modulo d'ordine già compilato. Si conferma con la passkey.
- **Gli exchange che non hanno quella moneta** finiscono in fondo, con il motivo. Compaiono solo i conti con il trading acceso.
- **Provata** su telefono e PC con l'avviso vero su MORPHO e un exchange finto: l'ordine che parte ha lato, quantità, stop, obiettivo e ora di chiusura del piano.
- **Da vedere in produzione:** il primo ordine vero, piccolo, se l'utente vuole farlo.

## Rischi
- **I segnali hanno un vantaggio piccolo o incerto.** Il canale ha superato la conferma di poco e rende soprattutto verso il basso.
- **Avvisi continui spingono a operare troppo:** per questo il tetto e il registro dei saltati.
- **Finché Bitcoin resta agitato arrivano solo i canali,** circa 12 al mese: per 200 avvisi servirebbe più di un anno. A Bitcoin calmo bastano 4 – 5 mesi.
- Lo stop è spesso al 4 – 6% dal prezzo: l'importo va calcolato dal rischio, non scelto a occhio.
