# Ricerca 17 — Fasi di mercato: capire in che fase siamo e accendere le strategie adatte

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** nessuna strategia va bene tutto l'anno. Si può capire la fase di mercato e accendere le strategie di conseguenza? Usare
  anche indici e azioni, perché dal 2020 è poco, e considerare il ciclo di 4 anni di Bitcoin.
- **Codice:** `spikes/strategies/src/r17_*.py`, solo dati gratuiti e pubblici, usati solo sul computer dell'utente.
- **Stato:** conclusa il 2026-12-28. Le [regole](#regole-fissate-prima-dei-risultati) sono state salvate prima dei risultati (commit 2a225aa4).

## In breve
1. **Cambiare strategia secondo la fase non passa.** Né sulla borsa dal 1936, né su Bitcoin dal 2015, né fra le strategie che abbiamo. Un trend semplice, solo
   al rialzo e sempre attivo, fa uguale o meglio.
2. **Spegnere il Breakout quando il mercato è agitato invece funziona.** È l'unica cosa solida trovata: +0,32% a operazione nei periodi calmi, −0,18% in quelli
   agitati, e si ritrova su dati mai usati per cercarla. Merita una prova nel Lab, non soldi veri.
3. **Rialzo e ribasso si riconoscono tardi.** Nelle grandi discese di Bitcoin, quando la regola dice «ribasso» l'80% della caduta è già passato.
4. **Il ciclo di 4 anni di Bitcoin si vede** (2014, 2018, 2022 e 2026 in forte perdita), ma sono quattro casi, e il trend evitava già quasi tutto senza
   guardare il calendario.

**Un esempio.** Breakout su BTC, ETH e SOL, un terzo del capitale a testa, 1% di rischio a operazione, senza reinvestire, da aprile 2020 a dicembre 2026: sempre acceso rende l'11,7%
l'anno con una discesa peggiore del 21,5%; se entra solo quando BTC è calmo, il 17,1% con una discesa dell'11,8%.

## Risultati

### Blocco 1: si riconoscono in tempo?
| | Borsa USA, 1926 – 2026 | Altri 12 indici | Bitcoin, 2010 – 2026 |
|---|---:|---:|---:|
| Ribassi visti (almeno 10 giorni) | 77 | 390 | 17 |
| Segnali di fase F1 che durano meno di 10 giorni | 47–63% | 52–68% | 45–56% |
| Segnali F2 (calmo, agitato) che durano meno di 10 giorni | 42–50% | 49–53% | 37–39% |
| Grandi discese | 14 | 79 | 7 |
| Quanta discesa era già avvenuta al segnale «ribasso» | 44% | 46% | **80%** |
| Quanto era già risalito dal minimo al segnale «rialzo» | 23% | 26% | **60%** |

Sono valori mediani. L'agitazione si riconosce meglio della direzione perché tende a durare: dopo giorni mossi ne vengono altri mossi.

### Blocco 2: le strategie già provate, fase per fase
58 strategie per 13 fasi, 754 coppie. Superano le prime tre condizioni 25 coppie con le date vere, contro 14,3 in media con quelle finte: qualcosa c'è, ma più di metà è
fortuna. Superano anche i 99 calendari finti su 100 in nove, e **sei su nove riguardano l'agitazione da sola**:

| Strategia | Accesa solo quando | Sharpe sempre accesa | Sharpe solo lì |
|---|---|---:|---:|
| **Bot Breakout** | **calmo** | 0,92 | **1,36** |
| Rottura con open interest in salita (B8) | calmo | 0,39 | 0,78 |
| Rottura con acquisti a mercato (B7) | calmo | 0,20 | 0,67 |
| Rimbalzo degli indici azionari (C) | calmo | 0,91 | 1,15 |
| Comprare i minimi (N) | agitato | 0,21 | 0,83 |
| Funding e open interest per prevedere BTC (R) | agitato | −0,58 | 0,49 |
| Rientro nelle fasi laterali (M) | agitato e sotto la media | −0,40 | 0,53 |
| Giorno contro notte (O) | agitato e sotto la media | 0,61 | 0,87 |
| Cash and carry (H) | rialzo | 0,96 | 1,58 |

Il disegno ha senso: **le rotture partono dalla calma; nell'agitazione il prezzo torna indietro.** Per i bot dell'app i costi doppi non erano salvati in
questa tabella: quelli di Breakout sono qui sotto.

### Il filtro sul Breakout: le prove per smentirlo
Decise dopo aver visto il blocco 2. Operazioni del motore vero dell'app; si entra solo se il giorno prima BTC era calmo, e chi è già dentro esce con le sue regole.

| | Calmo | Agitato |
|---|---:|---:|
| Breakout, a operazione | **+0,318%** (1.086, t 3,7) | **−0,181%** (606, t −2,3) |
| Costi doppi | +0,220% (t 2,6) | −0,247% (t −3,2) |
| BTC · ETH · SOL | +0,28 · +0,29 · +0,39% | −0,13 · −0,18 · −0,23% |
| Long · short | +0,40 · +0,22% | −0,02 · −0,35% |
| Anni in utile, 2020 – 2026 | 7 su 7 | 3 su 7 |
| Support & resistance, a operazione | +0,168% (t 2,6) | −0,134% (t −2,3) |
| Trend following, a operazione | +0,185% (t 1,6) | +0,097% (t 0,8) |

- **Altre definizioni di calmo:** 24 (oscillazione da 10 a 90 giorni, confronto da 1 a 4 anni), tutte nello stesso verso.
- **Calendari finti:** il divario ne batte 1.000 su 1.000. Con 2, 4 e 8 giorni di ritardo si riduce ma resta (+0,34, +0,30 e +0,29% contro −0,22, −0,15 e −0,13%).
- **Rifatto da zero** con un altro programma e i soli prezzi del perp: +0,38% contro −0,31% (parte un anno dopo).

**Dove l'idea non era mai stata guardata:**

| | Calmo, all'anno | Agitato, all'anno | Nel verso giusto | Calendari finti battuti |
|---|---:|---:|---|---:|
| 27 altre monete più scambiate | +12,8% (t 1,6) | −24,4% (t −2,7) | 19 su 25 | 99,9% |
| 102 monete piccole, mai state un perp | −8,0% | −36,7% | 61 su 78 | 99,8% |
| 11 mercati tradizionali, stessa regola oraria | — | — | 9 su 11 (no S&P 500 e DAX) | — |
| 12 indici, rottura 55/20 a 1 giorno, dal 1965 | — | — | 10 su 12 | 99,3% |
| Bitcoin 2011 – 2019, rottura 55/20 a 1 giorno | Sharpe 2,47 | Sharpe 0,70 | sì | 98,0% |
| Borsa USA dal 1926, rottura 55/20 a 1 giorno | — | — | **no** | 38,7% |

**Su quali timeframe** (chiesto dall'utente dopo i risultati). Rottura 55/20 della ricerca 15 su BTC, ETH e SOL, 2020 – 2026, all'anno con i costi. Non è il bot: non ha
stop, e la quantità cambia con l'oscillazione.

| | 5m | 15m | 30m | 1h | 4h | 1g |
|---|---:|---:|---:|---:|---:|---:|
| Calmo | −75,6% | −5,7% | +14,4% (t 1,7) | +22,4% (t 2,5) | **+27,9% (t 3,3)** | +10,1% (t 1,3) |
| Agitato | −77,2% | −33,5% | −29,2% | −25,4% | −8,6% | +11,5% (t 1,1) |

I due bot decidono a 1 ora, con il trend a 4 ore; il filtro si calcola una volta al giorno. Il filtro serve da 15 minuti a 4 ore; sotto i 30 minuti i costi si mangiano tutto, a
1 giorno non cambia niente. Metà delle operazioni di Breakout dura meno di 22 ore.

Il filtro evita perdite, non crea guadagni: sulle altre monete il Breakout calmo resta debole, e **non va allargato oltre BTC, ETH e SOL**.

### Blocco 3: il cambio di strategia
Sharpe della scelta fatta ogni anno guardando solo il passato (in grassetto il migliore della colonna):

| | Borsa, 1936 – 2026 | Bitcoin, 2015 – 2026 | Le quattro dell'app, 2022 – 2026 | 52 già provate, 2022 – 2026 |
|---|---:|---:|---:|---:|
| Trend solo long, sempre | **0,92** | **1,35** | — | — |
| Tutte insieme | 0,81 | 1,20 | 0,96 | −0,53 |
| La migliore finora, sempre | 0,89 | **1,35** | 0,55 | −0,39 |
| Cambio per direzione (F1) | 0,79 | 1,19 | 0,46 | 0,16 |
| Cambio per agitazione (F2) | 0,91 | 1,25 | **1,06** | **0,89** |
| Cambio per tutte e due (F3) | 0,85 | 1,17 | 0,66 | 0,35 |
| Cambio per anno del ciclo (F4) | 0,84 | 1,31 | 0,13 | 0,27 |

- **F2 ci va vicino, ma non passa.** Con le quattro dell'app batte il 99,3% dei calendari finti, ma con un giorno di ritardo scende a 0,82, sotto «tutte insieme». Con le 52
  batte il 98,0% e con un giorno di ritardo crolla a 0,19.
- **Bitcoin che impara dagli indici:** F4 fa 1,37 contro 1,35 e batte il 99,0% dei finti, ma la differenza è minima e per le regole il ciclo non può passare.
- In borsa prima del 1975 i numeri del trend sono gonfiati: l'indice comprende azioni poco scambiate, e con un giorno di ritardo il trend long e short passa da 0,81 a 0,53.

### Il ciclo di 4 anni
| Anno del ciclo | Bitcoin | Borsa USA dal 1926, sopra il tasso |
|---|---|---:|
| 1 (2013, 2017, 2021, 2025) | +5.286%, +1.337%, +60%, −6% | +7,6% |
| **2 (2014, 2018, 2022, 2026)** | **−56%, −74%, −64%, −45%** | +3,4% |
| 3 (2015, 2019, 2023) | +34%, +94%, +155% | **+15,0%** |
| 4 (2012, 2016, 2020, 2024) | +187%, +126%, +305%, +121% | +8,7% |

- Fra 20 cicli da 2 a 6 anni, tenere Bitcoin saltando un anno ogni 4 è il migliore (Sharpe 1,73; il secondo 1,40). Tenerlo sempre fa 1,19, il trend solo long 1,85.
- Il trend, senza calendario, in quegli anni ha perso il 4, 13, 5 e 0%. Aggiungere il ciclo lo porta da 1,85 a 1,95: poco, e su quattro casi noti a tutti.
- Il 2027 sarebbe l'anno 3, finora sempre positivo. È una curiosità, non un segnale.

## Consiglio
1. **Provare nel Lab** Breakout e Support & resistance con il filtro «entra solo se BTC è calmo», accanto alle versioni di oggi, che non cambiano. Serve un blocco nuovo nelle
   condizioni delle strategie e un ADR.
2. **Non costruire un cambio automatico di strategia:** tenerne accese alcune diverse è più semplice e regge meglio.
3. **Non usare rialzo, ribasso o ciclo di 4 anni** come interruttore.

Al 2026-12-22 BTC è **agitato da 38 giorni** (oscillazione 88% annua, di solito 43%) e in ribasso: con il filtro oggi i due bot non aprirebbero niente.

## Quanto fidarsi
- **I prezzi dal 2020 erano già visti,** e Breakout era stato scelto anche su quelli: in futuro il guadagno sarà probabilmente più piccolo. La parte più solida è il
  divario fra calmo e agitato.
- BTC, ETH e SOL si muovono insieme, quindi le 1.692 operazioni valgono meno di quanto sembra e i t sono un po' alti. Anche gli indici si somigliano.
- Per confermarlo nel Lab servono circa 500 operazioni divise fra calmo e agitato: per Breakout su tre monete circa due anni, meno contando anche Support & resistance.
- Lo spegnimento non conta i limiti di perdita del bot: con meno operazioni si attiverebbero in momenti un po' diversi.
- Indici senza dividendi né costo del denaro; la borsa USA è invece al netto del tasso.
- **Aggiunte alle regole dopo i risultati:** il blocco sul Breakout, i mercati mai guardati e il gruppo «quattro dell'app» (era la prova veloce iniziale).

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
