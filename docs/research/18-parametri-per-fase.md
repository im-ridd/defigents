# Ricerca 18 — Parametri migliori, scelti per mercato calmo e per mercato agitato

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** le strategie già provate avevano i parametri giusti? Si possono trovare timeframe, indicatori e numeri migliori tenendo conto della
  fase di mercato?
- **Base:** [ricerca 17](17-fasi-di-mercato.md). I parametri dei due bot erano stati scelti sul solo 2024 – 2025 e senza guardare la fase.
- **Codice:** `spikes/strategies/src/r18*`, solo dati già sul computer.
- **Stato:** finita il 2026-12-28. Le regole sono state fissate e salvate prima dei risultati (commit `7a6c829c`).

## In breve
- **Nessuna versione nuova passa.** Per regola restano i parametri di oggi.
- **I parametri di oggi non erano sbagliati.** A mercato calmo Breakout e Support & resistance guadagnano con quasi tutti i numeri provati, da 1 ora in su. Non c'è un numero magico.
- **Il filtro "mercato calmo" conta più dei numeri:** a 1 ora migliora il guadagno per operazione in almeno il 99% delle versioni di Breakout e Support & resistance, in tutti e due i periodi.
- **A mercato agitato i rimbalzi non funzionano** nemmeno cambiando i numeri: conviene stare fermi.
- **Sotto i 30 minuti i costi vincono** con tutte e tre le strategie del mercato calmo.
- **Consiglio:** Agents 12 con i parametri di oggi più il filtro.

## Regole fissate prima dei risultati
**Già visto:** con i parametri di oggi Breakout guadagna a mercato calmo in tutti gli anni; una rottura 55/20 senza stop va meglio a 1 ora e a 4 ore. I prezzi dal 2020 sono già
stati usati tutti: un risultato buono vale una prova nel Lab, non soldi veri.

### Fase
Rapporto fra l'oscillazione di BTC a 30 giorni e la mediana dei suoi 3 anni precedenti, noto alla chiusura del giorno prima. **Calmo** sotto una soglia, **agitato** sopra. Sui mercati
tradizionali vale l'oscillazione del mercato stesso.

### Cosa si prova
BTC, ETH e SOL, 2020 – 2026-12-22, candele da **15m, 30m, 1h, 2h, 4h e 1g**. Finestre in candele. Ogni posizione rischia l'1% del capitale fino allo stop, tre volte il capitale al massimo, una
per moneta. Si decide alla chiusura e si esegue all'apertura dopo; gli stop scattano dentro la candela. Costi per lato 0,065% (SOL 0,085%), metà in più sugli stop, più il funding vero.

| Famiglia | Fase | Cosa cambia | Versioni per timeframe |
|---|---|---|---:|
| **Breakout** | calmo | massimo o minimo di 20, 30, 45, 72, 110, 165, 250 candele; uscita a 1/6, 1/3, 2/3 di quella finestra; stop 1,5, 2, 3, 4 ATR; trailing 4, 6, 9 ATR o nessuno; con o senza trend | 672 |
| **Support & resistance** | calmo | svolte a 10, 20, 40 candele; uscita a 24, 48, 96; stop e trailing come sopra; con o senza trend | 288 |
| **Trend** | calmo | incrocio di medie 10/30, 16/64, 20/50, 50/200; stop e trailing come sopra; con o senza trend | 128 |
| **Bollinger** | agitato | media a 20 o 50; 1,5, 2, 2,5, 3 deviazioni; RSI 14 nessuno, 35, 30, 25; stop 2, 3, 5 ATR; con, contro o senza trend | 288 |
| **RSI veloce** | agitato | RSI 2, 4, 7; soglia 5, 10, 15, 20; uscita sulla media a 5, 10, 20; stop 2, 3, 5 ATR; con, contro o senza trend | 324 |
| **Comprare i minimi** | agitato | nuovo minimo (o massimo) di 5, 10, 20, 50 candele; uscita sulla media a 5, 10, 20; stop 2, 3, 5 ATR; con, contro o senza trend | 108 |

