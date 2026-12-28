# Ricerca 17 — Fasi di mercato: capire in che fase siamo e accendere le strategie adatte

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** nessuna strategia va bene tutto l'anno. Si può capire la fase di mercato e accendere le strategie di conseguenza? Usare
  anche indici e azioni, perché dal 2020 è poco, e considerare il ciclo di 4 anni di Bitcoin.
- **Codice:** `spikes/strategies/src/r17_*.py`, solo dati gratuiti e pubblici, usati solo sul computer dell'utente.
- **Stato:** in corso. Le regole qui sotto sono fissate prima dei risultati.

## Regole fissate prima dei risultati
Già visto prima di scriverle: una prova veloce del 2026-12-28 con la sola divisione F1 sulle strategie salvate dal 2020 (cambiare +5,5% l'anno,
tenere accese le quattro +5,9%). La storia di Bitcoin la conoscono tutti: sul suo ciclo questa prova non è alla cieca.

### Dati
| Cosa | Periodo | Fonte |
|---|---|---|
| Borsa USA, tutto il mercato, sopra il tasso del giorno | 1926 – ottobre 2026 | libreria di Kenneth French |
| Nasdaq, FTSE, DAX, Nikkei, Hang Seng, CAC, Australia, Canada, Shanghai, India, Corea, Singapore, senza dividendi | dal 1965–1997 al 2026 | Yahoo |
| 49 settori USA; forza e rientro fra azioni | 1926 – ottobre 2026 | libreria di Kenneth French |
| Bitcoin | 2010 – 2026 | Coin Metrics, poi il perp di Binance |
| Strategie già provate, giorno per giorno | 2020 – 2026 | ricerche 10, 14, 15, 16 e bot dell'app |

### Le quattro divisioni in fasi
Tutte usano solo prezzi noti alla chiusura in cui si decide.
- **F1 direzione:** rialzo se prezzo e media a 50 giorni stanno sopra la media a 200, ribasso se sotto, altrimenti laterale (quella dell'app).
- **F2 agitazione:** agitato se l'oscillazione degli ultimi 30 giorni supera la mediana dei suoi ultimi 3 anni, altrimenti calmo.
- **F3 insieme:** prezzo sopra o sotto la media a 200, per calmo o agitato: quattro fasi.
- **F4 ciclo di 4 anni:** l'anno di calendario dentro il ciclo (1 = 2021 e 2025, 2 = 2022 e 2026, 3 = 2023, 4 = 2024). È il ciclo di Bitcoin e, per
  le azioni, quello delle elezioni USA.

### Blocco 1: si riconoscono in tempo?
Quante volte ogni fase si è vista (periodi di almeno 10 giorni), quanto dura, quante volte cambia per meno di 10 giorni e, nelle grandi discese (20%
sugli indici, 50% su Bitcoin), quanta parte era già avvenuta quando F1 ha detto «ribasso».

### Blocco 2: le strategie già provate, fase per fase (2020 – 2026)
Le 26 idee della ricerca 10, i tre bot, Ichimoku, i canali, le versioni principali della ricerca 15 sulle monete e le cinque regole dei rimbalzi, con le
fasi di BTC. Ogni coppia «strategia accesa solo in quella fase» passa se:
1. ha uno Sharpe più alto della stessa strategia sempre accesa, anche con costi doppi, e la discesa peggiore, a parità di oscillazione, non è più grande;
2. guadagna sia nel 2020–2023 sia nel 2024–2026;
3. la fase si è vista almeno 8 volte e il guadagno resta senza i 3 periodi migliori;
4. batte almeno 99 calendari finti su 100: le date delle fasi spostate in avanti di un tratto a caso. 99 e non 95 perché le coppie sono molte.

Ogni accensione e ogni spegnimento costano lo 0,085% del capitale. Si conta anche **quante coppie passano con i calendari finti**: se con le date vere ne
passano altrettante, è fortuna.

### Blocco 3: il cambio di strategia
**Storia lunga.** Sette scelte per mercato, a fine giornata: comprare e tenere; trend (segni a 20, 60, 120 giorni); trend solo long; rottura 55/20; RSI(2) sotto
5 sopra la media a 200; rientro (Bollinger 20/2 con RSI 14 sotto 30 o sopra 70, fino alla media); niente. Quantità come nella ricerca 15: min(3, 20% /
oscillazione a 30 giorni), ritoccata oltre il 25%. Costi per lato 0,02% sugli indici, 0,065% su Bitcoin; ai long su Bitcoin anche il 10% annuo prima del
2020 e il funding vero dopo.

**La scelta.** Ogni 1° gennaio, per ogni fase, la strategia con lo Sharpe più alto nei giorni passati di quella fase (almeno 250, altrimenti la migliore in
assoluto); niente se sono tutte negative. Gli indici imparano dal passato di tutti gli indici, dopo 10 anni di storia; Bitcoin dal suo, dal 2015, e in una seconda
prova **solo da quello degli indici**.

**I confronti,** a parità di oscillazione (10% annuo): la migliore del passato senza guardare le fasi; tutte insieme in parti uguali; comprare e tenere.

**Passa se:** Sharpe sopra tutti e tre i confronti, anche con costi doppi; discesa peggiore non più grande di quella di «tutte insieme»; in utile in ognuna delle due
metà del periodo; e meglio di 99 calendari finti su 100, rifacendo ogni volta anche la scelta. Con un giorno di ritardo nell'esecuzione deve restare sopra
«tutte insieme».

**Strategie salvate, 2020 – 2026:** la stessa scelta dal 2022, con F1–F4, fra le strategie del blocco 2.

**Ciclo di 4 anni:** su Bitcoin i cicli sono quattro, meno degli 8 richiesti: **non può passare**, qualunque sia il risultato. Si guarda se aggiunge qualcosa al
trend, se altri cicli da 2 a 6 anni sembrano altrettanto buoni, e se sulle azioni, dove i cicli sono 25, si vede qualcosa.
