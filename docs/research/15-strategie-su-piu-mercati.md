# Ricerca 15 — Strategie su più timeframe, più monete e mercati tradizionali

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** quali strategie reggono, su quale timeframe e su quali monete? Il problema è il mercato crypto? L'AI può
  aiutare a crearne?
- **Codice:** `spikes/strategies/src/r15_*.py`, solo dati gratuiti e pubblici, usati solo sul computer dell'utente.
- **Stato:** conclusa il 2026-12-28.

## In breve
**Nessuna idea nuova merita soldi, e nessuna merita un posto nel Lab.** Su 303 versioni provate, otto sono arrivate alla prova finale su prezzi mai
aperti: le sei sulle monete non l'hanno superata, le due sulle azioni l'hanno superata sulla carta ma dal 2018 non battono un'alternativa più semplice.

1. **Quali reggono e su quale timeframe.** Sulle monete il trend si vede solo sulle candele lente: **1 giorno o 1 settimana** (a 4 ore solo
   su BTC, ETH e SOL). A 1 ora e sotto, su quelle tre, un piccolo vantaggio c'è, ma i costi se lo mangiano: a 15 minuti, per ogni dollaro guadagnato dalla regola se ne pagano circa 9 di commissioni.
2. **Il problema è il mercato crypto?** No, è il contrario: le stesse regole su indici, oro e valute vanno **peggio**. Lì quasi nulla guadagna
   nemmeno senza costi, e comprare e tenere l'indice le batte quasi tutte.
3. **L'AI.** Serve a scrivere e provare idee in fretta, non a trovarne di buone: le regole scritte da Claude sembravano ottime sui dati già visti e
   sono finite a zero su quelli nuovi.

**Un esempio.** La stessa regola di trend su BTC, ETH e SOL, 2020 – 2026-12-22, con 1.000 dollari: a 1 giorno (432 operazioni) ne avrebbe resi circa
184 all'anno; a 15 minuti (54.074 operazioni) ne avrebbe **persi** 650 all'anno; senza costi, a 15 minuti, sarebbe stata in guadagno di 120.

## Classifica onesta
«Fiducia» è quanto credo che guadagni ancora in futuro, tolti i costi.

| | Strategia | Cosa farne | Fiducia | Perché |
|---|---|---|---|---|
| 1 | Deposito in USDC (4,4%) | il confronto di base | alta | nessuna strategia di qui lo batte con sicurezza |
| 2 | **Ichimoku su tante monete** (1g), già nel Lab | **lasciarla andare avanti** | medio-bassa | su 102 monete mai viste +8,7% l'anno, ma t 2,33 contro il 2,50 richiesto; il guadagno viene quasi tutto dagli short |
| 3 | Crowded coins (1s), già nel Lab | lasciarla andare avanti | medio-bassa | non riprovata qui; attenzione, la parente B10 è crollata sui dati nuovi |
| 4 | Trend semplice (1g o 1s) sulle monete | non aggiungerla | bassa | +5,6% sui dati nuovi, non passa; si muove all'80% come Ichimoku, quindi non aggiunge niente |
| 5 | I bot di breakout (1h) su BTC, ETH, SOL | lasciarli in prova, **non allargarli ad altre monete** | bassa | +16,4% su queste tre, ma −16,7% l'anno su 102 monete mai viste; con i costi doppi dal 2024 fanno 0,5% |
| 6 | RSI(2) sulle azioni (1g) | non metterla in prova | bassa | supera la prova, ma dal 2018 rende 2,7% l'anno, meno del deposito |
| 7 | Azioni con meno esposizione quando il mercato è agitato (1g) | non è una strategia, è tenere azioni | — | dal 2018 +10,3% l'anno contro +11,2% del semplice tenere |
| 8 | Forza relativa tra monete, con o senza l'effetto di BTC (1s) | **scartare** | nessuna | la più bella nello studio (+27,2%, sette condizioni su sette), −15,4% l'anno sui dati nuovi |
| 9 | Tutto l'intraday, notte, apertura di borsa, ultima mezz'ora, Fed, fine mese, acquisti a mercato, open interest, premio dei perp, S&P che trascina le monete | **scartare** | nessuna | quattro condizioni su sette o meno già nello studio |

**La riga 8 è la lezione della ricerca:** la strategia con i voti migliori di tutte sui dati già visti ha perso il 15% l'anno su quelli nuovi.

## Risultati

### La prova finale (dati aperti una volta, il 2026-12-28 alle 01:41 UTC)
Per passare servono: guadagno sopra zero con t oltre 2,50, due terzi dei mercati (o degli anni) positivi, guadagno anche con i costi doppi; per le monete
anche i soli long meglio del tenere. Il t dice quanto è difficile che sia fortuna: sopra 2,5 è raro per caso.