Il trend è la media esponenziale a 75 candele da 4 ore; per 4h e 1g la media a 50 giorni. Ogni versione gira senza filtro e con soglia 0,8, 1 e 1,2: circa 43.000 prove.

### Come si sceglie
1. **Solo sul 2020 – 2023.** Per ogni versione il t dei guadagni settimanali delle tre monete insieme, tolti i costi.
2. **La zona, non il picco:** il punteggio di una versione è la media fra il suo t e quelli delle vicine (un passo in su o in giù su ogni numero, soglia compresa). Contano solo le
   versioni con almeno 100 operazioni (40 a 1 giorno) e con almeno l'80% delle vicine in utile a costi doppi.
3. Di ogni famiglia passa alla verifica **una sola versione**, quella con la zona migliore fra tutti i timeframe.

### Quando passa
1. **2024 – 2026, mai usati per scegliere:** in utile anche con costi doppi, t almeno 2.
2. In utile in almeno 5 anni su 7.
3. **27 altre monete** fra le più scambiate: in utile dopo i costi.
4. **11 mercati tradizionali** (S&P 500, Nasdaq, DAX, FTSE, Nikkei, oro, argento, petrolio, tre cambi): in utile almeno senza costi, in media.
5. **Fortuna:** la sua zona batte la migliore trovata dallo stesso metodo in 19 su 20 storie finte (le stesse candele, ognuna girata a caso in su o in giù).
6. Per Breakout, Support & resistance e Trend: **meglio dei parametri di oggi con lo stesso filtro** (soglia 1), sia nel 2024 – 2026 sia sulle altre monete. Il confronto sul 2024 – 2025 è
   a favore di oggi, perché i suoi parametri vengono da lì.

Se passa, sostituisce i parametri di oggi nel piano Agents 12. Se non passa, restano quelli di oggi.

**Controprova:** la stessa scelta fatta sul 2024 – 2026 e verificata sul 2020 – 2023. Se le due scelte cadono in zone lontane, la scelta non è stabile.

## Risultati
43.392 prove. Guadagni in percentuale del capitale, dopo costi e funding, salvo dove è scritto. "t" misura quanto un risultato si distingue dal caso: sotto 2 il caso resta possibile.

### Le versioni scelte sul 2020 – 2023
| Famiglia | Versione scelta | t 2020 – 23 | t 2024 – 26 | Per operazione 2024 – 26 | A costi doppi | Anni in utile | Esito |
|---|---|---:|---:|---:|---:|---:|---|
| Breakout | 1h, finestra 110, uscita 1/3, stop 2, trailing 6, con trend, soglia 1 | 3,22 | 1,60 | +0,352% | +0,244% | 7 su 7 | no: t sotto 2 |
| Support & resistance | 1h, svolte a 10, uscita 96, stop 2, senza trailing, con trend, soglia 1,2 | 2,88 | 1,59 | +0,328% | +0,222% | 6 su 7 | no: t sotto 2 |
| Trend | 2h, medie 20/50, stop 2, trailing 6, con trend, soglia 1,2 | 3,21 | 1,36 | +0,305% | +0,227% | 6 su 7 | no: t sotto 2 |
| Bollinger | 2h, media 50, 2 deviazioni, RSI 35, stop 5, con trend, soglia 0,8 | 1,95 | −0,17 | −0,017% | −0,040% | 6 su 7 | no |
| RSI veloce | 1g, RSI 2 sotto 20, uscita 20, stop 2, con trend, soglia 1 | 1,98 | 0,95 | +0,061% | +0,049% | 6 su 7 | no |
| Comprare i minimi | 1g, minimo a 5, uscita 20, stop 2, con trend, soglia 0,8 | 2,10 | −0,14 | −0,014% | −0,029% | 6 su 7 | no |

La soglia t 2 su tre anni è severa: a 1 ora nemmeno i parametri di oggi con il filtro ci arrivano (Breakout 1,70, Support & resistance 1,24).

### Scelte nuove contro parametri di oggi
Guadagno medio per operazione. "Oggi" usa il filtro con soglia 1. Per Trend "oggi" è la versione 20/50 a 4h, stop 2,5, trailing 3.

