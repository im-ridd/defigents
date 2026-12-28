# Ricerca 16: rimbalzi dopo i movimenti bruschi (2026-12-28)

## In breve
**Bocciata.** Comprare dopo un crollo (o vendere dopo un'impennata) vicino a una media mobile, con l'RSI estremo, perde su tutti i timeframe
provati, **anche senza commissioni**. Su BTC, ETH e SOL nessuna delle 52 versioni guadagna. Le medie mobili vicine non migliorano il risultato.

**Esempio:** con 1.000 dollari a operazione, la versione a 1 ora avrebbe fatto 437 operazioni in sette anni, chiuse in media a −4,3 dollari
l'una: circa −1.890 dollari in tutto. Senza costi sarebbero stati circa −1.270.

## Risultati della versione principale
BTC, ETH e SOL, 2020 – 2026-12-22. Guadagno medio per operazione, in percento del valore della posizione.

| Timeframe | Operazioni | Vinte | Costi veri | Costi doppi | Senza costi | t | 2020–23 | 2024–26 |
|---|---|---|---|---|---|---|---|---|
| 5m | 6.756 | 47% | −0,17 | −0,31 | −0,02 | −12,86 | −0,16 | −0,17 |
| 15m | 2.223 | 44% | −0,22 | −0,37 | −0,08 | −5,97 | −0,20 | −0,26 |
| **1h (decide)** | 437 | 45% | **−0,43** | −0,57 | −0,29 | −3,34 | −0,69 | −0,11 |
| 4h | 73 | 38% | −1,14 | −1,28 | −0,99 | −1,97 | −1,44 | −0,61 |

La versione a 1 ora passa **una condizione su sette**, il numero di operazioni. Su 200 serie di entrate in momenti a caso, con le stesse
uscite, tutte hanno fatto meglio, e lo stesso vale per gli altri timeframe.

**Conferma** sulle monete più scambiate di ogni anno (2020–2026, comprese BTC, ETH e SOL): 15m −0,18 su 6.275 operazioni; 1h −0,31 su 1.262;
4h −0,62 su 234. Una sola versione su 39 è positiva (4h, zona stretta: +0,17 su 128 operazioni, t 0,29): è caso.

## Che cosa conta (1h, BTC, ETH e SOL, costi veri)
| Condizioni | Operazioni | Guadagno medio | Senza costi |
|---|---|---|---|
| Solo movimento brusco | 3.343 | −0,30 | −0,15 |
| Brusco e RSI estremo | 1.985 | −0,43 | −0,29 |
| Brusco, RSI e media vicina | 437 | −0,43 | −0,29 |
| Brusco, RSI, **lontano** dalle medie | 1.647 | −0,43 | −0,29 |
| RSI e media vicina, discesa anche lenta | 1.517 | −0,24 | −0,10 |

- **RSI estremo dopo un movimento brusco:** peggiora il risultato, perché più spesso il movimento continua.
- **Media mobile:** vicina o lontana, è uguale.
- **Uscite:** la meno peggio è tenere 24 candele senza stop né obiettivo (−0,13), ma non guadagna e lascia la perdita senza limite.
- **Il contrario** (seguire il movimento) non è stato provato come strategia. Dal 2024 la versione
  a 1 ora, senza costi, è vicina a zero: quindi nemmeno il contrario avrebbe reso.

## Casi come la notte del 28 dicembre 2026
BTC è sceso da 50.469 a 47.616 (−5,7%) in 14 ore, con RSI a 1 ora a 24,7 e il prezzo vicino alla media a 200 ore. Casi simili dal 2020
(solo acquisti, RSI sotto 30, media vicina, 1h): 272 operazioni su BTC, **43% vinte, −0,39% in media**, −0,25% senza costi. ETH: 279, −0,28%.
SOL: 212, −0,06%. Tenendo 24 ore: BTC −0,56%, ETH −0,01%, SOL +0,58% (183 operazioni, t 1,55: non si distingue dal caso, e non era tra
le regole fissate). Questi tagli sono stati guardati dopo.

## Controlli e limiti
- **Prezzi a caso** (candele di BTC con direzione sorteggiata): senza costi −0,02% su 1.512 operazioni a 1 ora, t −0,40: circa zero.
- **Rimbalzo finto:** la regola lo trova, +0,77% a operazione a 1 ora dopo i costi. Se ci fosse un rimbalzo regolare lo vedrebbe.
- **Futuro:** tagliando i dati a metà i segnali non cambiano.
- Prezzi già usati per altre ricerche: conta poco, perché l'esito è negativo.
- Nei crolli lo scarto di prezzo è più alto del normale; qui è quello normale, quindi la realtà sarebbe un po' peggio.
- Provata una regola meccanica, non l'occhio di chi guarda il grafico, il book o le notizie.
- Script: `spikes/strategies/src/r16_bounce.py`.

## Regole fissate prima di vedere i risultati

**Idea dell'utente:** dopo un movimento brusco su un timeframe breve, con il prezzo vicino a una media mobile e l'RSI
basso o alto, aprire contro il movimento per prendere il rimbalzo.

**Cosa cambia rispetto alle prove già bocciate** (rientro dopo un movimento estremo, ricerca 07; rimbalzo sul supporto, 08;
rientri L, M, N e S, 10; Bollinger con RSI, 15): le tre condizioni insieme. L'informazione nuova è la zona delle medie mobili.

**Dati:** perp di BTC, ETH e SOL su Binance, candele da 5 minuti, dal 2020 (SOL da settembre) al 2026-12-22. Sono già stati
guardati per altre idee: un risultato buono qui basterebbe per il Lab, non per i soldi veri. Conferma: le monete più scambiate
di ogni anno (ricerca 15), con candele da 15 minuti.

**Versione principale (1h):**
- **brusco:** la variazione delle ultime 4 candele supera 2,5 volte la sua oscillazione tipica dei 30 giorni prima;
- **RSI(14)** sotto 30 dopo una discesa, sopra 70 dopo una salita;
- **zona:** prezzo entro un quinto dell'escursione media giornaliera (ATR 14 giorni) da almeno una fra: media a 200 del
  timeframe, medie a 50, 100 e 200 a 4 ore, medie a 50, 100 e 200 giorni;
- **entrata** contro il movimento all'apertura della candela dopo; **obiettivo:** metà del movimento recuperata;
  **stop:** alla stessa distanza dall'altra parte; **tempo massimo:** 24 candele. Una posizione alla volta per moneta;
- se stop e obiettivo cadono nella stessa candela da 5 minuti vale lo stop; se il prezzo salta lo stop si esce all'apertura.

**Timeframe:** 5m, 15m, 1h, 4h. **Vicine, su ogni timeframe:** movimento oltre 3,5; RSI 20/80; zona larga la metà; uscita sulla media
a 20 candele; senza stop né obiettivo, 24 candele; entrata solo dopo una candela che chiude nel verso del rimbalzo; solo nel verso
della media a 200 giorni. **Per capire cosa conta:** solo il movimento brusco; movimento e RSI; movimento e RSI
lontano dalle medie.

**Aggiunta prima di aprire i dati veri** (visti solo i controlli su prezzi finti e il grafico di BTC del 28 dicembre): il calo di quella notte,
−5,6% in 14 ore, è troppo lento per la condizione «brusco» in 4 candele. Due versioni in più, senza quella condizione: **RSI e zona**,
e **solo RSI**. Il movimento da recuperare a metà è quello dal massimo (o minimo) delle ultime 24 candele.
In tutto 52 versioni.

**Costi:** 6,5 punti base per lato su BTC ed ETH, 8,5 sulle altre, più il funding. Sempre anche doppi e a zero.

**Per passare, la versione principale deve avere tutte e sette:** almeno 100 operazioni; guadagno medio positivo con t sopra 2 (le
operazioni dello stesso giorno contano come una); positivo a costi doppi; positivo sia nel 2020–23 sia nel 2024–26; positivo su almeno
2 monete su 3; almeno 5 vicine su 7 positive; meglio del 95% di entrate in momenti a caso con le stesse uscite.
Un'altra versione scelta dopo deve superare t 3,3 (52 prove). La zona delle medie serve solo se fa meglio di «lontano dalle medie».

**Controlli:** su prezzi a caso il guadagno senza costi deve essere circa zero; su un prezzo finto che rimbalza davvero la regola deve guadagnare.