| Finalista | Mercato e periodo | Timeframe | Operazioni | Costi veri | Costi doppi | Senza costi | Perdita massima | t | Positivi | Esito |
|---|---|---|---|---|---|---|---|---|---|---|
| B10 Forza senza BTC | paniere di monete spot, 2021 – 2026 | 1s | 4.652 ordini | **−15,4%** | −19,6% | −11,0% | 70,8% | −1,50 | 1 anno su 6 | non passa |
| A5 Forza semplice | paniere di monete spot, 2021 – 2026 | 1s | 4.668 ordini | **−15,9%** | −20,1% | −11,4% | 70,7% | −1,34 | 1 anno su 6 | non passa |
| B1 Trend | 102 monete spot, 2020 – 2026-11 | 1g | 4.220 | **+5,6%** | +4,3% | +7,0% | 14,0% | 1,67 | 49 monete su 76 | non passa |
| A4 Ichimoku | 102 monete spot, 2020 – 2026-11 | 1g | 2.197 | **+8,7%** | +7,8% | +9,6% | 12,5% | 2,33 | 53 monete su 76 | non passa, per poco |
| A4 Ichimoku, dieci posti | paniere di monete spot, 2020 – 2026 | 1g | 944 | **+14,8%** | +13,2% | +16,4% | 25,3% | 1,81 | 7 anni su 7 | non passa |
| A2 Breakout | 102 monete spot, 2020 – 2026-11 | 1h | 14.807 | **−16,7%** | −24,8% | −7,7% | 76,9% | −3,98 | 8 monete su 76 | non passa |
| B14 Meno esposizione se agitato | metà mai vista delle azioni, 2000 – 2024 | 1g | sempre dentro | **+14,5%** | +14,3% | +14,7% | 46,0% | 3,44 | 18 anni su 25 | passa |
| A7 RSI(2) | metà mai vista delle azioni, 2000 – 2024 | 1g | 3.842 | **+6,9%** | +5,2% | +8,6% | 18,0% | 4,00 | 20 anni su 24 | passa |

Per confronto, tenere le stesse monete con la stessa regola di quantità: −8,3% l'anno. Tenere le azioni in parti uguali: +11,7%.

- **Nessuna è promossa:** lo Sharpe corretto per le prove fatte doveva superare il 95%; il migliore è 80% (A7), e 58% contando anche le ricerche di prima.
- **Le due azioni, per le regole scritte, sarebbero «da provare nel Lab». Il mio consiglio è no.** La regola guardava tutti i 25 anni e nascondeva
  che il vantaggio è finito. Tolto l'andamento del mercato, RSI(2) lasciava il 4,4% l'anno su tutto il periodo ma solo lo 0,7% dal 2018 (t 0,22);
  B14 dal 2018 −0,5%. RSI(2) usa in media un quarto del capitale: anche mettendo il resto in deposito si arriva a circa il 6%, con cadute del 18%. In più
  l'app non tratta azioni.
- **Ichimoku regge meglio di tutte:** resta positiva togliendo le dieci monete migliori (+6,9%) e con costi quattro volte più alti (+6,1%). Ma i soli long
  rendono il 2,3%, e zero dal 2024: il guadagno viene dagli short, che sullo spot sono teorici. Sui perp si fanno, pagando o incassando il funding, che qui manca.
- **B10** perde partendo da qualunque giorno della settimana, da −12,6% a −21,6% l'anno.

### Il timeframe: la stessa regola di trend (B1) dappertutto
Rendimento annuo con i costi veri, e tra parentesi senza costi.

| Timeframe | BTC, ETH, SOL 2020 – 2026 (studio) | Operazioni | 102 monete mai viste 2020 – 2026 | S&P, oro, euro 2011 – 2023 (studio) | 11 mercati tradizionali mai visti 2011 – 2026 |
|---|---|---|---|---|---|
| 5 minuti | −97% (+5%) | 165.048 | — | −95% (−12%) | −95% (−8%) |
| 15 minuti | −65% (+12%) | 54.074 | — | −62% (−1%) | −63% (−2%) |
| 30 minuti | −35% (+16%) | 26.685 | — | −38% (+1%) | −37% (+3%) |
| 1 ora | −5% (+26%) | 12.245 | −43% (−15%) | −18% (+5%) | −19% (+4%) |
| 4 ore | +14% (+24%) | 2.848 | −5% (+4%) | −6% (+3%) | −7% (+2%) |
| **1 giorno** | **+18% (+23%)** | 432 | **+6% (+7%)** | **0% (+5%)** | **0% (+4%)** |
| 1 settimana | +13% (+16%) | 128 | +9% (+9%) | −4% (+1%) | −1% (+4%) |

**Quanto si paga per ogni dollaro guadagnato,** su BTC, ETH e SOL: 57 dollari a 5 minuti, 9 a 15 minuti, 3,5 a 30 minuti, 1,1 a 1 ora, 0,3 a 4 ore,
0,1 a 1 giorno. Per far tornare i conti a 15 minuti le commissioni dovrebbero scendere a circa un decimo.

La settimana sulle monete mai viste è la riga migliore (+8,8%, t 2,54, 1.512 operazioni), ma non era la versione principale: per le regole si dice e basta.

### Il problema è il mercato crypto?
Le stesse regole principali, rendimento annuo con i costi veri (tra parentesi senza costi). Lo studio tradizionale è S&P 500, oro ed euro/dollaro 2011 – 2023; quello
mai visto è Nasdaq, DAX, FTSE, Nikkei, argento, petrolio, sterlina e yen 2011 – 2026, più i primi tre dal 2024.

