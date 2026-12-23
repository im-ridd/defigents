# Ricerca 09 — Funding fra piattaforme (Agents 5)

- **Data:** 2026-12-23
- **Domanda:** quanto avrebbe reso, tolti i costi, stare short dove il funding è alto e long dove è basso sulla stessa
  coin? E quanto conta avere più piattaforme?
- **Codice:** [spikes/funding](../../spikes/funding/README.md), solo dati pubblici.

## In breve
1. **Il guadagno lordo c'è (7–16% annuo sul capitale), ma con ordini a mercato i costi ne mangiano una buona parte:**
   nelle combinazioni migliori resta circa il 10%, nelle altre fra −2 e 7%, quasi tutto nella seconda metà del periodo.
   Per confronto, il 2026-12-23 un deposito di USDC su Aave, Spark o Fluid (Ethereum) rende il 3,6–5,2%.
2. **Contano più i costi del numero di piattaforme.** Con ordini a mercato, passare da Hyperliquid + Pacifica a cinque
   DEX non ha migliorato il netto. Con ordini limite sempre eseguiti (ipotesi ottimistica) si arriva al 13–16%.
3. **Il risultato è fragile:** 90 giorni, 30 coin, e senza una sola coin (WLFI) il netto delle combinazioni migliori scende
   da circa 10% a 5–6%.
4. **Servono protezioni sui dati:** su Extended il mercato INIT ha lo stesso prezzo da tre mesi e un funding normale: è
   stato tolto (`DELISTED`), ma i suoi dati si leggono ancora. Una strategia ingenua ci
   avrebbe lasciato una gamba scoperta mentre la coin faceva anche ±50% in un giorno.

## Metodo
- **Dati:** funding orario dal 2026-09-24 al 2026-12-23 delle 30 coin più scambiate su Hyperliquid, letto da Hyperliquid,
  Pacifica, Extended, Lighter, Aster e Binance (riferimento). Le medie del 9–23 dicembre di Lighter, Aster e Binance
  coincidono, a pochi punti, con quelle salvate dall'app in produzione.
- **Scelta senza guardare avanti:** ogni giorno si prende lo spread medio degli ultimi 3 o 7 giorni; si entra se, tolti i
  costi spalmati su due settimane, supera il 10% annuo; si esce sotto il 3%. Cinque posizioni alla volta, spread oltre il
  100% annuo esclusi. INIT esclusa del tutto.
- **Capitale:** leva 2 su ogni gamba, quindi il rendimento è sull'intero capitale diviso fra le piattaforme.
- **Costi:** commissione taker di base (Hyperliquid 0,045%, Pacifica 0,04%, Extended 0,035%, Aster 0,04%, Lighter 0) più il
  doppio del costo dei book misurato il 2026-12-23 su 1.000 dollari. Compresa la differenza di prezzo fra le due gambe,
  giorno per giorno.

## Risultati (rendimento annuo sul capitale, finestra di 7 giorni)
| Piattaforme | Funding lordo | Netto, a mercato | 1ª metà / 2ª metà | Netto senza WLFI | Netto, solo ordini limite |
|---|---:|---:|---:|---:|---:|
| Hyperliquid + Pacifica | 12,7% | 9,3% | 0,7% / 17,0% | 4,6% | 13,3% |
| Hyperliquid + Lighter | 6,8% | 3,7% | 1,4% / 5,5% | 2,8% | 4,2% |
| Hyperliquid + Extended | 6,9% | 1,5% | −0,8% / 2,5% | 1,8% | 10,8% |
| Hyperliquid + Aster | 7,4% | −2,3% | 0,9% / −8,5% | −4,1% | 10,9% |
| Hyperliquid + Pacifica + Lighter | 15,2% | 10,2% | 0,9% / 18,8% | 6,4% | 16,3% |
| Hyperliquid + Pacifica + Extended | 14,5% | 10,0% | −0,1% / 18,2% | 5,3% | 12,9% |
| Tutte e cinque | 13,5% | 5,6% | 0,8% / 9,2% | 3,0% | 13,8% |
| Tutte e cinque + Binance | 15,6% | 7,4% | 3,2% / 9,3% | 5,2% | 13,2% |

Con la finestra di 3 giorni le operazioni quasi raddoppiano e il netto a mercato di Hyperliquid + Pacifica + Lighter
scende al 6,8%.

**Spot contro perp** (una piattaforma sola): lo short di BTC, ETH, SOL o HYPE su Hyperliquid ha incassato il 5–10% annuo
sul valore della posizione, prima dei costi. Il capitale è circa 1,5 volte la posizione: 3–6,5% sul capitale.

## dYdX
Scartata: per 1.000 dollari il book costa in mediana oltre l'1%, contro 0,01–0,04% delle altre.

## Limiti
- Un solo periodo, in gran parte di calo; coin scelte per il volume di oggi (chi è esploso di recente è dentro).
- Non si contano: ribilanciare il margine fra piattaforme (depositi, prelievi, attese), liquidazione di una gamba,
  una gamba eseguita e l'altra no, piattaforma ferma, perdita dei fondi su una piattaforma.
- Gli ordini limite "sempre eseguiti" non esistono: il netto vero sta fra le due colonne.
- Commissioni di Lighter, Aster e Binance dalla documentazione o dai valori noti, non da un conto vero.
