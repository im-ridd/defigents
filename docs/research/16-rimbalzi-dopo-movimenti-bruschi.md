# Ricerca 16: rimbalzi dopo i movimenti bruschi (2026-12-28)

## In breve
**Nessuna versione supera le prove, ma l'idea dell'utente è giusta a metà.** Tre giri:
1. **Regole scelte da me** (movimento oltre 2,5 volte il normale, RSI, media vicina): 52 versioni, tutte in perdita su BTC, ETH e SOL.
2. **Regole scelte dai dati** (circa 37.500 versioni, con panico, supporti, timeframe lunghi, obiettivi piccoli): nel **panico estremo** su BTC, ETH e SOL
   qualcosa resta. La migliore a 5 minuti rende +0,22% a operazione nel 2024–2026 (115 operazioni, 91% vinte), ma t 1,96 invece di 2,2: non passa per poco.
3. **Conferma su altre 27 monete:** nessuna delle cinque regole passa; nel 2024–2026 sono tutte a zero o in perdita.

**Dov'è il problema:** si vince nove volte su dieci, poco, e si perde di rado, moltissimo. Il 10 ottobre 2025, in un solo giorno, la regola a 5 minuti
ha perso l'equivalente di 92 operazioni vinte. La leva peggiora proprio quel giorno.

**Esempio** (regola a 5 minuti su BTC, ETH e SOL, 1.000 dollari a operazione, 2024 – 22 dicembre 2026): 115 operazioni, +248 dollari in tutto in tre anni; vincita media
5 dollari, perdita media 31, la peggiore 157 (5 agosto 2024). Con leva 10 quell'operazione da sola azzera il margine.

## Secondo e terzo giro: risultati
**Scelta sul 2020–23, verifica sul 2024 – 22 dicembre 2026** (BTC, ETH e SOL, una posizione alla volta, costi veri):

| Timeframe | Versioni | La migliore | Operazioni | Vinte | 2020–23 | 2024–26 | Costi doppi | Senza costi | t | Esito |
|---|---|---|---|---|---|---|---|---|---|---|
| 5m | 16.668 | panico oltre 6, RSI sotto 20, volume triplo, RSI a 4 ore basso, compra a mercato | 138 + 115 | 91% | +0,58% | **+0,22%** | +0,13% | +0,31% | 1,96 | non passa (serviva 2,2) |
| 15m | 13.644 | RSI sotto 20 su un supporto, trend lungo in salita, ordine limite | 85 + 64 | 83% | +0,43% | 0,00% | −0,04% | +0,04% | −0,01 | non passa |
| 1h | 7.188 | movimento oltre 4 vicino a una media, contro il movimento | 103 + 51 | 80% | +0,60% | −0,34% | −0,44% | −0,24% | −0,75 | non passa |

(Vinte, costi doppi, senza costi e t sono della verifica.)

- **Le 100 migliori della scelta**, nel 2024–26: ancora positive 73 a 5m, 73 a 15m, 23 a 1h. Su prezzi a caso, a 5m e 15m, ne restano da 13 a 48. A 5m e 15m c'è più del caso.
- **Supporti, resistenze e medie:** in media le versioni che li chiedono fanno peggio di quelle che non li chiedono, in tutti e tre i timeframe (2024–26: a 15m −0,14%
  con i supporti, −0,02% senza). **Conferma dei timeframe lunghi:** l'RSI a 4 ore basso aiuta a 5m e 15m, non a 1h; il trend a 50 giorni quasi per niente, e a 1h peggiora.
- **Obiettivi piccoli:** a 1h, movimento oltre 2,5 con RSI estremo vicino a un supporto, obiettivo 10% e stop 200%: 82% di operazioni vinte su 948, ma −0,28% in media.
  La vincita media è 0,72%, la perdita media 4,88%.

**Le cinque regole fisse sulle altre 27 monete** (34 periodi, 2021 – novembre 2026):

| Regola | Operazioni | Vinte | Tutto | Costi doppi | Senza costi | 2021–23 | 2024–26 | t | Senza il giorno peggiore |
|---|---|---|---|---|---|---|---|---|---|
| 1 (5m) | 472 | 92% | +0,39% | +0,29% | +0,50% | +0,77% | −0,01% | 1,13 | +0,70% |
| 2 (15m) | 182 | 86% | +0,27% | +0,23% | +0,31% | +0,51% | −0,04% | 0,85 | +0,41% |
| 3 (1h) | 383 | 84% | +0,15% | +0,03% | +0,26% | +0,71% | −0,61% | 0,46 | +0,26% |
| 4 (15m) | 349 | 74% | −0,95% | −1,00% | −0,90% | −0,15% | −1,88% | −0,88 | +0,13% |
| 5 (15m) | 305 | 81% | +0,23% | +0,19% | +0,28% | +1,66% | −1,74% | 0,17 | +1,58% |

