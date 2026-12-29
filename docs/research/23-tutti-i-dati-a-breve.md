# Ricerca 23 — Tutti i dati utili a breve termine, misurati prima di inventare regole

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** «sei un esperto in bot di trading a breve termine e devi analizzare tutti i parametri validi».
- **Base:** [ricerca 15](15-strategie-su-piu-mercati.md) (a breve termine c'è un piccolo vantaggio, mangiato dai costi) e [ricerca 20](20-strategie-per-mercato-agitato.md).
- **Codice:** `spikes/strategies/src/r23*`.
- **Stato:** finita il 2026-12-29. Ogni giro di regole è stato salvato prima dei suoi risultati (`55e4c65b`, `2733a4c1`); la versione scelta prima di aprire le sette altre monete (`7dcbfc31`).

## In breve
- **Un vantaggio a breve termine c'è, ma regge solo sulle monete grandi.** Un modello ad alberi mette insieme 69 informazioni, entra solo sui segnali forti ed esce quando cambia idea.
- **Netto a operazione:** BTC, ETH e SOL +0,36%; sette monete grandi mai usate per allenarlo +0,16%; 39 blocchi di monete piccole −0,02% senza stop e −0,04% con lo stop.
- **L'ultima prova è bocciata,** quindi per le regole scritte prima non si propone un bot nel Lab. Provarlo in paper solo su BTC, ETH e SOL sarebbe un'eccezione, da decidere con l'utente.
- **Lo stop non aiuta:** la strategia compra i cali, e lo stop chiude prima del rimbalzo. Senza, la perdita peggiore su BTC, ETH e SOL è del 30%.
- **Il book aiuta:** a parità di giorni migliora il risultato in tutti e due i periodi.
- **Nel 2026 la previsione si sta spegnendo:** nel secondo semestre è quasi zero (aggiunta in fondo).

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

## Risultati

### Passo 1: cosa anticipa il prezzo
90 misure vive su 276 (per caso: circa zero). Quasi tutte dicono la stessa cosa: dopo un movimento brusco di pochi minuti il prezzo torna un po' indietro. Il guadagno di ognuna da sola è di 1 – 2 punti base a 15 minuti e 1 ora, meno dei costi.
A 24 ore la più grande è il rapporto long/short di tutti i conti (quando quasi tutti sono long il prezzo tende a scendere), ma il t è 2,6 e la soglia era 4.

### Primo giro: non passa niente
| Modello ad alberi, 1 ora | Operazioni | Prima dei costi | Dopo i costi |
|---|---:|---:|---:|
| A mercato | 10.702 | +12,2 punti base | −2,6 |
| Con ordine limite | 67.803 | −2,0 | −5,5 |

Anche a 4 e 24 ore, e con il modello lineare, nessuna versione arriva a tre condizioni su cinque. Gli ordini limite vengono eseguiti soprattutto quando il prezzo va contro.

### Secondo giro
Versione scelta sul 2022 – 2024 fra 32: previsione a 1 ora, segnale almeno 1,5 volte i costi, uscita quando la previsione cambia segno. Una posizione dura di solito 2 – 3 ore.

| Dove | Operazioni | Vinte | Netto a operazione | t | In utile |
|---|---:|---:|---:|---:|---|
| BTC, ETH, SOL 2022 – 2024 (dove è stata scelta) | 1.719 | 58% | +0,35% | 4,42 | 3 anni su 3 |
| BTC, ETH, SOL 2025 – 2026 | 313 | 68% | +0,37% | 2,34 | 2 su 2, 3 monete su 3 |
| Sette altre monete 2022 – 2026 | 4.654 | 54% | +0,16% | 2,82 | 5 anni su 5, 7 monete su 7 |

| Tentativo di romperla (netto a operazione) | BTC, ETH, SOL | Sette altre |
|---|---:|---:|
| Com'è | +0,36% | +0,16% |
| 5 minuti di ritardo | +0,29% | +0,11% |
| 15 minuti di ritardo | +0,27% | +0,09% |
| Costi una volta e mezza | +0,28% | +0,08% |
| Costi doppi | +0,21% | −0,01% |
| Senza i 20 giorni migliori | +0,21% | +0,01% |
| Prezzo peggiorato di un terzo della candela | +0,09% | −0,15% |

- **Quanto rende:** con un terzo del capitale per moneta (BTC, ETH, SOL) e senza leva circa il 49% l'anno, discesa peggiore 17,9%. Con un settimo per moneta (le altre) circa il 22%, discesa peggiore 15,2%. È un conto senza reinvestire, non una promessa.
- **Le informazioni nuove servono:** con soli prezzo, oscillazioni e calendario il netto scende da +0,36% a +0,23%.
- **Non è l'uscita a creare il guadagno:** le stesse previsioni spostate a caso nel tempo rendono 0,00% prima dei costi (60 prove, da −0,07% a +0,08%); quelle vere +0,50%.
- **Niente dati dal futuro:** nascondendo tutto ciò che segue un istante, nessuna informazione cambia.

## Terzo giro: quattro controlli (regole scritte il 2026-12-29, prima di eseguirli)
Confermati dall'utente. La strategia resta quella scelta: previsione a 1 ora, segnale 1,5 volte i costi, uscita quando la previsione cambia segno.

1. **Stop.** Sei stop: 4, 6, 8 e 12 volte l'oscillazione usuale di un'ora, oppure 5% e 10%. Si esce al prezzo dello stop, o all'apertura se il prezzo lo salta, più 10 punti base. Dopo uno stop si rientra solo quando la previsione è cambiata di segno.
   Si sceglie su BTC, ETH e SOL 2022 – 2024: fra gli stop che tengono almeno l'80% del guadagno totale, quello con la discesa peggiore più piccola. Passa se nel 2025 – 2026 e sulle sette monete resta in utile anche a costi una volta e mezza.
2. **Costi veri.** Su 36 operazioni estratte a caso (12 per moneta) si leggono gli scambi uno per uno di Binance e si calcola il prezzo pagato entrando e uscendo 20 secondi dopo la chiusura della candela. In più: i prezzi di Hyperliquid contro
   quelli di Binance nelle ore agitate, e il book di Hyperliquid di oggi per ordini da 1.000 e 10.000 dollari. Passa se il costo medio per lato, commissione di Hyperliquid compresa (4,5 punti base), è entro 1,5 volte quello usato.
3. **Book.** Il modello con il book, allenato dal 2023, contro lo stesso modello senza book sugli stessi giorni, dal 2024. Si adotta solo se il guadagno totale è maggiore sia nel 2024 sia nel 2025 – 2026.
4. **Ultime monete.** Per ogni anno dal 2022 al 2026, 8 monete estratte a caso fra il 41º e il 70º posto per scambi, che abbiano spot, posizioni e premio su Binance: 40 blocchi moneta-anno. Si provano una volta sola, con lo stop scelto al punto 1.
   Passa con t almeno 2, in utile a costi una volta e mezza, e almeno il 60% dei blocchi in utile.

**Il bot con soldi finti si propone se passano i punti 1, 2 e 4.** Se manca solo il 4, la strategia vale al massimo per BTC, ETH e SOL, e va detto.

### Risultati dei quattro controlli
| Controllo | Esito |
|---|---|
| 1. Stop | passa appena |
| 2. Costi veri | non passa sul campione previsto, passa su uno tre volte più grande |
| 3. Book | passa, si adotta |
| 4. Ultime monete | **non passa** |

**1. Stop** (BTC, ETH e SOL 2022 – 2024, un terzo del capitale per moneta):

| Stop | Netto a operazione | Guadagno totale | Discesa peggiore |
|---|---:|---:|---:|
| Nessuno | +0,35% | 202% | 17,9% |
| 5% | +0,19% | 111% | 54,8% |
| 10% | +0,31% | 178% | 30,3% |
| 4 oscillazioni | +0,25% | 145% | 43,2% |
| 6 oscillazioni | +0,30% | 171% | 26,7% |
| 8 oscillazioni | +0,28% | 160% | 33,8% |
| **12 oscillazioni (scelto)** | +0,33% | 187% | 16,8% |

Con lo stop scelto, a costi una volta e mezza restano +0,18% su BTC, ETH e SOL nel 2025 – 2026 e +0,002% sulle sette monete. Per limitare le perdite serve una posizione più piccola, non uno stop più stretto.

**2. Costi veri.** Prezzo pagato per 10.000 dollari 20 secondi dopo la candela, più 4,5 punti base di commissione, per lato. Limite 10,8; usati finora 7,2.
- Campione previsto, 36 operazioni: 11,3 ± 2,5. Non passa.
- Altre 72 operazioni, aggiunte dopo aver visto il primo risultato: 6,9 ± 1,1. Insieme, 105 operazioni diverse: 8,2 ± 1,1, sotto il limite.
- Hyperliquid e Binance si muovono insieme anche nel 5% di ore più agitate: la distanza cambia di 1,2 – 1,3 punti base. Per 10.000 dollari il book di Hyperliquid costava in quel momento, calmo, da 0,2 a 0,9 punti base.

**3. Book** (stessi giorni, modelli allenati dal 2023): guadagno totale 38,5% contro 33,3% nel 2024, 39,2% contro 18,6% nel 2025 – 2026. Il primo confronto dava due modelli identici perché le tabelle erano state create prima dei dati del
book: rifatte. Il modello allenato dal 2021 senza book fa ancora meglio nel 2024 (53,8%) e uguale dopo (38,9%). Unire le due cose non è stato provato.

**4. Ultime monete.** 39 blocchi moneta-anno invece di 40: per il 2023 solo 7 monete avevano tutti i dati.

| | Operazioni | Vinte | Netto | Costi una volta e mezza | t | Blocchi in utile |
|---|---:|---:|---:|---:|---:|---:|
| Con lo stop (la versione in prova) | 12.301 | 50% | −0,04% | −0,13% | −0,98 | 17 su 39 |
| Senza stop | 12.301 | 50% | −0,02% | −0,10% | −0,37 | 16 su 39 |

Prima dei costi il guadagno cala con la dimensione della moneta: +0,50% su BTC, ETH e SOL, +0,33% sulle sette grandi, +0,14% sulle piccole. Il modello è stato allenato solo sulle prime tre.

## Aggiunta del 2026-12-29: quanto durerebbe una prova, e la previsione che si spegne
Conto fatto per il piano della prova con soldi finti (`r23_length.py`), sulle stesse previsioni e con lo stop scelto. Non cambia nessuna regola, ma è una lettura fatta dopo i risultati.

**Quanto la previsione a 1 ora segue il movimento vero** (0 = per niente; media delle monete, errore calcolato per settimane):

| Semestre | BTC, ETH, SOL | Sette altre |
|---|---:|---:|
| 2022, primo – secondo | 0,043 – 0,048 | 0,031 – 0,038 |
| 2023 | 0,045 – 0,029 | 0,025 – −0,007 |
| 2024 | 0,045 – 0,045 | 0,020 – 0,019 |
| 2025 | 0,050 – 0,036 | 0,025 – 0,023 |
| 2026 | 0,023 – **0,011** | 0,017 – **0,001** |

L'errore è circa 0,01: nel secondo semestre del 2026 (fino a novembre) non si distingue da zero. Il modello viene riallenato ogni trimestre, quindi non è un modello invecchiato.

**Le operazioni sono poche:** nei quattro trimestri del 2026 sono 44, 19, 5 e 20. Insieme hanno reso +6,1% del capitale, con il primo trimestre a −4,1%.

**Una prova con soldi finti non basterebbe a decidere.** Pescando a caso le settimane del 2025 – 2026, dopo 12 mesi un vantaggio vero chiude in perdita 16 volte su 100; senza alcun vantaggio si chiude in utile 51 volte su 100.
La previsione si misura invece su ogni quarto d'ora, anche quando non si opera, e dice qualcosa in pochi mesi.

## Limiti
- La versione è la migliore di 32 e l'idea del secondo giro è nata guardando il primo. Le prove fuori dalla scelta la confermano, ma sulle altre monete il margine è piccolo.
- **Entra nei momenti più agitati.** I costi misurati sono su Binance; il book di Hyperliquid in quei momenti non è mai stato visto, e si può vedere solo dal vivo.
- **Senza stop:** DOGE a fine ottobre 2022, short, −37%; il 10 ottobre 2025 tra −16% e −18%.
- Le occasioni calano: su BTC, ETH e SOL 88 operazioni nel 2026 fino a novembre, contro 1.147 nel 2022.
- I dati sono di Binance; i bot operano su Hyperliquid.
