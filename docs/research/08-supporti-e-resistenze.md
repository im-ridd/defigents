# Ingressi su supporti e resistenze (2026-12-22)

> **Nota del 2026-12-24:** i rendimenti di questa pagina usano la regola vecchia dello stop che segue il prezzo, più
> generosa di quella del bot live. Con quella nuova sono più bassi: vedi [ADR 0044](../adr/0044-strategie-e-bot.md).

## Domanda
L'utente vuole un bot che entri a prezzi calcolati sui livelli del grafico, come farebbe un trader esperto. Quali
regole sui supporti e sulle resistenze guadagnano dopo i costi?

**Risposta: solo la rottura del livello più vicino, nel verso del trend.** Rimbalzi, falsi segnali e ritorni sul
livello perdono. La strategia che ne esce, `support-resistance` v1, è adatta **solo al paper**.

## Come si calcola un livello
Un massimo (o un minimo) è un punto di svolta quando è il più alto (o il più basso) tra le 20 candele da 1 ora prima e
le 20 dopo: si conosce quindi solo 20 ore più tardi, e il bot non usa mai dati futuri. Tra gli ultimi 12 punti di svolta
la **resistenza** è il più vicino sopra il prezzo e il **supporto** il più vicino sotto. Se da una parte non ce n'è
nessuno, vale l'estremo delle ultime 41 candele.

## Idee provate
Candele da 1 ora di BTC, ETH e SOL. **Scelta** solo su febbraio 2024 – gennaio 2026, con un simulatore di ricerca
semplificato. Conta quante combinazioni sono positive in tutte le parti del periodo di scelta.

| Idea | Combinazioni positive ovunque | t mediano |
|---|---|---|
| Rottura e ritorno sul livello | 0 su 108 | −1,1 |
| Rimbalzo sul supporto | 0 su 96 | −4,9 |
| Falsa rottura | 0 su 48 | −11,6 |
| **Rottura del livello più vicino** | 2 su 24 | +1,3 |

## La strategia
- Long quando la candela da 1 ora chiude sopra la resistenza più vicina e il trend a 4 ore (EMA 75) è in salita; short
  nel caso opposto.
- Uscita quando la chiusura rompe l'estremo delle ultime 48 ore dall'altra parte; stop a 2 ATR, trailing a 6 ATR, 1% di
  rischio, leva 3.

## Risultati con il motore di backtest del progetto
Rendimento / perdita massima dal picco, in percento. Periodi da febbraio a gennaio; il 2020 da aprile, il 2026 fino al
15 dicembre. **2024 e 2025 sono il periodo di scelta**: gli altri non hanno guidato i parametri.

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|
| BTC | +16 / 20 | −10 / 28 | +33 / 29 | −21 / 30 | +20 / 27 | −3 / 31 | −26 / 31 |
| ETH | +26 / 22 | +12 / 16 | +7 / 25 | −25 / 27 | −2 / 23 | +30 / 21 | +46 / 25 |
| SOL | – | +49 / 23 | +15 / 26 | +29 / 18 | +7 / 24 | −2 / 24 | +3 / 25 |

A confronto, il solo rendimento di Breakout a 1 ora ([ricerca 06](06-strategia-breakout-1h.md)) con lo stesso motore:

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|
| BTC | +21 | −8 | +49 | +8 | +21 | +12 | +3 |
| ETH | +33 | +17 | +14 | −11 | +13 | +36 | −14 |
| SOL | – | +28 | +9 | +19 | +3 | +26 | −6 |

- Support & resistance guadagna in media circa il 10% l'anno, con 13 periodi positivi su 20; Breakout circa il 14%, con
  16 su 20.
- Opera di più: 12–14 operazioni al mese per mercato contro 7–8, tenute in mediana circa 23 ore. Ne vince circa una su
  quattro.
- Le perdite dal picco arrivano al 31%, e i mercati si contraddicono: nel 2026 ETH fa +46% e BTC −26%.

## Avvertenze
- **Tutti i periodi sono stati guardati**: cambiare ora i parametri vorrebbe dire adattarli ai dati. La prova onesta che
  resta è il paper, da oggi in avanti.
- Il simulatore di ricerca era più ottimista del motore, perché somma i risultati e non ferma il bot al limite di
  perdita. Valgono i numeri del motore.
- Le due strategie si somigliano (entrambe comprano la forza): insieme non dimezzano il rischio.