- **Il giorno peggiore** delle regole 1, 2, 4 e 5 è il 10 ottobre 2025: i giorni così capitano, e toglierli dal conto non è lecito.
- **Leva sulla regola 1:** operazioni che perdono almeno il 90% del margine. BTC, ETH e SOL (253 operazioni dal 2020): 0 a leva 5, 3 a leva 10. Altre monete (472):
  6 a leva 3, 9 a leva 5, 13 a leva 10. Contano solo le chiusure: durante l'operazione può andare peggio.
- **Limiti:** in quei minuti lo scarto di prezzo vero è più alto di quello usato; il funding è ignorato (posizioni di poche ore); il controllo «prezzi a caso»
  trova una migliore con t fino a 5,8, quindi un t alto nella scelta non prova nulla.
- Script: `r16_search.py`, `r16_confirm.py`, `r16_explain.py` in `spikes/strategies/src`.

# Primo giro

## Risultati della versione principale
BTC, ETH e SOL, 2020 – 2026-12-22. Guadagno medio per operazione, in percento del valore della posizione.

| Timeframe | Operazioni | Vinte | Costi veri | Costi doppi | Senza costi | t | 2020–23 | 2024–26 |
|---|---|---|---|---|---|---|---|---|
| 5m | 6.756 | 47% | −0,17 | −0,31 | −0,02 | −12,86 | −0,16 | −0,17 |
| 15m | 2.223 | 44% | −0,22 | −0,37 | −0,08 | −5,97 | −0,20 | −0,26 |
| **1h (decide)** | 437 | 45% | **−0,43** | −0,57 | −0,29 | −3,34 | −0,69 | −0,11 |
| 4h | 73 | 38% | −1,14 | −1,28 | −0,99 | −1,97 | −1,44 | −0,61 |

La versione a 1 ora passa **una condizione su sette**, il numero di operazioni. Su 200 serie di entrate in momenti a caso, con le stesse
uscite, tutte hanno fatto meglio, e lo stesso vale per gli altri timeframe.

**Conferma** sulle monete più scambiate di ogni anno (2020–2026, comprese BTC, ETH e SOL): 15m −0,18 su 6.275 operazioni; 1h −0,31 su 1.262;
4h −0,62 su 234. Una sola versione su 39 è positiva (4h, zona stretta: +0,17 su 128 operazioni, t 0,29): è caso.

## Che cosa conta (1h, BTC, ETH e SOL, costi veri)
| Condizioni | Operazioni | Guadagno medio | Senza costi |
|---|---|---|---|
| Solo movimento brusco | 3.343 | −0,30 | −0,15 |
| Brusco e RSI estremo | 1.985 | −0,43 | −0,29 |
| Brusco, RSI e media vicina | 437 | −0,43 | −0,29 |
| Brusco, RSI, **lontano** dalle medie | 1.647 | −0,43 | −0,29 |
| RSI e media vicina, discesa anche lenta | 1.517 | −0,24 | −0,10 |

- **RSI estremo dopo un movimento brusco:** peggiora il risultato, perché più spesso il movimento continua.
- **Media mobile:** vicina o lontana, è uguale.
- **Uscite:** la meno peggio è tenere 24 candele senza stop né obiettivo (−0,13), ma non guadagna e lascia la perdita senza limite.
- **Il contrario** (seguire il movimento) non è stato provato come strategia. Dal 2024 la versione
  a 1 ora, senza costi, è vicina a zero: quindi nemmeno il contrario avrebbe reso.

## Casi come la notte del 28 dicembre 2026
BTC è sceso da 50.469 a 47.616 (−5,7%) in 14 ore, con RSI a 1 ora a 24,7 e il prezzo vicino alla media a 200 ore. Casi simili dal 2020
(solo acquisti, RSI sotto 30, media vicina, 1h): 272 operazioni su BTC, **43% vinte, −0,39% in media**, −0,25% senza costi. ETH: 279, −0,28%.
SOL: 212, −0,06%. Tenendo 24 ore: BTC −0,56%, ETH −0,01%, SOL +0,58% (183 operazioni, t 1,55: non si distingue dal caso, e non era tra
le regole fissate). Questi tagli sono stati guardati dopo.