| | BTC, ETH, SOL 2024 – 26: nuova / oggi | 27 altre monete, tutti gli anni: nuova / oggi | 11 mercati tradizionali senza costi: nuova / oggi |
|---|---:|---:|---:|
| Breakout | +0,352% / +0,332% | +0,127% / +0,098% | +0,113% / +0,106% |
| Support & resistance | +0,328% / +0,185% | +0,259% / +0,143% | +0,033% / +0,067% |
| Trend | +0,305% / +0,258% | +0,244% / +0,084% | +0,095% / +0,093% |

- **Breakout:** stessa cosa. Nel 2024 – 26 la nuova guadagna meno in totale (53% contro 61%), perché opera meno.
- **Support & resistance:** la nuova è migliore sulle monete, ma la differenza può essere caso (t 0,3 sulle tre monete, 0,8 sulle altre) e sui mercati tradizionali è peggiore.
- **Trend:** sulle altre monete batte quella di oggi (t 2,3), sulle tre monete no (t 1,0). È l'indizio più interessante, non una prova: è uno fra molti confronti.
- **Sui mercati tradizionali tutte e tre perdono dopo i costi**, con i parametri nuovi. Con quelli di oggi solo Trend è circa in pari.

### Quanto vale il filtro, quanto valgono i numeri
Guadagno per operazione della versione mediana: operazioni aperte a mercato calmo / tutte le altre (soglia 1). Fra parentesi le versioni in cui il calmo va meglio.

| | Breakout 2020 – 23 | Breakout 2024 – 26 | Support & resistance 2020 – 23 | Support & resistance 2024 – 26 |
|---|---:|---:|---:|---:|
| 15m | −0,009 / −0,049 (93%) | −0,022 / −0,051 (93%) | −0,026 / −0,038 (66%) | −0,039 / −0,055 (79%) |
| 30m | +0,037 / −0,037 (100%) | +0,023 / −0,049 (98%) | +0,004 / −0,034 (100%) | −0,010 / −0,043 (100%) |
| 1h | +0,083 / −0,029 (99%) | +0,062 / −0,060 (100%) | +0,032 / −0,028 (100%) | +0,012 / −0,048 (100%) |
| 2h | +0,145 / −0,008 (98%) | +0,100 / −0,081 (100%) | +0,075 / −0,017 (100%) | +0,039 / −0,058 (100%) |
| 4h | +0,210 / +0,043 (87%) | +0,103 / −0,064 (93%) | +0,111 / +0,006 (99%) | +0,068 / −0,030 (93%) |
| 1g | +0,451 / +0,364 (31%) | +0,262 / −0,093 (99%) | +0,079 / −0,021 (65%) | +0,177 / +0,030 (85%) |

Le versioni si somigliano molto fra loro: "99%" non vale come centinaia di prove indipendenti. Dice che il filtro non dipende da un numero preciso. I prezzi sono gli stessi
della ricerca 17, quindi non è una conferma nuova.

### Controprova
Scegliendo sul 2024 – 2026 escono numeri diversi: Breakout con finestra 30, stop 4 e soglia 0,8 (nel 2020 – 23 t 1,62); Support & resistance a 2h con svolte a 20 e uscita 96, senza
trailing (t 1,83); Trend 20/50 a 4h, stop 3, trailing 9 (t 1,57). Funzionano tutte anche nell'altro periodo, ma meno. Per Breakout la scelta non è stabile. Per Support & resistance torna due
volte l'uscita lenta senza trailing.

### Cosa non è stato fatto
- **Storie finte (condizione 5):** non eseguite, perché nessuna versione ha superato la condizione 1. Quindi non è misurato quanta fortuna ci sia nelle zone scelte.
- **La caduta massima** delle versioni nuove non è stata confrontata con quella di oggi.
- Il simulatore è una copia veloce del motore dell'app: contro il motore ritrova almeno il 98% delle operazioni di Breakout (guadagni simili, correlazione 0,93 – 0,98; Support & resistance
  0,86 – 0,92).
- Tutti i prezzi dal 2020 sono ormai già visti: la prova vera è solo sui prezzi futuri, nel Lab.
