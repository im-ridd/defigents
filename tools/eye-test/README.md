# Eye test: la prova dell'occhio

Una pagina che gira solo su questo PC. Mostra grafici veri del passato **senza dire moneta né data**: si decide compra, vendi o passo, con stop e
obiettivo, e si vede subito com'è andata. Serve a sapere se una persona riconosce buone operazioni meglio del caso, e in quali situazioni.
Nasce dalla [ricerca 16](../../docs/research/16-rimbalzi-dopo-movimenti-bruschi.md). Niente soldi, chiavi o collegamenti con l'app.

## Usarla
Doppio clic su `start.cmd`: si apre http://localhost:4310. Per chiudere si chiude la finestra nera. Ci si può fermare quando si vuole: si riparte
dalla stessa domanda.

- **Due grafici dello stesso momento**, ognuno da 5 minuti a 1 giorno. Rotella per lo zoom, trascinare per scorrere, un clic per disegnare un supporto.
- **Long** o **Short**, poi si trascinano stop e obiettivo. *Limit order* aspetta un prezzo migliore fino a 12 ore.
- **Non sai ancora?** Si può far passare il tempo, fino a 12 ore, e decidere dopo.
- Un'operazione dura al massimo 48 ore. Serve almeno un motivo. **Una risposta non si cambia.**
- Il risultato è in **R**: 1 R è quanto si era pronti a perdere.

## Condizioni per passare, scritte prima della prima risposta
Si leggono **una volta sola, dopo l'ultima domanda** (200). Tutte e cinque:
1. almeno 80 operazioni eseguite;
2. media sopra zero, e almeno 2 volte la sua incertezza (t);
3. ancora sopra zero con costi doppi;
4. meglio del 95% delle stesse operazioni messe su domande a caso;
5. ancora sopra zero senza le 3 operazioni migliori.

Le tabelle per motivo, verso e momento servono a farsi idee, **non sono prove**: con pochi casi una riga bella esce anche a chi risponde a caso
(provato: 155 operazioni a caso danno 0,00 R in media, ma +0,35 R su uno dei motivi).

## Come sono fatti i conti
- Candele da 5 minuti di 30 monete, 2021 – 2026, fra le più scambiate di ogni anno e comprese quelle crollate: quelle delle ricerche 15 e 16.
- Costi per lato: 0,065% su BTC ed ETH, 0,085% sulle altre a mercato; 0,015% per ordini limite e obiettivi. Il funding non c'è.
- Stop e obiettivo nella stessa candela: vale lo stop. Un prezzo che salta lo stop paga il salto. Un ordine limite vale solo se il prezzo lo supera.
- Le domande di una prova non si sovrappongono mai nel tempo, su nessuna moneta.
- Confronto con una regola semplice: sempre contro (o sempre con) le ultime 4 ore, con lo stop e l'obiettivo abituali di chi risponde.
- **Limite:** chi segue i grafici da anni può riconoscere un momento famoso anche senza nome e data.

## Provare un'altra strategia
Una prova è un file in `decks/`: titolo, domanda, momenti da cercare, durata, motivi da offrire, regola di confronto. Si copia un file, si cambia
`id` e `seed`, poi `npm run build-decks` e si ricarica la pagina.

Tipi di momento già pronti (`moments`, mescolati secondo `share`):

| `kind` | Quando | Numero da scegliere |
|---|---|---|
| `any` | un momento qualunque | – |
| `sharp-move` | il movimento di 4 candele supera tante volte il normale | `times` |
| `stretched-rsi` | RSI sotto una soglia, o sopra 100 meno quella soglia | `below` |
| `breakout` | chiusura fuori dai massimi o minimi delle ultime candele | `candles` |

Per un tipo nuovo: una variante e il suo caso in `src/domain/moments.ts`, il nome in `src/domain/deck.ts`. Una prova che ha già risposte non si può
cambiare: serve un `id` nuovo.

## Struttura
Fuori dal workspace e senza dipendenze; Node 24 esegue il TypeScript così com'è.
- `src/domain`: candele, indicatori, momenti, operazioni, verdetto. Logica pura, senza file né rete.
- `src/data`: file di candele, prove, risposte. `src/app`: i casi d'uso. `src/server.ts`: la porta locale. `web`: la pagina.
- `data/` (non in git): candele, domande estratte e risposte (`answers/*.jsonl`, solo aggiunte).

Comandi, da questa cartella: `npm run import` (copia le candele da `spikes/strategies/output`), `npm run build-decks`, `npm start`, `npm test`.
Dalla radice: `npx tsc -p tools/eye-test` e `npx eslint tools/eye-test`.
