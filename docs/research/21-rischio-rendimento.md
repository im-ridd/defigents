# Ricerca 21 — Solo operazioni con rischio rendimento sopra 1 a 3

- **Data:** 2026-12-28
- **Domanda dell'utente:** aggiungere la regola «solo trade con rischio rendimento sopra 1 a 3».
- **Base:** [ricerca 19](19-ingressi-e-gestione.md) (Breakout e Support & resistance a mercato calmo) e [ricerca 20](20-strategie-per-mercato-agitato.md) (contro la rottura a mercato agitato).
- **Codice:** `spikes/strategies/src/r19*.ts`, `r20-fade.ts`, `r21-fade.ts`.
- **Stato:** in corso. Le regole qui sotto sono fissate prima dei risultati.

## Regole fissate prima dei risultati
Il rischio è la distanza fra ingresso e stop: 2 ATR per i due bot del mercato calmo. La regola si può leggere in tre modi, e si provano tutti:
1. **Spazio libero (il filtro vero e proprio):** si entra solo se il prossimo ostacolo è lontano almeno 3 volte il rischio (vicine: 2 e 4). L'ostacolo è il più vicino fra gli ultimi 24 punti di svolta (40 candele da 1 ora per
   lato, noti solo 40 candele dopo). Se non ce n'è nessuno davanti, lo spazio è libero. Uscite come oggi.
2. **Obiettivo a 3 volte il rischio:** ingressi e uscite di oggi, ma si chiude tutto a 3 volte il rischio (vicine: 4 e 5).
3. **1 a 3 secco:** o lo stop o l'obiettivo a 3 volte il rischio (vicine: 2 e 4), senza trailing né altre uscite.

**Contro la rottura:** oggi rischia 6 per guadagnare 2. Si prova con obiettivo a 3 volte lo stop: stop a 0,67, 1 e 2 ATR, uscita dopo 48 ore.

**Quando passa** (come nella ricerca 19, sempre contro il metodo di oggi a pari oscillazioni): meglio nel 2024 – 2026 in tutti e due i bot, anche a costi doppi; sulle 27 altre monete t della differenza
almeno 2,25; meglio in almeno 5 anni su 7. Decide la versione con 3; le vicine servono a capire se il numero conta. I prezzi sono già stati usati: chi passa merita solo una prova con soldi finti.
