# Ricerca 19 — Ingressi e gestione della posizione più precisi

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** come cambiare il metodo operativo per essere più precisi? Quattro metodi: ingresso in due tempi, ingresso a 5 minuti, incasso parziale, trailing stop.
- **Base:** [ricerca 17](17-fasi-di-mercato.md) e [ricerca 18](18-parametri-per-fase.md): segnali di Breakout e Support & resistance a 1 ora, solo con BTC calmo, parametri di oggi.
- **Codice:** `spikes/strategies/src/r19*`, solo dati già sul computer.
- **Stato:** in corso. Le regole qui sotto sono fissate prima dei risultati.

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