## Controlli e limiti
- **Prezzi a caso** (candele di BTC con direzione sorteggiata): senza costi −0,02% su 1.512 operazioni a 1 ora, t −0,40: circa zero.
- **Rimbalzo finto:** la regola lo trova, +0,77% a operazione a 1 ora dopo i costi. Se ci fosse un rimbalzo regolare lo vedrebbe.
- **Futuro:** tagliando i dati a metà i segnali non cambiano.
- Prezzi già usati per altre ricerche: conta poco, perché l'esito è negativo.
- Nei crolli lo scarto di prezzo è più alto del normale; qui è quello normale, quindi la realtà sarebbe un po' peggio.
- Provata una regola meccanica, non l'occhio di chi guarda il grafico, il book o le notizie.
- Script: `spikes/strategies/src/r16_bounce.py`.

## Regole fissate prima di vedere i risultati

**Idea dell'utente:** dopo un movimento brusco su un timeframe breve, con il prezzo vicino a una media mobile e l'RSI
basso o alto, aprire contro il movimento per prendere il rimbalzo.

**Cosa cambia rispetto alle prove già bocciate** (rientro dopo un movimento estremo, ricerca 07; rimbalzo sul supporto, 08;
rientri L, M, N e S, 10; Bollinger con RSI, 15): le tre condizioni insieme. L'informazione nuova è la zona delle medie mobili.

**Dati:** perp di BTC, ETH e SOL su Binance, candele da 5 minuti, dal 2020 (SOL da settembre) al 2026-12-22. Sono già stati
guardati per altre idee: un risultato buono qui basterebbe per il Lab, non per i soldi veri. Conferma: le monete più scambiate
di ogni anno (ricerca 15), con candele da 15 minuti.

**Versione principale (1h):**
- **brusco:** la variazione delle ultime 4 candele supera 2,5 volte la sua oscillazione tipica dei 30 giorni prima;
- **RSI(14)** sotto 30 dopo una discesa, sopra 70 dopo una salita;
- **zona:** prezzo entro un quinto dell'escursione media giornaliera (ATR 14 giorni) da almeno una fra: media a 200 del
  timeframe, medie a 50, 100 e 200 a 4 ore, medie a 50, 100 e 200 giorni;
- **entrata** contro il movimento all'apertura della candela dopo; **obiettivo:** metà del movimento recuperata;
  **stop:** alla stessa distanza dall'altra parte; **tempo massimo:** 24 candele. Una posizione alla volta per moneta;
- se stop e obiettivo cadono nella stessa candela da 5 minuti vale lo stop; se il prezzo salta lo stop si esce all'apertura.

**Timeframe:** 5m, 15m, 1h, 4h. **Vicine, su ogni timeframe:** movimento oltre 3,5; RSI 20/80; zona larga la metà; uscita sulla media
a 20 candele; senza stop né obiettivo, 24 candele; entrata solo dopo una candela che chiude nel verso del rimbalzo; solo nel verso
della media a 200 giorni. **Per capire cosa conta:** solo il movimento brusco; movimento e RSI; movimento e RSI
lontano dalle medie.

**Aggiunta prima di aprire i dati veri** (visti solo i controlli su prezzi finti e il grafico di BTC del 28 dicembre): il calo di quella notte,
−5,6% in 14 ore, è troppo lento per la condizione «brusco» in 4 candele. Due versioni in più, senza quella condizione: **RSI e zona**,
e **solo RSI**. Il movimento da recuperare a metà è quello dal massimo (o minimo) delle ultime 24 candele.
In tutto 52 versioni.

**Costi:** 6,5 punti base per lato su BTC ed ETH, 8,5 sulle altre, più il funding. Sempre anche doppi e a zero.

**Per passare, la versione principale deve avere tutte e sette:** almeno 100 operazioni; guadagno medio positivo con t sopra 2 (le
operazioni dello stesso giorno contano come una); positivo a costi doppi; positivo sia nel 2020–23 sia nel 2024–26; positivo su almeno
2 monete su 3; almeno 5 vicine su 7 positive; meglio del 95% di entrate in momenti a caso con le stesse uscite.
Un'altra versione scelta dopo deve superare t 3,3 (52 prove). La zona delle medie serve solo se fa meglio di «lontano dalle medie».

**Controlli:** su prezzi a caso il guadagno senza costi deve essere circa zero; su un prezzo finto che rimbalza davvero la regola deve guadagnare.

