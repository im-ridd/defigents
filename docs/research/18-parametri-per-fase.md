# Ricerca 18 — Parametri migliori, scelti per mercato calmo e per mercato agitato

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** le strategie già provate avevano i parametri giusti? Si possono trovare timeframe, indicatori e numeri migliori tenendo conto della
  fase di mercato?
- **Base:** [ricerca 17](17-fasi-di-mercato.md). I parametri dei due bot erano stati scelti sul solo 2024 – 2025 e senza guardare la fase.
- **Codice:** `spikes/strategies/src/r18*`, solo dati già sul computer.
- **Stato:** in corso. Le regole qui sotto sono fissate prima dei risultati.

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
