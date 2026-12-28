# Ricerca 23 — Tutti i dati utili a breve termine, misurati prima di inventare regole

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** «sei un esperto in bot di trading a breve termine e devi analizzare tutti i parametri validi».
- **Base:** [ricerca 15](15-strategie-su-piu-mercati.md) (a breve termine c'è un piccolo vantaggio, mangiato dai costi) e [ricerca 20](20-strategie-per-mercato-agitato.md).
- **Codice:** `spikes/strategies/src/r23*`.
- **Stato:** in corso. Le regole qui sotto sono fissate prima di guardare un solo risultato.

## Cosa cambia rispetto alle ricerche di prima
Finora si inventava una regola e la si provava. Qui si parte dalle informazioni: per ognuna si misura quanto anticipa il prezzo e per quanto tempo, e la si confronta con i costi. Il bot arriva dopo, e usa solo quello che serve.

## Regole fissate prima dei risultati
**Mercati e periodo:** perp di BTC, ETH e SOL su Binance, dal 2021 a novembre 2026, candele da 5 minuti, una decisione ogni 15 minuti.

**Informazioni (tutte note al momento della decisione):**

| Famiglia | Cosa si misura | Novità |
|---|---|---|
| Prezzo | movimenti da 5 minuti a 7 giorni, posto nel range, distanza da medie e dal prezzo medio pesato (VWAP), RSI, forma delle candele | in parte già usate |
| Agitazione | oscillazioni di 1 ora, 1 giorno e 30 giorni a confronto | già usata |
| Scambi | volume, numero e dimensione degli scambi, acquisti contro vendite a mercato, sul perp e sullo spot | lo spot è nuovo |
| Perp | premio sul prezzo dell'indice, funding, open interest | in parte già usate |
| Posizioni degli altri | rapporto long/short di tutti i conti e dei conti più grandi | **nuovo** |
| Book | ordini in attesa sotto e sopra il prezzo entro 1%, 2% e 5% (dal 2023) | **nuovo** |
| Altre monete | cosa hanno appena fatto BTC, ETH e SOL | in parte |
| Calendario | ora, giorno, minuti al funding | in parte |

**Passo 1, la misura:** per ogni informazione e per 15 minuti, 1 ora, 4 ore e 24 ore si calcola quanto l'ordine dei valori segue l'ordine dei movimenti successivi, anno per anno. È «viva» se il t per settimane è almeno 4
(le prove sono circa 200) e il segno è lo stesso in almeno 5 anni su 6 (3 su 4 per il book).

**Passo 2, il modello:** due modelli che mettono insieme tutte le informazioni, uno lineare (ridge) e uno ad alberi (LightGBM), con parametri fissati prima e mai ritoccati. Si riallenano ogni trimestre solo sul passato, con uno stacco
di 2 giorni, e si provano sul trimestre dopo, dal 2022. Il book entra in una versione a parte, provata dal 2024.

**Passo 3, il bot:** si entra quando il movimento previsto supera i costi di andata e ritorno; si esce alla scadenza (1, 4 o 24 ore). Due modi di eseguire:
- **a mercato:** 6,5 punti base per lato su BTC ed ETH, 8,5 su SOL, come nelle altre ricerche;
- **con ordine limite:** 1,5 punti base per lato; l'ordine vale 15 minuti e si considera eseguito solo se il prezzo lo supera di 2 punti base. Se non viene eseguito, si perde l'occasione. L'uscita prova lo stesso per 15 minuti, poi va a mercato.

**Quando passa** (dopo i costi e il funding): t per settimane almeno 3; in utile in almeno 4 anni su 5; in utile con costi una volta e mezza; il 2025 – 2026 in utile da solo; ogni moneta in utile. Chi passa si prova, senza riallenare e senza cambiare niente, su sette
monete che non hanno allenato il modello (XRP, BNB, DOGE, ADA, AVAX, LINK, LTC): serve t almeno 2 e utile su almeno 5 di 7. Solo se passa anche lì si apre, una volta, il gruppo di monete mai guardate (dal 41º al 70º posto per scambi).

**Limiti noti in partenza:** gli eseguiti degli ordini limite sono stimati dalle candele, non dal book vero. I dati sono di Binance, mentre i bot operano su Hyperliquid: i prezzi sono quasi uguali, il book e le posizioni degli altri no.

## Secondo giro: meno operazioni, solo segnali forti (regole scritte dopo aver visto il primo giro a 1 e 4 ore)
Il primo giro non passa: a mercato la previsione vale 8 – 12 punti base prima dei costi, che sono 13 – 17; con gli ordini limite si viene eseguiti soprattutto quando il prezzo va contro. Si cambia solo il modo di usare le stesse
previsioni, senza riallenare niente:
- **quale previsione** (modello ad alberi): 1, 4 o 24 ore, o la media delle tre in proporzione al tempo;
- **quanto deve essere forte:** 1, 1,5, 2 o 3 volte i costi di andata e ritorno;
- **quando si esce:** alla scadenza, oppure quando la previsione cambia segno.

Sono 32 versioni, tutte a mercato. **Se ne sceglie una sola** guardando BTC, ETH e SOL nel 2022 – 2024: il t più alto con almeno 300 operazioni. Poi si guarda, una volta, dove non ha scelto niente:
1. BTC, ETH e SOL nel 2025 – 2026: in utile;
2. le sette altre monete, 2022 – 2026: t almeno 2, in utile con costi una volta e mezza, almeno 5 monete su 7 in utile.
