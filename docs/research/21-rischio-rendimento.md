# Ricerca 21 — Solo operazioni con rischio rendimento sopra 1 a 3

- **Data:** 2026-12-28
- **Domanda dell'utente:** aggiungere la regola «solo trade con rischio rendimento sopra 1 a 3».
- **Base:** [ricerca 19](19-ingressi-e-gestione.md) (Breakout e Support & resistance a mercato calmo) e [ricerca 20](20-strategie-per-mercato-agitato.md) (contro la rottura a mercato agitato).
- **Codice:** `spikes/strategies/src/r19*.ts`, `r20-fade.ts`, `r21-fade.ts`.
- **Stato:** finita il 2026-12-28. Le regole sono state fissate e salvate prima dei risultati (commit `70e39d83`).

## In breve
- **La regola «sopra 1 a 3» non passa in nessuna delle tre letture.**
- **I due bot del mercato calmo la rispettano già nei fatti:** la vincita media è circa 3,4 volte la perdita media, senza un obiettivo fisso.
- **Come filtro toglie circa tre operazioni su quattro senza scegliere le migliori:** le vittorie restano circa 3 su 10 e il guadagno totale crolla.
- **Il bot contro la rottura con 1 a 3 smette di funzionare:** guadagna proprio perché si accontenta di un rimbalzo piccolo.

## Regole fissate prima dei risultati
Il rischio è la distanza fra ingresso e stop: 2 ATR per i due bot del mercato calmo. La regola si può leggere in tre modi, e si provano tutti:
1. **Spazio libero (il filtro vero e proprio):** si entra solo se il prossimo ostacolo è lontano almeno 3 volte il rischio (vicine: 2 e 4). L'ostacolo è il più vicino fra gli ultimi 24 punti di svolta (40 candele da 1 ora per
   lato, noti solo 40 candele dopo). Se non ce n'è nessuno davanti, lo spazio è libero. Uscite come oggi.
2. **Obiettivo a 3 volte il rischio:** ingressi e uscite di oggi, ma si chiude tutto a 3 volte il rischio (vicine: 4 e 5).
3. **1 a 3 secco:** o lo stop o l'obiettivo a 3 volte il rischio (vicine: 2 e 4), senza trailing né altre uscite.

**Contro la rottura:** oggi rischia 6 per guadagnare 2. Si prova con obiettivo a 3 volte lo stop: stop a 0,67, 1 e 2 ATR, uscita dopo 48 ore.

**Quando passa** (come nella ricerca 19, sempre contro il metodo di oggi a pari oscillazioni): meglio nel 2024 – 2026 in tutti e due i bot, anche a costi doppi; sulle 27 altre monete t della differenza
almeno 2,25; meglio in almeno 5 anni su 7. Decide la versione con 3; le vicine servono a capire se il numero conta. I prezzi sono già stati usati: chi passa merita solo una prova con soldi finti.

## Risultati
Guadagno e discesa peggiore in percentuale del capitale di ogni bot, 2024 – 2026, a mercato calmo e dopo i costi (Breakout / Support & resistance). L'ultima colonna è il t della differenza con oggi (serve 2,25).

| Versione | Operazioni | Vinte | Guadagno | Discesa peggiore | Anni migliori di oggi | Altre 27 monete |
|---|---:|---:|---:|---:|---:|---:|
| **Oggi** | 548 / 1.056 | 31% / 27% | +60,5% / +64,9% | 14,2% / 20,6% | – | – |
| Spazio libero, almeno 3 | 148 / 220 | 28% / 26% | +13,4% / +7,6% | 6,6% / 11,5% | 2 su 7 | −0,44 |
| Obiettivo a 3 | 774 / 1.473 | 33% / 29% | +45,0% / +12,3% | 9,9% / 18,3% | 4 su 7 | +0,25 |
| 1 a 3 secco | 748 / 1.228 | 32% / 28% | +49,2% / +13,0% | 9,9% / 20,1% | 4 su 7 | +0,65 |

- **Il filtro** su tutto il 2020 – 2026: Breakout rende uguale per operazione (+0,39% con e senza), quindi non sceglie meglio, lavora solo meno. Su Support & resistance rende di più per operazione (+0,33%
  contro +0,22%), ma non nel 2024 – 2026.
- **Le vicine:** con 2 va peggio, con 4 e 5 va un po' meglio. Più l'obiettivo è lontano, più ci si avvicina a oggi, che non ne ha.
- **Breakout con obiettivo a 4 o 5** guadagna quasi come oggi (+52,9% e +58,4%) con una discesa di circa il 10% invece del 14%. È un indizio visto dopo: su Support & resistance peggiora e sulle altre monete la differenza
  è quasi zero.

### Contro la rottura, a mercato agitato (BTC, ETH, SOL, 2020 – 2026)
| Stop e obiettivo | Vinte | Per operazione 2020 – 23 | Per operazione 2024 – 26 | All'anno, sul capitale |
|---|---:|---:|---:|---:|
| **6 e 2 ATR (regola congelata)** | 75% | +1,37% | +0,75% | +2,0% |
| 0,67 e 2 ATR (1 a 3) | 28% | +0,24% | −0,17% | −1,9% |
| 1 e 3 ATR (1 a 3) | 27% | +0,25% | −0,08% | −1,1% |
| 2 e 6 ATR (1 a 3) | 37% | +0,37% | +0,28% | +0,9% |

## Perché
Il rischio rendimento da solo non dice se si guadagna: conta insieme a quante volte si vince. Con 1 a 3 basta vincere più di 25 volte su 100, prima dei costi; con 3 a 1 al contrario bisogna vincerne più di 75. Alzare
l'obiettivo abbassa le vittorie quasi in proporzione, e la regola da sola non crea vantaggio.

## Controlli e limiti
- **Prezzi casuali, senza costi:** nel primo controllo (12 storie) queste versioni sembravano guadagnare poco. La causa principale erano i prezzi finti, che nei periodi calmi avevano una piccola deriva. Corretto il
  generatore (`toss` in `r18_bars.py`), su 15 storie un gruppo di 5 è rimasto positivo per tutte le versioni, compresa quella di oggi; su altre 18 storie nuove sono tutte a zero.
- Il controllo della ricerca 19 usava il generatore di prima. La sua conclusione non cambia: anche lì in media non guadagnava nessuno, e il confronto con oggi non dipende dai prezzi finti.
- Con il metodo di oggi il simulatore dà ancora gli stessi risultati della ricerca 18.
- L'ostacolo è definito in un modo solo, con i punti di svolta: altri modi di misurare lo spazio non sono stati provati.
- I prezzi erano già stati usati in altre ricerche.
