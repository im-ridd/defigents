# Ricerca 14 — Comprare e vendere dentro i canali

- **Data:** 2026-12-28
- **Domanda dell'utente:** una strategia che riconosce i canali e continua a comprare sul supporto e a vendere sulla
  resistenza può funzionare?
- **Codice:** `spikes/strategies/src/channels.py`, solo dati pubblici.

## In breve
**No: bocciata, 2 condizioni su 7.** I canali si riconoscono bene, ma solo quando ci sono già stati: al tocco dopo il prezzo
non rimbalza più spesso di quanto farebbe per caso. Su BTC, ETH e SOL la versione principale perde il 2,9% l'anno dal 2020 e
il 3,6% dal 2024, e perde anche togliendo tutti i costi (−3,4% dal 2024): non è questione di commissioni.

Le candele principali sono da 4 ore. Anche l'**intraday** (5, 15 e 30 minuti), provato dopo, è bocciato e va peggio: vedi il
[secondo giro](#secondo-giro-intraday).

## Risultati

| Condizione | Risultato | |
|---|---|---|
| Almeno l'8% annuo dal 2024 | −3,6% | ✗ |
| Perdita massima sotto il 25% | 19,1% | ✓ |
| Oltre il 5,2% con i costi raddoppiati | −3,8% | ✗ |
| Correlazione settimanale sotto 0,3 con ciò che c'è nel Lab | da −0,25 a −0,08 | ✓ |
| Due terzi delle vicine oltre il 5,2% dal 2024 | 0 su 15; la migliore +2,2% | ✗ |
| Positiva senza i tre anni migliori | negativa già con tutti: in utile solo il 2021 (+0,7%) | ✗ |
| t di almeno 2 | −2,34 | ✗ |

Su 295 operazioni il 18% arriva all'altro bordo e l'80% finisce sullo stop. L'obiettivo è lontano 2,7 volte lo stop: per
andare in pari servirebbe circa il 27%.

**Tutte le monete** (291, 4 ore, 14.652 operazioni della versione principale; risultato medio in multipli del rischio, R):

| Versione | 2020–23 | 2024–26 |
|---|---|---|
| Principale | −0,02 | −0,16 |
| Solo nel verso del canale | +0,05 (t 0,7) | −0,07 |
| Solo canali quasi piatti | −0,03 | −0,20 |
| Con candela di conferma | 0,00 | −0,10 |
| Almeno 3 tocchi per bordo | 0,00 | −0,05 |
| Obiettivo a metà canale | −0,08 | −0,11 |
| Canale sui punti di svolta | −0,06 | −0,04 |
| Bordi orizzontali | −0,18 | −0,19 |

- **Il falso amico:** con 3 tocchi per bordo BTC, ETH e SOL guadagnano (t 2,66), ma sono 33 operazioni in sette anni. Su
  tutte le monete, 1.511 operazioni, il vantaggio sparisce.
- **Griglia di 324 combinazioni** (1 ora, 4 ore, 1 giorno): 15 positive in tutti e due i periodi, nessuna oltre il 5,2% in
  entrambi. La migliore del 2020–2023 rende il 2,4% e poi l'1,2%.

## Controlli e limiti
- Prezzi rimescolati a caso, senza costi: −0,04 R a operazione su 3.728 (t −1,65), cioè circa zero come deve essere.
- Prezzo finto che rimbalza davvero in un canale: le regole guadagnano con quasi tutte le oscillazioni. La regressione però
  ne perde alcune (5 e 10 giorni), dove funzionano altre versioni. Per questo, **dopo aver visto i risultati**, ho provato su
  tutte le monete anche ingresso al 20%, metà canale, punti di svolta e bordi orizzontali: perdono anche loro.
- **Aggiunta dopo:** lo stop segue l'inclinazione e può allontanarsi, quindi una perdita può superare l'1%. Con lo stop che
  non si allontana mai: −1,7% annuo dal 2020, −2,9% dal 2024.
- L'elenco delle vicine diceva 14 ma ne conta 15: corretto il numero, non l'elenco.
- Sulle 291 monete il funding non è contato e l'esecuzione è sulle candele da 1 ora.
- Un trader che sceglie a occhio usa anche altro (notizie, volumi, contesto): questo non è stato provato.

## Cosa potrebbe cambiare la risposta
Un'informazione in più, diversa dal disegno del prezzo, che dica quali canali reggono. Cambiare ancora le misure del canale
no: con abbastanza tentativi una combinazione bella uscirebbe comunque, per caso.

## Regole fissate prima dei risultati
Scritte il 2026-12-28 alle 00:03 UTC, prima di lanciare qualsiasi prova. Ogni scostamento va dichiarato a parte.

**Già provato e bocciato:** rimbalzo sul supporto orizzontale a 1 ora ([ricerca 08](08-supporti-e-resistenze.md)), griglia
e rientro sulla media nelle fasi laterali ([ricerca 10](10-nuove-strategie.md), E e M). **Di nuovo c'è:** il canale può essere
inclinato e va riconosciuto dai tocchi ripetuti sui due bordi prima di operare.

### Versione principale
- BTC, ETH e SOL, perp di Binance, 2020 – 2026-12-22, candele da 4 ore; esecuzione seguita sulle candele da 5 minuti.
- **Canale:** retta di regressione sulle ultime 120 chiusure (20 giorni) e due parallele che contengono tutti i massimi e i
  minimi. Vale se il prezzo ha toccato almeno 2 volte ogni bordo, alternandoli (tocco: entro il 15% della larghezza), e se
  è largo almeno il 2%.
- **Ingresso:** ordine limite, long al 10% della larghezza sopra il bordo basso, short al 10% sotto quello alto; solo se il
  prezzo è fra i due. Finché il canale vale, chiusa un'operazione si riparte.
- **Uscita:** ordine limite al 10% dal bordo opposto; stop a mercato al 20% della larghezza oltre il bordo; al massimo 120
  candele. I bordi proseguono con la loro inclinazione, congelati all'ingresso.
- **Quantità:** 1% del conto a rischio, leva massima 3, come le strategie già nel Lab. Un conto per moneta, media dei tre.
- **Costi:** 1,5 punti base gli ordini limite (eseguiti solo se il prezzo li supera di 1 punto base), 6,5 lo stop (8,5 su
  SOL), funding vero. Se stop e obiettivo cadono negli stessi 5 minuti vale lo stop.

### Vicine (15)
Candele da 1 ora e da 1 giorno; 60 e 240 candele; almeno 3 tocchi per bordo; obiettivo a metà canale; stop al 10% e al 35%;
solo nel verso del canale; solo canali quasi piatti; bordi orizzontali; ingresso sul bordo (0%) e al 20%; ingresso a mercato
dopo una candela che conferma il rimbalzo; canale disegnato sui punti di svolta invece che con la regressione.

### Quando passa
Le sette condizioni della ricerca 10, con il periodo che conta dal 2024-01-01: rende almeno l'8% annuo; perdita massima
sotto il 25%; oltre il 5,2% con i costi raddoppiati; correlazione settimanale sotto 0,3 con le strategie già nel Lab; due
terzi delle vicine oltre il 5,2%; positiva senza i tre anni migliori; t di almeno 2 su tutto il periodo.

### Controlli
- Lo stesso programma su prezzi rimescolati a caso (blocchi di un giorno): senza costi deve dare circa zero.
- La versione principale su tutte le monete della raccolta oraria (291, comprese quelle tolte dal listino), con esecuzione
  sulle candele da 1 ora: dice se l'idea vale in generale, con molte più operazioni.
- Una griglia larga di combinazioni, solo per descrivere: non si sceglie la migliore.

## Secondo giro: intraday
L'utente intendeva candele più corte. Regole scritte il 2026-12-28 alle 00:13 UTC, prima della prova:
- Candele da 5, 15 e 30 minuti di BTC, ETH e SOL, 2020 – 2026-12-22. Principale: **15 minuti** (canale di 30 ore).
- Tutto come nella versione principale, tranne la larghezza minima: 0,8% invece di 2%, circa dieci volte la commissione di
  uno stop. Con canali più stretti i costi mangiano tutto.
- Vicine, per ogni durata: 60 e 240 candele; 3 tocchi; metà canale; stop al 35%; solo nel verso del canale; solo canali
  piatti; bordi orizzontali; ingresso al 20%; candela di conferma; punti di svolta; larghezza minima 0,4% e 1,5%.
- Stesse condizioni per passare. Controllo: gli stessi prezzi con il verso di ogni candela da 5 minuti tirato a sorte.

### Risultati dell'intraday
**Bocciato, peggio che a 4 ore.** Più la candela è corta, più operazioni si fanno e più si perde. BTC, ETH e SOL insieme:

| Candele | Operazioni | Rendimento annuo | Dal 2024 | Dal 2024 senza costi | Arriva all'altro bordo |
|---|---|---|---|---|---|
| 5 minuti | 12.445 | −65,3% | −73,4% | −46,4% | 20% |
| **15 minuti** (principale) | 4.393 | −26,5% | −32,3% | −21,3% | 20% |
| 30 minuti | 2.365 | −18,1% | −11,0% | −5,5% | 19% |

- Tutte le 13 vicine perdono, a tutte e tre le durate. A 15 minuti la meno peggio, con 3 tocchi per bordo, perde il 4,2%
  annuo perché opera poco: 394 operazioni.
- Anche qui per andare in pari servirebbe che circa il 27% delle operazioni arrivasse all'altro bordo.
- Controllo con il verso delle candele tirato a sorte, senza costi: da −0,01 a −0,02 R a operazione, cioè circa zero.
- Fare il contrario non basta: senza costi il vantaggio opposto è di 4–14 punti base a operazione, e aprire e chiudere a
  mercato ne costa 13–17.
- A 5 minuti l'esecuzione è seguita su candele della stessa durata: se stop e obiettivo cadono insieme vale lo stop.
