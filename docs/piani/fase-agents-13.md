# Agents 13 — Il modello a 69 dati — piano breve

- **Stato:** il 13-1, il diario sul PC, è confermato dall'utente il 2026-12-29 e iniziato lo stesso giorno. Il bot (13-2) non è costruito e aspetta la decisione.
- **Base:** [ricerca 23](../research/23-tutti-i-dati-a-breve.md). L'ultima prova, sulle monete piccole, è bocciata: per le regole scritte prima, un bot non si propone. Provarlo su BTC, ETH e SOL è un'eccezione.
- **Obiettivo:** sapere se la previsione funziona ancora, spendendo il meno possibile. Il bot si costruisce solo dopo.
- **Fuori da questa fase:** soldi veri, altre monete, ritocchi al modello.

## Perché non partire subito dal bot
- **La previsione si sta spegnendo.** Fino al 2025 valeva circa 0,045 (0 = tirare a caso). Nel primo semestre del 2026 è scesa a 0,023, nel secondo a 0,011, con un errore di 0,010.
- **Opera poco.** 88 operazioni da gennaio a novembre 2026 su tre monete, 5 in tutto un trimestre.
- **Dopo un anno non si saprebbe.** Senza alcun vantaggio il bot chiuderebbe in utile circa una volta su due; con il vantaggio del 2025 – 2026 chiuderebbe in perdita una volta su sei.

## Blocchi
1. **13-1, il diario della previsione, sul PC.** Il modello e le regole si congelano. All'inizio di ogni mese si scaricano i dati pubblici del mese finito e si confronta ogni previsione con quello che è successo.
   Sono circa 8.700 confronti al mese invece di una decina di operazioni. L'app non si tocca. Il primo mese è dicembre 2026, che il modello non ha mai visto.
2. **La decisione, a inizio luglio 2027,** su dicembre – giugno. Il bot si costruisce solo se valgono tutte e tre:
   - previsione media sulle tre monete almeno 0,02;
   - almeno il doppio del suo errore;
   - operazioni simulate in utile dopo i costi.

   Se a inizio aprile 2027 la previsione è a zero o sotto, ci si ferma prima.
3. **13-2, il bot in paper, solo se passa.** Una prova a sé nel Lab, come Crowded coins, con un ADR suo.

## Il diario
`spikes/strategies/src/r23_diary.py <primo giorno> <ultimo giorno>`. Rifà ogni volta anche novembre: le previsioni devono essere uguali a quelle salvate dalla ricerca.

| Mese | Previsioni | Quanto ci prende | Operazioni simulate | Vinte | Sul capitale |
|---|---:|---:|---:|---:|---:|
| Novembre 2026 (già nella ricerca) | 8.640 | 0,025 ± 0,018 | 17 | 11 | +4,1% |
| 1 – 28 dicembre 2026, **mai visto** | 8.055 | 0,026 ± 0,023 | 24 | 13 | **−7,6%** |

- **Dicembre, da solo, non decide:** la previsione è come nel primo semestre del 2026 e non si distingue da zero.
- **La perdita viene quasi tutta dalla sera del 4 dicembre:** il modello ha comprato il calo di SOL e di BTC e i due stop hanno perso l'11% e il 12% della posizione. È il difetto già visto nella ricerca: tante vincite
  piccole e poche perdite grandi.
- Cancella il +6,1% fatto da gennaio a novembre.

## Come sarebbe il bot (13-2)
| | Regola |
|---|---|
| Monete | BTC, ETH, SOL, un terzo del capitale ciascuna, senza leva |
| Quando decide | ogni 15 minuti |
| Entra | se il movimento previsto a 1 ora supera 1,5 volte i costi di andata e ritorno |
| Esce | quando la previsione cambia segno, di solito dopo 2 – 3 ore |
| Stop | 12 volte l'oscillazione usuale di un'ora, quello scelto dalla ricerca |
| Modello | riallenato ogni trimestre sul PC, con gli stessi parametri, e caricato come le prove dell'Eye test |

- **Esempio con 900 USDC:** 300 per moneta. ETH scende di colpo e il modello prevede +0,30% nella prossima ora. I costi di andata e ritorno sono 0,13%, una volta e mezza fa 0,195%: compra 300 USDC di ETH e chiude quando la previsione diventa negativa.
- **I dati ci sono, gratis e senza chiavi:** candele, premio, open interest e rapporti long/short di Binance, provati il 2026-12-29 dal PC. Dal server restano da provare.
- **Il book resta fuori:** dal vivo si vede solo fino a circa 0,25% dal prezzo, mentre la ricerca usava l'1 – 5%. Il modello a 69 dati è quello senza book.

## Rischi
- Il modello è la versione migliore di 32, ed entra nei momenti più agitati, quando il book di Hyperliquid non è mai stato misurato.
- Lo stop non ferma i salti: la perdita peggiore su BTC, ETH e SOL è stata del 31% della posizione.
- Il diario non prova l'esecuzione degli ordini: quella si vede solo con il bot.