| Regola | Timeframe | BTC, ETH, SOL | Tradizionali, studio | Operazioni | Tradizionali mai visti | Mercati positivi |
|---|---|---|---|---|---|---|
| A1 Trend following del Lab | 4h | +3,9% | +0,2% | 556 | −0,7% (+0,3%) | 2 su 11 |
| A2 Breakout a 3 giorni del Lab | 1h | +16,4% | −5,6% | 2.755 | −3,7% (+4,7%) | 4 su 11 |
| A3 Breakout sul livello vicino del Lab | 1h | +13,3% | −8,4% | 4.801 | −9,3% (+5,2%) | 2 su 11 |
| A4 Ichimoku | 1g | +12,9% | −2,9% | 374 | −3,1% (+0,6%) | 3 su 11 |
| A6 Rientro sulla media | 4h | −8,0% | −1,8% | 1.266 | −2,0% (−0,7%) | 1 su 11 |
| A7 RSI(2) | 1g | +1,4% | +0,1% | 107 | +1,3% (+1,9%) | 7 su 11 |
| B1 Trend | 1g | +18,4% | −0,1% | 598 | −0,2% (+4,4%) | 7 su 11 |
| B2 Trend d'accordo | 4h | +12,1% | −3,4% | 1.848 | −2,7% (+2,5%) | 2 su 11 |
| B3 Escursione di ieri | 1h | +4,9% | −9,0% | 6.848 | −6,3% (+6,0%) | 2 su 11 |
| B11 Prima della Fed | 1h | +2,0% | +1,0% | 306 | +0,5% (+1,1%) | 9 su 11 |
| B12 Fine mese | 1g | +0,7% | −2,1% | 465 | −1,4% (+0,6%) | 3 su 11 |
| B14 Sempre long, quantità variabile | 1g | +14,2% | −3,1% | 3 | +0,6% (+7,2%) | 5 su 11 |
| B4 Apertura di borsa (solo indici) | 15m | — | −14,1% | 3.174 | −8,9% (+1,5%) | 0 su 5 |
| B5 Solo di notte (solo indici) | 30m | — | −9,8% | 3.319 | −5,4% (+11,6%) | 1 su 5 |
| B6 Ultima mezz'ora (solo indici) | 30m | — | −13,1% | 3.031 | −9,0% (+0,7%) | 0 su 5 |

- Le strategie famose sull'S&P 500 (notte, apertura, ultima mezz'ora) **esistono sui prezzi e spariscono con i costi:** un'operazione al giorno a 3 punti base andata e
  ritorno costa circa l'8% l'anno, più il finanziamento.
- Sulle azioni la forza relativa e Ichimoku perdono anche senza costi: A5 −7,9% (33.232 ordini, 2000 – 2024), B10 −6,8% (33.121), A4 −3,7% (4.075).
- **BTC, ETH e SOL sono il caso fortunato, non la norma.** Sono le tre che hanno vinto: tutte le regole di trend e breakout rendono meno, o perdono, sulle altre monete.

### Lo studio: chi è arrivato alla prova finale
303 versioni, 124 positive tolti i costi. Condizioni superate su sette, versione principale:

| | Mercato e periodo | Timeframe | Operazioni | Tutto il periodo | Perdita massima | Periodo che conta: veri / doppi / zero costi | Condizioni | Sharpe corretto: questa ricerca / tutte |
|---|---|---|---|---|---|---|---|---|
| B10 | 32 monete, 2020 – 2026 | 1s | 9.087 | +27,2% | 21,4% | 27,5 / 22,5 / 29,4 | 7 | 64% / 36% |
| B14 | azioni, 2000 – 2024 | 1g | sempre dentro | +14,1% | 47,9% | 9,9 / 9,7 / 10,1 | 6 | 71% / 46% |
| B1 | BTC ETH SOL, 2020 – 2026 | 1g | 432 | +18,4% | 18,8% | 11,1 / 9,8 / 13,8 | 6 | 64% / 34% |
| A5 | 32 monete, 2020 – 2026 | 1s | 9.131 | +24,0% | 23,3% | 9,3 / 4,5 / 10,1 | 6 | 39% / 17% |
| A7 | azioni, 2000 – 2024 | 1g | 3.873 | +6,0% | 17,2% | 2,3 / 0,7 / 3,9 | 5 | 80% / 58% |
| A4 | 50 monete, 2020 – 2026 | 1g | 1.492 | +34,2% | 25,6% | 28,4 / 26,3 / 28,4 | 5 | 62% / 34% |
| A4 | BTC ETH SOL, 2020 – 2026 | 1g | 268 | +12,9% | 25,4% | 8,8 / 7,9 / 10,8 | 5 | 27% / 9% |
| A2 | BTC ETH SOL, 2020 – 2026 | 1h | 1.759 | +16,4% | 22,6% | 10,0 / 0,5 / 21,5 | 5 | 23% / 6% |

