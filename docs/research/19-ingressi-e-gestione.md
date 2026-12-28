# Ricerca 19 — Ingressi e gestione della posizione più precisi

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** come cambiare il metodo operativo per essere più precisi? Quattro metodi: ingresso in due tempi, ingresso a 5 minuti, incasso parziale, trailing stop.
- **Base:** [ricerca 17](17-fasi-di-mercato.md) e [ricerca 18](18-parametri-per-fase.md): segnali di Breakout e Support & resistance a 1 ora, solo con BTC calmo, parametri di oggi.
- **Codice:** `spikes/strategies/src/r19*`, solo dati già sul computer.
- **Stato:** finita il 2026-12-28. Le regole sono state fissate e salvate prima dei risultati (commit `63812fb5`).

## In breve
- **Nessuno dei quattro metodi passa.** Per regola resta il metodo di oggi, con il filtro del mercato calmo.
- **Si può vincere più spesso, ma si guadagna meno.** Incassare metà posizione presto porta le vittorie dal 31% al 54% (Breakout) e riduce il guadagno a circa un terzo.
- **Il trailing stop stretto è il peggiore:** chiude troppo presto le poche operazioni che pagano tutte le altre.
- **Il trailing più largo quando si è in guadagno** (9 ATR invece di 6) è l'unico indizio buono, sulle monete. È stato guardato dopo la scelta e non raggiunge la soglia: non è una prova.
- **Entrare meglio non aiuta:** due tempi e ingresso a 5 minuti sulle altre monete vanno peggio di oggi.

## Punto di partenza, già visto (`r19-look.ts`, 2020 – 2026, BTC, ETH, SOL, mercato calmo)
| | Breakout | Support & resistance |
|---|---:|---:|
| Operazioni | 1.162 | 2.238 |
| Vinte | 32% | 27% |
| Guadagno medio delle vinte / perdita media delle perse | +3,33% / −0,98% | +3,37% / −0,98% |
| Media per operazione, dopo i costi | +0,395% | +0,220% |
| Somma di tutte / delle migliori 5 su 100 | +459% / +635% | +493% / +1.270% |

Le operazioni che in 3 ore tornano indietro di mezzo ATR sono il 65 – 69% del totale, ma solo circa metà di quelle molto buone: aspettare sempre un ritorno farebbe perdere le altre.

## Regole fissate prima dei risultati
**Uguale per tutti:** segnale alla chiusura dell'ora, trend a 4 ore, ingressi solo con BTC calmo (soglia 1), rischio massimo 1% del capitale per posizione, tre volte il capitale al
massimo, uscita sul minimo di 24 ore (48 per Support & resistance) o sul segnale opposto, trailing a 6 ATR dove non è scritto altro. ATR è quello a 1 ora. Dentro l'ora il prezzo si segue con
candele da 5 minuti (15 sulle altre monete). Se nella stessa candela si toccano stop e obiettivo, vale lo stop.
**Costi:** come nella ricerca 18; gli obiettivi con ordine limite pagano 0,015% e contano solo se il prezzo li supera di 0,01%. Più il funding vero.

| Metodo | Come funziona | Varianti |
|---|---|---:|
| **1. Due tempi** | Al segnale si apre 0, 1/3 o 1/2 della posizione. Il resto entra, con un ordine stop, se entro 12 ore il prezzo avanza di 0,5, 1 o 1,5 ATR; lo stop di tutto sale a 2 ATR sotto quel prezzo | 9 |
| **2. Ingresso a 5 minuti** | Dopo il segnale si aspetta un ritorno di almeno 0,25 ATR, poi si entra quando una candela breve chiude oltre il massimo degli ultimi 30 o 60 minuti. Vale 4 o 12 ore. Stop a 2 ATR, oppure 0,1 ATR sotto il minimo del ritorno (fra 0,5 e 2 ATR) | 8 |
| **3. Incasso parziale** | Si chiude 1/3 o 1/2 quando il guadagno è 1, 2 o 3 volte il rischio; lo stop del resto rimane, o sale al prezzo d'ingresso | 12 |
| **4. Trailing stop** | (a) quando il guadagno arriva a 1, 2 o 3 volte il rischio, il trailing passa da 6 a 2, 3, 4 o 9 ATR; (b) a 1, 1,5 o 2 volte il rischio lo stop sale al prezzo d'ingresso | 15 |

Per gli short vale tutto al contrario. Come termine di paragone, non come candidato: ingresso immediato con stop a 1 ATR, per separare l'effetto dello stop vicino da quello dell'ingresso.

### Come si sceglie
Solo sul **2020 – 2023**, BTC, ETH e SOL. Il punteggio è il t dei risultati settimanali, medio fra i due bot e fra la variante e le vicine. Per ogni metodo passa alla verifica **una sola
variante**, la stessa per i due bot. Il t non cambia se la posizione è più piccola: conta il guadagno rispetto alle oscillazioni.

