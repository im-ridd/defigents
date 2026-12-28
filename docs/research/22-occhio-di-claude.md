# Ricerca 22 — L'Eye test fatto da Claude, e le regole che ne escono

- **Data:** 2026-12-28
- **Domanda dell'utente:** se l'AI fa la prova dell'occhio al posto mio, si può ricavare una strategia da come decide?
- **Base:** [ADR 0061](../adr/0061-prova-dell-occhio.md), [ricerca 15](15-strategie-su-piu-mercati.md) (lì le regole scritte da Claude non reggevano sui dati nuovi).
- **Codice:** `spikes/strategies/src/r22*`.
- **Stato:** finita il 2026-12-28. Salvati nell'ordine: le regole (`0b371279`), le 224 risposte (`d40102ec`), l'albero, e solo dopo i risultati.

## In breve
- **L'occhio di Claude non passa:** 165 operazioni, in media −0,07 volte il rischio, 1 condizione su 5. Le stesse operazioni messe a caso avrebbero fatto quasi uguale.
- **Un metodo c'era:** tre domande semplici bastano a indovinare 2 risposte su 3. Si può quindi copiare, ma copia un metodo che non guadagna.
- **La regola ricavata non passa:** 10.510 operazioni sui prezzi già usati, −0,03 volte il rischio in media, in perdita in tutte e due le metà. Le monete mai guardate non sono state aperte.
- **Un indizio utile, visto dopo:** seguire il movimento va meglio quando BTC è calmo e male quando è agitato. È lo stesso filtro di Agents 12, ritrovato per un'altra strada.

## Regole fissate prima della prima risposta
**Le domande:** 200, le prime 100 di ognuna delle due prove già pronte (rimbalzi e rotture), mescolate. Si vedono solo due grafici, a 4 ore e a 1 ora, con medie a 50 e 200, volumi e RSI. Prezzi portati a
100, nessuna moneta, data, tipo di domanda o seguito.
**Le risposte:** long, short o passo, e uno di due piani: **rimbalzo** (obiettivo 2 ATR, stop 4 ATR) o **movimento** (obiettivo 5 ATR, stop 2 ATR). ATR a 1 ora, ingresso a mercato, 48 ore al massimo.
Tutte le risposte si scrivono in un file e si salvano prima di calcolare un solo risultato.
**Costanza:** 24 domande tornano una seconda volta, in un altro ordine, senza segnalarlo. Se le risposte cambiano spesso, non c'è un metodo da copiare.

**Primo verdetto, l'occhio:** le cinque condizioni dell'ADR 0061 (almeno 80 operazioni, media sopra zero e 2 volte la sua incertezza, positiva a costi doppi, meglio del 95% delle stesse operazioni su domande a caso,
positiva senza le 3 migliori).

**Secondo verdetto, la regola:** un albero di decisione con al massimo tre domande, che imita **le scelte, non i risultati**, usando solo misure note in quel momento. Si prova su tutti i momenti simili dei prezzi già
usati, lontani almeno 72 ore dalle domande. Se lì è in utile anche a costi doppi, con t almeno 2,25 e in tutte e due le metà del periodo, si prova una volta sola su monete mai guardate (dal 41º al 70º
posto per scambi). Passa se vale lo stesso anche lì.

**Limiti noti in partenza:** conosco la storia dei mercati e le ricerche da 15 a 21, fatte su prezzi che comprendono questi momenti. Non è un occhio innocente: un buon risultato qui vale meno del solito, uno cattivo
vale di più.

## Primo verdetto: l'occhio
Il risultato è in «rischi»: 1 è una vincita grande quanto la perdita prevista. Costi compresi.

| Scelta | Operazioni | Vinte | In media | t |
|---|---:|---:|---:|---:|
| **Tutte** | 165 | 46% | −0,07 | −0,74 |
| Long, seguo la salita | 58 | 22% | −0,35 | −2,05 |
| Long, rimbalzo dopo un crollo | 46 | 67% | +0,04 | +0,45 |
| Short, seguo la discesa | 31 | 45% | +0,34 | +1,17 |
| Short, contro una salita verticale | 30 | 60% | −0,11 | −0,81 |

