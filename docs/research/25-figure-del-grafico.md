# Ricerca 25 — Figure del grafico: canali laterali, testa e spalle, cup & handle e altre

- **Data:** 2026-12-29
- **Domanda dell'utente:** quali segnali aggiungere agli avvisi? Canali laterali, cup & handle, testa e spalle, altro?
- **Codice:** `spikes/strategies/src/r25_*.py`, solo dati pubblici già sul computer.
- **Stato:** finita. Una sola definizione per figura, salvata prima dei risultati (`27a008ab`); la conferma su altre monete, con la sua condizione, salvata prima di eseguirla.

## In breve
- **Una sola figura regge: l'uscita da un canale laterale, sulle candele da 4 ore.** Si entra quando il prezzo esce dal canale, nella direzione dell'uscita. È la prima idea a breve che supera la sua conferma, ma di poco.
- **Comprare e vendere dentro il canale perde,** come nella [ricerca 14](14-canali.md).
- **Testa e spalle, cup & handle, doppio minimo, triangoli e divergenze RSI:** non si distinguono in modo affidabile dall'entrare a caso. A 1 ora perdono tutte.

**Esempio:** ETH resta per giorni tra 3.000 e 3.200. Una candela da 4 ore chiude a 3.215: long. Se chiude a 2.985: short. Rischiando 10 dollari a operazione, in passato la media è stata di circa 2 dollari a operazione, con metà operazioni in perdita.

## Come si misura
- **Punto di svolta:** il massimo (o il minimo) di 6 candele prima e 6 dopo, quindi noto solo 6 candele più tardi. **Unità:** ATR a 14 candele.
- **Canale laterale:** due massimi e due minimi alternati, i massimi entro 1 ATR fra loro e i minimi pure, alto più di 3 ATR. Si entra alla prima chiusura fuori; vale solo finché il canale è recente.
- **Piano uguale per tutte le figure:** ingresso all'apertura dopo, stop 2 ATR, obiettivo 3 ATR, 72 candele al massimo. Costi 0,13% (BTC, ETH) o 0,17% andata e ritorno.
- **Risultato** in multipli di quanto si rischia: +0,20 vuol dire 2 dollari ogni 10 rischiati. Le figure verso il basso sono le stesse a prezzo capovolto.
- **Monete:** BTC, ETH, SOL, XRP, BNB, DOGE, ADA, AVAX, LINK, LTC, da agosto 2020 a novembre 2026.

## Risultati
| Figura | 1 ora | Operazioni | 4 ore | Operazioni | 4 ore, altre 20 monete |
|---|---:|---:|---:|---:|---:|
| **Uscita dal canale laterale** | −0,09 | 1.368 | **+0,21** (t 2,7) | 344 | **+0,15** (t 2,1) |
| Rimbalzo dentro il canale | −0,15 | 2.115 | −0,09 | 506 | −0,11 |
| Compressione (bande strette, poi uscita) | −0,04 | 10.364 | +0,03 | 2.901 | +0,08 (t 1,8) |
| Doppio minimo o massimo | −0,07 | 1.533 | +0,03 | 391 | −0,05 |
| Testa e spalle | −0,01 | 1.366 | −0,07 | 356 | +0,09 (t 1,3) |
| Cup & handle | −0,08 | 2.160 | −0,01 | 586 | +0,03 |
| Triangolo | −0,09 | 8.732 | −0,04 | 2.287 | −0,06 |
| Divergenza RSI | −0,04 | 1.601 | −0,02 | 389 | +0,07 |
| *Entrare a caso* | −0,09 | | −0,03 | | −0,02 |

**La conferma dell'uscita dal canale.** Condizione scritta prima: in utile sulle altre monete in tutte e due le metà, con t almeno 2. Superata: +0,25 prima del 2024, +0,08 dopo.

| Tentativo di romperla | Prime dieci | Altre venti |
|---|---:|---:|
| Com'è | +0,21 | +0,15 |
| Ingresso 4 ore dopo | +0,14 | +0,07 |
| Costi doppi | +0,17 | +0,12 |

**Terzo controllo, le venti monete più scambiate mai guardate prima** (2026-12-29, per scegliere la lista dell'app): +0,13 su 387 operazioni, t 1,7, 15 monete su 20 in utile e tutte e due le metà positive. Va nella stessa direzione, ma da solo non basterebbe.

- **Sei varianti vicine** (punti di svolta di 4 o 8 candele, canale più o meno preciso o alto): tutte in utile, da +0,13 a +0,23.
- **Quanto spesso:** dal 2024 circa 4 al mese sulle prime dieci monete, 8 sulle altre venti. Dura di solito uno o due giorni. Lo stop è di solito al 4 – 6% dal prezzo.

## Limiti
- **Rende soprattutto verso il basso:** short +0,36 e +0,33, long +0,08 e −0,01. Una parte può venire dalle altcoin in discesa, perché anche gli short a caso sulle altre venti fanno +0,09.
- È la migliore di 16 prove, e la conferma passa di poco. Dal 2024 sulle altre monete resta poco (+0,08).
- Non si conta il funding. Le altre venti sono monete scelte per ricerche passate, non a caso.
- **Su indici, oro, petrolio e valute non funziona** (−0,04): vale solo per le crypto.
- Fino a 12 perdite di fila sulle altre venti monete.
- Le altre figure sono state provate con una definizione sola: un'altra potrebbe andare meglio, ma cercarla vorrebbe dire scegliere la migliore per caso.