### Quando passa
Il confronto è sempre con il metodo di oggi, stesso filtro, **a pari oscillazioni** (i risultati del metodo nuovo sono portati alla stessa variabilità settimanale).
1. **2024 – 2026:** in utile anche a costi doppi e meglio di oggi, in tutti e due i bot.
2. **27 altre monete, mai usate per scegliere:** i due bot insieme meglio di oggi, con t della differenza almeno 2,25 (la soglia tiene conto dei quattro metodi).
3. **Anni:** meglio di oggi in almeno 5 anni su 7, sulle tre monete.
4. **Perdita massima** rispetto al guadagno: non peggiore di oggi, sul 2024 – 2026 e su tutto il periodo.
5. **11 mercati tradizionali:** senza costi, in media non peggiore di oggi.

Se passa un metodo solo, entra nel piano Agents 12. Se ne passano di più, si prova una volta sola la loro combinazione. Se non passa nessuno, resta il metodo di oggi. Le percentuali di
operazioni vinte si mostrano, ma non decidono: si può vincere più spesso e guadagnare meno.

**Limite noto:** i prezzi dal 2020 sono già stati usati in altre ricerche. Un metodo che passa vale una prova nel Lab, non soldi veri.

## Controlli del simulatore
- Con il metodo di oggi ritrova le stesse operazioni della ricerca 18 (3.400 su 3.400), con somme uguali entro l'1,7%.
- Su 21 storie di prezzi casuali, senza costi, nessuna delle 44 varianti guadagna in modo ripetuto. Nelle prime tre l'ingresso a 5 minuti con stop vicino sembrava guadagnare; nelle altre 18 no.

## Risultati
### Le quattro varianti scelte sul 2020 – 2023
Vinte e guadagno: 2024 – 2026, in percentuale del capitale di ogni bot, dopo costi e funding (Breakout / Support & resistance). "Altre monete" è il t della differenza con oggi, a pari oscillazioni.

| Metodo | Variante scelta | Vinte | Guadagno | Altre monete (serve +2,25) | Anni migliori di oggi | Esito |
|---|---|---:|---:|---:|---:|---|
| **Oggi** | trailing 6 ATR | 31% / 27% | +60,5% / +64,9% | – | – | resta |
| **Due tempi** | metà subito, metà a 0,5 ATR | 26% / 23% | +54,2% / +58,1% | −3,28 | 1 su 7 | no |
| **Ingresso a 5 minuti** | 60 minuti, entro 4 ore, stop a 2 ATR | 29% / 27% | +43,1% / +66,8% | −2,36 | 4 su 7 | no |
| **Incasso parziale** | 1/3 a 3 volte il rischio | 33% / 28% | +51,9% / +39,4% | +0,60 | 5 su 7 | no |
| **Trailing stop** | stop al prezzo d'ingresso da 2 volte il rischio | 29% / 26% | +62,0% / +55,8% | −0,43 | 1 su 7 | no |

- Nessun metodo batte oggi in tutti e due i bot nel 2024 – 2026, a pari oscillazioni.
- Stop vicino con ingresso immediato (1 ATR): vinte 19% / 18%, molto peggio di oggi a pari oscillazioni. Lo stop vicino non è precisione: si viene chiusi più spesso.
- Sugli 11 mercati tradizionali, senza costi, i due tempi (+2,6) e lo stop al prezzo d'ingresso (+1,9) vanno meglio di oggi, al contrario delle monete.

### Guardato dopo: spiega, non prova
Varianti non scelte dal metodo, guardate perché l'utente è interessato al trailing stop. Stesse misure.

| Variante | Vinte | Guadagno 2024 – 26 | Altre monete, t della differenza |
|---|---:|---:|---:|
| Trailing stretto: 2 ATR da 1 volta il rischio | 49% / 46% | −3,1% / −27,6% | −2,28 |
| Trailing medio: 3 ATR da 2 volte il rischio | 38% / 33% | +29,4% / +9,7% | −0,70 |
| Metà incassata a 1 volta il rischio, stop al prezzo d'ingresso | 54% / 50% | +23,0% / +17,3% | −1,99 |
| **Trailing largo: 9 ATR da 2 volte il rischio** | 30% / 24% | +74,8% / +86,4% | +1,46 |

Il trailing largo guadagna di più anche a costi doppi, con una caduta massima simile nel 2024 – 2026 (14,0% / 21,3% contro 14,2% / 20,6%). Però a pari oscillazioni batte oggi solo in 3 anni
su 7 e sui mercati tradizionali va un po' peggio. Con differenze così piccole nemmeno il Lab darebbe una risposta in tempi ragionevoli.

**Sui mercati tradizionali il trailing stretto va meglio, prima dei costi:** lì i movimenti proseguono meno. Con quel numero di operazioni i costi contano molto, e dopo i costi non è stato misurato.

## Cosa non è stato fatto
- La combinazione di più metodi: era prevista solo se ne passavano almeno due.
- Lo stop si sposta una volta all'ora, come fanno i bot. Un trailing seguito secondo per secondo dalla piattaforma non è stato provato.
- Sulle altre monete l'ingresso "a 5 minuti" usa candele da 15 minuti, le uniche disponibili.
- Tutti i prezzi dal 2020 erano già stati usati in altre ricerche.