| Condizione | Esito |
|---|---|
| Almeno 80 operazioni | sì, 165 |
| Media sopra zero e t almeno 2 | no, −0,74 |
| Positiva a costi doppi | no, −0,11 |
| Meglio del 95% delle stesse operazioni a caso | no, 61% |
| Positiva senza le 3 migliori | no, −0,11 |

- **Dove si perde:** nelle rotture (−0,24, t −2,13), soprattutto comprando la salita pulita sopra i massimi, la scelta che sembrava più sicura. Nei rimbalzi +0,13, non distinguibile dal caso.
- **Costanza:** 20 risposte uguali su 24. È un numero gonfiato: alcune domande ripetute si riconoscevano a prima vista.
- **Lo short che segue la discesa** è la scelta migliore, ma con 31 operazioni non prova nulla.
- **Controllo:** i conti sono identici a quelli dell'app su 800 operazioni (`r22-check.ts`).

## Secondo verdetto: la regola
L'albero è stato fatto senza guardare i risultati. Indovina il 66% delle risposte che non ha visto (rispondendo sempre la più comune: 29%). Visto dal lato del movimento delle ultime 4 ore:
1. **Il movimento è forte?** RSI a 1 ora oltre 64 in salita, o sotto 36 in discesa. Se no, passo.
2. **Il prezzo ha superato la media a 200 (grafico a 4 ore) nella stessa direzione,** di almeno 1,5 ATR? Se no, vado contro.
3. **I volumi delle ultime 3 ore sono oltre 2,5 volte il solito?** Se sì, vado contro. Se no, seguo il movimento.

I momenti simili sono le ore in cui inizia una rottura dei 3 giorni, un RSI estremo o un movimento brusco, come nelle due prove. Una posizione alla volta per moneta, costi e funding compresi.

| Scelta | Operazioni | Vinte | In media | A costi doppi | 2021 – 23 | 2024 – 26 |
|---|---:|---:|---:|---:|---:|---:|
| **Tutte** | 10.510 | 49% | −0,03 | −0,07 | −0,02 | −0,03 |
| Contro il movimento | 5.585 | 62% | −0,05 | −0,07 | −0,04 | −0,06 |
| Seguo il movimento | 4.925 | 34% | 0,00 | −0,06 | 0,00 | 0,00 |

Il t di tutte è −1,58 (serviva +2,25). Su prezzi inventati la regola rende zero prima dei costi, quindi il simulatore non regala né toglie nulla.

## Visto dopo, solo come descrizione
| Scelta | BTC calmo | BTC agitato |
|---|---:|---:|
| Seguo il movimento | +0,08 (t +1,78) | −0,15 (t −2,58) |
| Contro il movimento | −0,07 (t −3,57) | −0,01 (t −0,42) |

- Seguire funziona meglio a mercato calmo: conferma la [ricerca 17](17-fasi-di-mercato.md), ma non è una prova nuova, perché i prezzi sono in parte gli stessi. A costi doppi resta quasi niente (+0,01).
- Andare contro a mercato agitato qui rende zero. Obiettivo e stop sono diversi dalla [ricerca 20](20-strategie-per-mercato-agitato.md), ma è un motivo in più per trattare quel bot come un'eccezione da provare solo in paper.

## Limiti
- Claude conosce la storia dei mercati e le ricerche precedenti. Durante la prova non ha collegato nessun grafico a una moneta o a una data, ma l'occhio non era innocente, e il risultato è comunque negativo.
- Due soli grafici e due soli piani: un operatore vero può aspettare un prezzo migliore, spostare lo stop e uscire prima.
- L'albero ha tre domande: non copia la risposta a 1 grafico su 3.