## Secondo giro: i parametri li sceglie il computer (regole scritte prima dei risultati)
**Obiezione dell'utente:** i parametri erano sbagliati; bisogna entrare dove la gente va in panico, accontentarsi di rimbalzi anche minimi e
cercare conferme sui timeframe lunghi, con supporti e resistenze.

**Cosa cambia:** panico misurato con volumi e posizioni chiuse a forza, livelli dei timeframe lunghi, obiettivi piccoli, ordini limite in attesa
sotto il prezzo con le commissioni più basse, e soglie scelte dai dati invece che da me.

**Tutte le combinazioni di** (BTC, ETH e SOL, candele da 5m, 15m e 1h):
- **movimento** in 4 candele: qualunque, oltre 2,5, 4 o 6 volte il normale; **RSI(14):** qualunque, 30/70, 20/80 (almeno uno dei due è richiesto);
- **panico:** nessuno; volume delle 4 candele almeno 3 volte la media dei 30 giorni; open interest sceso di almeno il 2% nelle 4 candele;
- **zona** entro un quinto dell'escursione giornaliera: nessuna; supporto o resistenza (ultimi 12 punti di svolta a 4 ore e a 1 giorno, 10 candele per
  lato, noti solo 10 candele dopo); medie mobili del primo giro;
- **conferma lunga:** nessuna; nel verso della media a 50 giorni; RSI a 4 ore sotto 35 o sopra 65;
- **verso:** entrambi, o solo acquisti dopo i crolli;
- **entrata:** a mercato; ordine limite più in là di un quarto del movimento, valido 4 candele; dopo la prima candela di rimbalzo;
- **obiettivo:** 10%, 25%, 50% o 100% del movimento; **stop:** 50%, 100% o 200%; tempo massimo 24 candele.
  Il movimento è il maggiore fra quello delle 4 candele e la distanza dall'estremo delle ultime 24.

**Costi:** mercato 6,5 o 8,5 punti base; ordini limite (entrata in attesa e obiettivo) 1,5. Un ordine limite vale solo se il prezzo lo supera di 2 punti base.

**Scelta** solo sul 2020–2023: per ogni timeframe la combinazione con il t più alto, almeno 100 operazioni. **Verifica** una volta sola sul 2024 – 22 dicembre
2026, con una posizione alla volta. Passa se: almeno 60 operazioni, guadagno medio positivo con t sopra 2,2, positivo a costi doppi e su almeno 2 monete su 3.
Si guarda anche come vanno, tutte insieme, le 100 migliori della scelta. **Controllo:** la stessa ricerca su prezzi a caso, per sapere
quanto è bella la migliore per pura fortuna.

## Terzo giro: conferma su altre monete (regole scritte dopo il secondo giro e prima di aprire questi dati)
Nel secondo giro nessuna delle tre scelte passa. Però le versioni di **panico estremo** (oltre 4–6 volte il normale, solo acquisti, obiettivo piccolo, stop
largo) restano spesso positive anche nel 2024–2026. Averlo visto brucia BTC, ETH e SOL: servono altre monete.

**Dati:** candele da 5 minuti delle altre monete che ogni anno erano fra le dieci più scambiate dell'anno prima (ricerca 15), 2021 – novembre 2026,
comprese quelle crollate (LUNA). Ogni moneta conta solo nei suoi anni. Non sono serviti a scegliere nulla nel secondo giro.

**Cinque regole, nessuna modifica possibile dopo** (tempo massimo 24 candele, obiettivo e stop in parti del movimento):
1. 5m: movimento oltre 6, RSI sotto 20, volume triplo, RSI a 4 ore sotto 35, solo acquisti, a mercato, obiettivo 10%, stop 200%.
2. 15m: RSI sotto 20, vicino a un supporto, sopra la media a 50 giorni, solo acquisti, ordine limite, obiettivo 10%, stop 200%.
3. 1h: movimento oltre 4, vicino a una media, entrambi i versi, a mercato, obiettivo 10%, stop 100%.
4. 15m: movimento oltre 4, RSI a 4 ore sotto 35, solo acquisti, ordine limite, obiettivo 25%, stop 200%. **Scelta da me dopo la verifica.**
5. 15m: movimento oltre 6, solo acquisti, ordine limite, obiettivo 25%, stop 200%. **Scelta da me dopo la verifica.**

**Per passare, tutte:** almeno 60 operazioni; media positiva con t sopra 2,33 (cinque prove); positiva a costi doppi; positiva sia nel 2021–23 sia nel
2024–26; più di metà delle monete positive; ancora positiva togliendo il giorno migliore.
