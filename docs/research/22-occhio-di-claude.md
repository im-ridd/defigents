# Ricerca 22 — L'Eye test fatto da Claude, e le regole che ne escono

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** se l'AI fa la prova dell'occhio al posto mio, si può ricavare una strategia da come decide?
- **Base:** [ADR 0061](../adr/0061-prova-dell-occhio.md), [ricerca 15](15-strategie-su-piu-mercati.md) (lì le regole scritte da Claude non reggevano sui dati nuovi).
- **Codice:** `spikes/strategies/src/r22*`.
- **Stato:** in corso. Le regole qui sotto sono fissate prima della prima risposta.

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