Le altre idee sulle monete, con quattro condizioni o meno (10 più scambiate dell'anno, 2021 – 2026, tutto il periodo): B2 +3,8% (4.277 operazioni, 4h), B3 −3,7% (13.336, 1h),
B7 +1,6% (5.078, 1h), B9 −1,7% (1.389, 1h), B11 −0,2% (465, 1h), B12 +0,1% (740, 1g), B13 −4,7% (10.333, 1h, fino al 2023), B14 +5,0% (1g); B8 su BTC, ETH e SOL +4,2% (1.335, 1h).
Gli acquisti a mercato e l'open interest non aggiungono niente: la stessa rottura senza filtro rende uguale o di più.

**Probabilità di overfitting** (quante volte la migliore di metà degli anni finisce sotto la metà della classifica nell'altra metà): 10 monete 14%, BTC ETH SOL 36%, paniere di monete
**99%**, tradizionali 0%, S&P 500 6%, azioni 2%. Il numero basso sui tradizionali vuol dire che chi perde continua a perdere, non che qualcosa funzioni. Il 99% del paniere avvisava
già su B10.

**B10 guardata da vicino, prima della prova finale:** batteva il 100% di 60 classifiche a caso, ma dal 2024 rendeva 27,5% se iniziata di lunedì e tra 1,1% e 12,0% negli
altri giorni, 11,9% con un giorno di ritardo, 2,3% senza le dieci monete migliori.

### I confronti

| | Periodo | Rendimento annuo | Perdita massima | Dal 2024 |
|---|---|---|---|---|
| Deposito in USDC | — | 4,4% | — | 4,4% |
| Tenere BTC, ETH e SOL | 2020 – 2026 | +60,1% | 84,6% | −6,6% |
| Tenere le azioni, parti uguali | 2000 – 2024, metà mai vista | +11,7% | 57,1% | +11,2% dal 2018 |
| Gli otto bot del Lab insieme | 2020 – 2026 | +12,1% | 16,0% | +9,9% |
| Crowded coins (Lab) | 2020 – 2026 | +24,0% | 24,7% | +17,8% |
| B15, tutte le regole insieme: BTC ETH SOL | 2020 – 2026 | +5,0% | 5,9% | +1,9% |
| B15: 10 monete più scambiate | 2021 – 2026 | +0,5% | 6,8% | −0,7% |
| B15: tradizionali, studio | 2011 – 2023 | −2,6% | 33,4% | −2,4% dal 2018 |
| B15: tradizionali mai visti | 2011 – 2026 | −6,1% | 63,4% | — |

I numeri del Lab vengono dalle ricerche di prima, su dati già visti: vanno presi con la stessa prudenza di B10. Mettere insieme tutte le regole senza scegliere non basta.

## L'AI: cosa serve davvero

| Uso | Cosa serve | Quanto costa | Come può ingannare | Cosa ho visto | Fiducia |
|---|---|---|---|---|---|
| Un modello che propone regole | un linguaggio fisso e un simulatore onesto | poco: qui 40 regole in quattro giri | conosce già la storia dei mercati; dopo ogni giro si adatta ai dati | ottime nello studio (t fino a 3,38), zero sui dati nuovi | bassa |
| Ricerca automatica | solo il computer | pochi minuti per 750 regole | trova sempre qualcosa, anche nel caso | sui prezzi **a caso** trova regole belle quanto su quelli veri | nessuna |
| Un modello che dice quando fidarsi | qualche migliaio di operazioni già chiuse | pochi secondi | pochi esempi, il mercato cambia | funziona su A2 e non su A3; sui dati nuovi aiuta solo nel 2022 | bassa |
| Reinforcement learning | un simulatore del mercato e molta potenza | alto | impara il simulatore, non il mercato | non provato: nessuna prova seria trovata | nessuna |
| Imparare dalle tue operazioni | almeno 200–300 operazioni chiuse, con il motivo scritto | tempo | poche operazioni, un solo periodo di mercato | non ancora possibile | da vedere |

### Gli esperimenti
**1. Claude contro il caso.** Quaranta regole ciascuno, stesso linguaggio, sei mercati di studio, candele 1h, 4h e 1g. La migliore di Claude arriva a t 3,38, la migliore a caso a 2,16.
Poi le cinque migliori di ognuno sui dati mai visti (t medio):

| Autore | 11 mercati tradizionali | 102 monete | Media |
|---|---|---|---|
| Claude | 0,61 | −0,41 | **0,10** |
| A caso | 0,25 | −1,46 | −0,60 |
| Ricerca genetica | −0,05 | −0,07 | −0,06 |

Per la regola scritta prima Claude «vale», perché batte il caso. In pratica no: la sua media è zero e nessuna delle sue cinque regole guadagna in modo visibile (tra −5,4% e +1,2% l'anno sulle monete).
La differenza con il caso è troppo piccola per dire che è bravura. E Claude partiva avvantaggiato: aveva già letto i risultati delle parti A e B.

**2. Ricerca genetica.** Sui prezzi veri la migliore di 767 regole ha t 3,48. Su prezzi con il verso di ogni candela tirato a sorte, tre prove: 2,18, **3,87** e 2,03. Un t di
3,5 trovato così non dice niente.

**3. Quando fidarsi.** Un modello semplice sceglie ogni anno quali operazioni tenere. Su BTC, ETH e SOL, 1h, 2022 – 2026: A2 passa da +0,18 a +0,35 volte il rischio per operazione
(1.281 operazioni) e batte tutti i filtri a caso; A3 peggiora, da +0,09 a +0,06 (2.538 operazioni). Insegnandogli risultati mescolati a caso, 1 volta su 60 circa va bene quanto con quelli veri. Sulle monete mai viste (10.408 operazioni) il filtro di A2 batte il 99% di quelli a caso, quindi
passa la regola scritta. Ma le operazioni tenute **perdono comunque** (−0,06) e l'aiuto viene solo dal 2022: dal 2023 al 2026 quelle scelte vanno peggio della media ogni anno.

### Provato davvero e pubblicità
- **Provato:** su 14 famiglie di regole intraday sul Nasdaq a 5 minuti [nessuna passa](https://arxiv.org/abs/2605.04004), come qui. Il trend veloce [si è indebolito dopo il 2009](https://arxiv.org/abs/2607.01550),
  quello lento meno.
- **Provato:** gli agenti basati su modelli linguistici, su prove larghe, fanno [peggio del comprare e tenere](https://arxiv.org/abs/2505.07078) a parità di rischio; in una gara
  [solo 1 configurazione su 38](https://arxiv.org/abs/2610.30113) ha battuto il mercato del 2024.
- **Da prendere con le pinze:** uno studio con [strategie scritte da modelli](https://arxiv.org/abs/2612.17405) non conta i costi e mostra la migliore di cinque; quello sul [reinforcement learning sulle
  crypto](https://arxiv.org/abs/2209.05559) è provato solo su maggio e giugno 2022.
- **Pubblicità:** chi vende bot «con AI» mostrando solo il grafico dei dati passati. L'esperimento 2 fa vedere quanto è facile ottenerne uno.

### Imparare dalle tue operazioni
Per accorgersi di un vantaggio di 0,2 volte il rischio per operazione servono circa 225 operazioni chiuse (risultati che oscillano di 1,5 volte il rischio, t di 2). Da segnare per ognuna, **prima** di aprirla:
motivo in una riga, timeframe guardato, stop e obiettivo previsti, quanto ci credi da 1 a 5; dopo la chiusura, se hai seguito il piano. Prezzi, orari e costi l'app li ha già. Con 50 operazioni si possono solo
vedere errori ripetuti, per esempio lo stop spostato.

## Limiti e scostamenti dichiarati
**Dati**
- Le monete da parte sono piccole: quelle attive sono circa 49 nel 2021, 39 nel 2024, 10 nel 2025 e **solo 2 nel 2026**. Contando solo i giorni con almeno dieci monete (fino al 2025-09-30) Ichimoku fa +9,1% (t 1,83) e B1
  +8,3% (t 1,72). Al paniere ne servono 15: l'ultimo ricalcolo è del 2025-08-25; contando solo le settimane ricalcolate B10 fa −17,8%. I verdetti non cambiano.
- B10, A5 e A4 sono nate sui perp grandi e provate su monete spot piccole: la prova dice che non valgono in generale, non che siano impossibili sulle grandi.
- **Il file del DAX è sbagliato alla fonte:** dal 2020-06-15 al 2023-12-01 contiene un altro indice. Scoperto dopo l'apertura, ho tolto i due salti finti. È l'unica modifica dopo l'apertura e riguarda solo la descrizione dei mercati
  tradizionali e il voto dell'AI; prima della correzione B1 a 1 giorno faceva +2,5% invece di −0,2%, il breakout A2 +0,7% invece di −3,7%, e Claude aveva voto −0,01 contro −0,30 del caso.
- HistData: l'orario dichiarato era sbagliato (è l'ora di New York con l'ora legale) e l'ho corretto; finisce il 2026-11-13; il petrolio si ferma al 2023; non c'è volume, quindi per le regole dell'AI si usa il numero di minuti con scambi.
- Azioni: i titoli contano solo mentre erano nell'indice; esclusi 22 nomi per metà perché la stessa sigla mescola due società.
- Una moneta spot (DREP) aveva un cambio di taglio di 100 volte, corretto con la regola fissata prima.

**Metodo**
- Non fatte: le vicine di B11 sull'inflazione (il sito delle date rifiuta le letture automatiche) e B10 sui prezzi di Hyperliquid.
- B13 studiata fino al 2023 e contata dal 2022. La parte A non ha vicine: al loro posto, due terzi dei suoi mercati positivi.
- Le monete sono giudicate sia sulle 10 più scambiate sia su BTC, ETH e SOL; i 5 minuti solo su queste ultime.
- Nello Sharpe corretto la dispersione della fortuna è 1/√settimane: quella misurata qui dipende soprattutto dai costi delle versioni veloci.
- Gli stop pagano mezzo costo in più. Prima del 2013 la posizione della Fed si chiude alle 12:00.
- Sullo spot gli short non pagano il prestito, quindi sono un po' gonfiati. Gli indici sono senza dividendi.
- Le regole dell'AI (oltre 3.000 con quelle genetiche) non sono contate nelle 303 versioni: hanno il loro confronto con il caso.

**Controlli superati:** conto rifatto a mano; nessuno sguardo al futuro; segnali finti trovati in ogni famiglia; prezzi a caso circa zero (rimescolando i giorni interi le regole intraday sembravano guadagnare, perché dentro la giornata
il movimento restava: ho aggiunto un controllo più severo, con il verso di ogni candela a sorte); A1–A3 uguali al motore vero (correlazione giornaliera 0,89–0,98).

**Non verificato:** licenza e origine esatta dei prezzi di HistData e FINSABER, che restano solo sul computer dell'utente; costi reali degli indici sui DEX.

## Regole fissate prima dei risultati
Scritte il 2026-12-28 alle 01:16 UTC, prima di scaricare i dati nuovi e di lanciare qualsiasi prova. Ogni scostamento va dichiarato a parte. Dei file
tradizionali, per scegliere le fonti, erano stati guardati solo date e numero di righe.

### Dati
| Gruppo | Cosa | Periodo | Uso |
|---|---|---|---|
| Crypto, tre grandi | BTC, ETH, SOL, perp di Binance, 5 minuti | 2020 – 2026-12-22 | studio (già visti) |
| Crypto, più scambiate | ogni anno i 10 perp più scambiati nei 30 giorni prima del 1° gennaio, anche quelli poi spariti; 15 minuti | 2021 – 2026-12-22 | studio |
| Crypto, paniere | tutti i perp di Binance a 1 giorno, le 32 più scambiate ogni settimana | 2020 – 2026-12-22 | studio (già visti) |
| Tradizionali | S&P 500, oro, euro/dollaro da HistData, 1 minuto portato a 5 | 2011 – 2023 | studio |
| Azioni | metà dei titoli FINSABER (S&P 500, anche spariti), 1 giorno | 2000 – 2024 | studio |
| **Da parte** | Nasdaq, DAX, FTSE, Nikkei, argento, petrolio, sterlina, yen | 2011 – 2026 | **aperti una volta, alla fine** |
| **Da parte** | S&P 500, oro, euro/dollaro | 2024 – 2026 | **aperti una volta, alla fine** |
| **Da parte** | l'altra metà delle azioni | 2000 – 2024 | **aperte una volta, alla fine** |
| **Da parte** | le monete spot di Binance mai state un perp (tolte stablecoin, valute, azioni e token che copiano un'altra moneta), 1 ora | 2020 – 2026-11 | **aperte una volta, alla fine** |

Metà delle azioni: resto della divisione per 2 del CRC32 della sigla (0 studio, 1 da parte). I file da parte stanno in una cartella
diversa e il programma li apre solo con un'opzione esplicita. Fino ad allora se ne controllano solo date, righe e buchi.

### Convenzioni
- Decisione alla chiusura della candela, esecuzione all'apertura della successiva.
- **Quantità:** ogni posizione vale min(3, 20% / volatilità annua degli ultimi 30 giorni) volte il capitale di quel mercato; si ritocca
  solo se cambia il segnale o se la quantità giusta si è spostata di oltre il 25%. Il conto di un gruppo è la media dei suoi mercati.
- **Costi per lato,** in punti base: BTC ed ETH 6,5; altre monete 8,5; monete spot da parte 15; indici 1,5; oro ed euro/dollaro 1,5;
  altre valute 2; argento e petrolio 4; azioni 5. Più il **finanziamento:** funding vero sui perp; indici, metalli e petrolio 5,5% annuo
  a chi compra e zero a chi vende; valute 2% a tutti e due; azioni 1% annuo a chi vende allo scoperto. I dividendi delle azioni sono
  nel prezzo corretto; quelli degli indici mancano (il prezzo è senza dividendi).
- Sempre tre conti: costi veri, doppi (senza raddoppiare il finanziamento) e zero (zero anche il finanziamento).
- Giornata: UTC per le monete, 17:00 di New York per i mercati tradizionali.
- **Periodo che conta:** dal 2024 per le monete, dal 2018 per i tradizionali (fino al 2023) e per le azioni.

### Parte A: le regole che abbiamo già, con gli stessi parametri
S&P 500, oro, euro/dollaro e, per confronto con lo stesso programma, BTC, ETH e SOL.
- **A1 Trend following** (4h), **A2 Breakout, 3-day high** (1h), **A3 Breakout, nearest level** (1h): le regole del Lab, 1% di rischio, leva 3,
  stop e trailing dentro la candela. Senza i limiti di perdita del bot. Il programma si controlla sui risultati del motore vero.
- **A4 Ichimoku con uscita sulla Kijun** (1g), anche sulle azioni. **A5 Forza relativa** (G della ricerca 10) sulle azioni: ogni settimana
  un terzo più forte a 21 giorni contro un terzo più debole.
- **A6 Rientro sulla media** (4h): Bollinger 20/2 con RSI 14 sotto 30 o sopra 70, uscita alla media, stop 3 ATR.
  **A7 RSI(2)** (1g): compra sotto 5 se il prezzo è sopra la media a 200 giorni, vende sopra la media a 5; anche sulle azioni.

### Parte B: idee nuove
Prima la versione principale, poi le vicine. «Rottura» vuol dire: long se la chiusura supera il massimo delle ultime 55 candele, fuori sotto
il minimo delle ultime 20; short al contrario.

| | Idea | Timeframe (in grassetto il principale) | Regola principale | Vicine |
|---|---|---|---|---|
| B1 | Trend uguale per tutti | 5m, 15m, 30m, 1h, 4h, **1g**, 1s | media dei segni della variazione su 20, 60 e 120 candele (1s: 4, 12, 24) | finestre doppie; solo long; rottura 55/20; medie esponenziali 16/64 |
| B2 | Trend d'accordo | **4h** | long se la variazione a 8 settimane, 20 giorni e 30 candele è tutta positiva; short se tutta negativa | senza settimana; candele 1h; solo long; finestre doppie |
| B3 | Rottura dell'escursione di ieri | 15m, 30m, **1h** | oltre l'apertura del giorno ± metà dell'escursione di ieri; si chiude a fine giornata | 0,3; 0,8; solo long; tenuta un giorno in più |
| B4 | Rottura dell'apertura di borsa | 5m, **15m**, 30m | solo S&P 500 (poi gli indici da parte): oltre il massimo o minimo dei primi 30 minuti, una volta al giorno, chiusa a fine seduta o oltre il bordo opposto | primi 60 minuti; solo long; senza uscita opposta; fascia di rumore a 14 giorni |
| B5 | Solo di notte | **30m** | S&P 500 comprato alla chiusura di New York e venduto all'apertura | solo di giorno; solo dopo una seduta in calo; solo sopra la media a 200 giorni; solo nel fine settimana |
| B6 | Ultima mezz'ora | **30m** | S&P 500, dalle 15:30 alle 16:00 nel verso della prima mezz'ora (dalla chiusura di ieri) | verso della seduta fino alle 15:30; ultima ora; solo se il movimento è sopra la media; solo long |
| B7 | Rottura con acquisti a mercato | 15m, **1h**, 4h | rottura solo se la quota di acquisti a mercato delle ultime 5 candele è oltre 1 deviazione dalla media di 30 giorni, nel verso | senza filtro; filtro al contrario; 20/10 candele; solo la quota (1,5 deviazioni, 8 candele) |
| B8 | Rottura con open interest in salita | **1h**, 4h | BTC, ETH, SOL: rottura solo se l'open interest è salito in 24 ore | in discesa; oltre il 2%; 20/10 candele; senza filtro |
| B9 | Prezzo perp lontano dallo spot | **1h**, 4h | contro la folla: short se il premio medio di 24 ore è oltre 2 deviazioni dalla media di 30 giorni, long se sotto; fino al ritorno alla media | nel verso; 1 deviazione; solo long; media di 72 ore |
| B10 | Forza relativa senza BTC | 1g, **1s** | le 32 monete più scambiate; rendimento di 21 giorni tolto l'effetto di BTC (60 giorni), diviso per quanto oscilla; un terzo contro un terzo, ogni settimana | 14 giorni; 42 giorni; ogni giorno; vicinanza al massimo di 90 giorni |
| B11 | Giorni della Fed e dell'inflazione | **1h** | long nelle 24 ore prima della decisione della Fed | 24 ore dopo, nel verso della prima ora; 24 ore prima del dato sull'inflazione; dopo il dato, nel verso della prima ora; tutti e due prima |
| B12 | Fine mese | **1g** | long dall'ultimo giorno di borsa del mese al terzo del mese dopo | dal penultimo; fino al quinto; solo sopra la media a 200; tutto il resto del mese |
| B13 | La borsa USA che trascina le monete | 15m, **1h** | durante la seduta di New York: se l'ultima candela dell'S&P 500 supera 1 deviazione (30 giorni), le monete nello stesso verso per la candela dopo | al contrario; 2 deviazioni; 4 candele; dalla chiusura all'apertura nel verso della seduta |
| B14 | Meno esposizione se agitato | **1g** | sempre long, con la quantità della regola comune | sopra la media a 200; volatilità a 10 giorni; a 60; tetto 1 volta |
| B15 | Tutte insieme | — | media delle principali A e B a parità di oscillazione, senza sceglierne nessuna | — |

Dove è scritto un mercato solo la prova usa quello; altrimenti B1–B3, B11, B12 e B14 girano su monete e tradizionali. B7, B9 e B13 usano
le più scambiate. B14 e B12 anche sulle azioni, B10 anche sulle azioni al posto di BTC la media dei titoli.

### Quando un'idea passa
**Primo filtro, sui dati di studio,** per la versione principale di ogni idea e gruppo di mercati, le sette condizioni della ricerca 10:
1) almeno l'8% annuo nel periodo che conta; 2) perdita massima sotto il 25%; 3) oltre il 5,2% con i costi doppi; 4) correlazione settimanale
sotto 0,3 con gli otto bot (sui tradizionali vale se il periodo comune è di almeno due anni); 5) due terzi delle vicine oltre il 5,2%; 6) positiva
senza i tre anni migliori; 7) t di almeno 2 su tutto il periodo.

Vanno alla prova finale quelle con **almeno 5 condizioni su 7**, al massimo otto, in ordine di condizioni e poi di t. Se un timeframe non principale
sembra migliore lo si dice, ma non va alla prova finale.

**Giudizio corretto per le prove fatte:** Sharpe corretto (deflated Sharpe, Bailey e López de Prado) contando tutte le versioni di questa ricerca,
e di nuovo aggiungendo le circa 3.300 combinazioni delle ricerche 06–14; probabilità di overfitting (CSCV a 12 blocchi) su tutte le versioni di ogni
gruppo.

**Prova finale, una volta sola:** stesse regole e stessi parametri sui dati da parte. È superata se, tolti i costi: rende più di zero con t oltre la
soglia al 5% divisa per il numero di prove finali; è positiva in due terzi dei mercati; resta positiva con i costi doppi.

| Esito | Cosa serve |
|---|---|
| **Promossa** | sette su sette, prova finale superata, Sharpe corretto oltre il 95% contando tutto |
| **Da provare nel Lab** | almeno cinque su sette e prova finale superata |
| **Scartata** | il resto |

### Controlli del programma
- Prezzi a caso (blocchi di un giorno rimescolati, media tolta), senza costi: ogni regola deve dare circa zero.
- Un caso finto per ogni famiglia, dove deve guadagnare: trend, ritorno alla media, segnale nascosto nel dato esterno.
- Nessuno sguardo al futuro: cancellando le candele dopo un certo punto, le decisioni di prima non devono cambiare.
- A1–A3 confrontate con il motore vero su BTC, ETH e SOL.

### AI: i tre esperimenti
- **Un modello che propone regole:** quattro giri da 10 regole scritte da Claude in un linguaggio fisso, vedendo dopo ogni giro solo i risultati di
  studio; contro 40 regole estratte a caso dallo stesso linguaggio. Le cinque migliori di ogni parte vanno sui dati da parte. Vale se le sue
  battono quelle a caso lì, non nello studio.
- **Ricerca automatica (genetica):** stesso linguaggio, sui prezzi veri e su prezzi rimescolati. Se trova regole altrettanto belle sui prezzi
  rimescolati, il metodo trova il caso.
- **Quando fidarsi:** le operazioni di A2 e A3 sulle monete; un modello semplice impara dal passato quali tenere, riallenato ogni anno; contro un
  filtro che ne toglie altrettante a caso (500 estrazioni). Vale se batte il 95% dei filtri a caso.

## Aggiunta prima di aprire i dati da parte
Scritta il 2026-12-28 alle 01:38 UTC, dopo i risultati di studio e prima di leggere un solo prezzo da parte.

**Le otto finaliste:** B10, B1, A5, A4 sul paniere, A4 e A2 su BTC, ETH e SOL (monete); B14 e A7 (azioni). Nessuna idea sui mercati
tradizionali è arrivata a cinque condizioni. Prove finali contate: 8, quindi t oltre **2,50**.

**Monete da parte (107, spot, 1 ora, 15 punti base per lato, nessun funding né costo del prestito):**
- una moneta conta solo nei mesi in cui la mediana degli scambi giornalieri dei 30 giorni prima è di almeno 1 milione di dollari. Se per
  oltre metà delle settimane ce ne sono meno di 15, la soglia scende a 250.000 dollari per tutte le prove;
- B1 (1g), A4 (1g) e A2 (1h) moneta per moneta, media delle monete attive quel giorno; B10, A5 e A4 sul paniere come nello studio. Per B10
  l'effetto di BTC si toglie con il prezzo di BTC già noto;
- «due terzi dei mercati»: monete con almeno un anno attivo; per i panieri, due terzi degli anni;
- lo spot non si può vendere allo scoperto: gli short sono teorici. Serve quindi **anche** che la parte con i soli long abbia uno Sharpe più alto
  del tenere le stesse monete (stessa regola di quantità per B1, A4, A2; parti uguali per i panieri).

**Azioni da parte:** B14 e A7 come nello studio, appartenenza all'indice compresa; al posto dei mercati, due terzi degli anni. Per B14 si
riporta anche il semplice tenere.

**Mercati tradizionali da parte:** solo descrizione, nessuna promozione possibile. Tutte le regole principali che ci girano, più B1 su tutti i timeframe.
S&P 500, oro ed euro/dollaro contano dal 2024 (gli anni prima servono solo a riscaldare gli indicatori).

**AI:** le cinque regole migliori di Claude, le cinque a caso e le cinque genetiche, sui mercati tradizionali da parte e sulle monete da parte; il voto è la
media dei due t. Claude vale se la media delle sue cinque batte quella delle cinque a caso. Il filtro «quando fidarsi» di A2, allenato solo su BTC, ETH e
SOL, si prova sulle operazioni di A2 delle monete da parte: deve battere il 95% di 500 filtri a caso.

**Solo descrizione:** B10 iniziata in ognuno dei sette giorni della settimana.

**Errori nei file, regola fissata prima (ore 01:41 UTC):** se una moneta sta ferma almeno 12 ore e riapre a più di 2,5 volte o a meno di 0,4 volte il
prezzo di prima, è un cambio di taglio: i prezzi precedenti si riportano sulla scala nuova e il salto non conta. Il programma è stato provato per intero
sui dati già visti prima dell'apertura.
