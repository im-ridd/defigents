# Strategie più veloci di un'ora: cosa regge i costi (2026-12-22)

## Domanda
Esiste una strategia più veloce del breakout a 1 ora ([ricerca 06](06-strategia-breakout-1h.md)) con una logica
economica e un guadagno dopo i costi?

**Risposta: con ordini a mercato, no.** Nessuna delle idee provate regge fuori dal periodo in cui è stata scelta.

## Il vincolo: i costi
Aprire e chiudere a mercato su Hyperliquid costa circa **13 punti base** su BTC ed ETH (0,045% per lato più lo spread
stimato) e circa 17 sulle altre monete. Sotto le 4 ore il vantaggio lordo misurato è quasi sempre tra −5 e +10 punti
base: i costi lo superano.

## Fonti
| Idea | Fonte | Cosa dice sui costi |
|---|---|---|
| Orario: long dalle 21 alle 23 UTC | [Quantpedia 2022](https://quantpedia.com/are-there-seasonal-intraday-or-overnight-anomalies-in-bitcoin/), [2023](https://quantpedia.com/the-seasonality-of-bitcoin/) | Non li cita; periodo difficile nel 2022–2023 |
| Lunedì asiatico, dalla domenica sera di New York | [Concretum](https://concretumgroup.com/seasonality-in-bitcoin-intraday-trend-trading/) | Risultati al lordo dei costi; regole non pubblicate |
| Momentum intraday di Bitcoin | [Shen, Urquhart, Wang](https://centaur.reading.ac.uk/100181) | Letto solo il riassunto |
| Orologio di New York dopo gli ETF | [Schmidt, Kraft](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=7384239) | Dal riassunto: l'ora predice volume e volatilità, non la direzione |
| Rottura del canale su molte monete | [Zarattini, Pagani, Barbon](https://concretumgroup.com/catching-crypto-trends-a-tactical-approach-for-bitcoin-and-altcoins/) | Al netto dei costi, ma su candele giornaliere |

Reddit non è leggibile dagli strumenti automatici (blocca l'accesso) e non è stato usato.

## Metodo
- Candele a 15 minuti di BTC ed ETH (perp di Binance, 2020 – 15 dicembre 2026) e a 1 ora di altre otto monete.
- **Scelta** solo su febbraio 2024 – gennaio 2026. Poi una sola verifica, a parametri fissati, su 2020–2023; il 2026
  era già stato visto con la ricerca 06 e vale come riferimento.
- Per i 15 minuti un simulatore di ricerca semplificato (stop dentro la candela, 13 punti base a operazione, 16 se esce
  sullo stop, niente funding). Per il breakout a 1 ora il motore di backtest del progetto.

## Risultati
| Idea | Prove | Esito |
|---|---|---|
| Long 21–23 UTC | regola pubblicata | Lordo +9/+16 pb fino al 2025 (circa zero nel 2022–23), **−5/−8 pb nel 2026**: non copre i costi |
| Momentum della sessione di New York | 6 varianti | Segno instabile da un anno all'altro |
| Momentum semplice da 1 a 24 ore | 21 varianti | Fino a 4 ore di durata quasi sempre sotto i costi; oltre, instabile |
| "Noise area" ancorata alla giornata | 576 | 5 positive in tutti e quattro i casi di scelta |
| Rottura dell'apertura, con filtro sul volume | 576 | 3 su 576 |
| Rottura dopo compressione della volatilità | 324 | 1 su 324 |
| Rientro dopo un movimento estremo | 108 | 0 su 108, tutte in perdita |
| Rottura del canale a 15 minuti | 480 + 75 | L'unica zona positiva nella scelta; **bocciata in verifica** |
| Funding estremo, contro la folla | 6 varianti | Positivo solo con soglia 3 e 24 ore, mai statisticamente solido |
| Altcoin in ritardo su BTC | 8 varianti | Segno instabile |
| Forza relativa tra monete (neutrale al mercato) | 5 varianti | Buona fino al 2024, **sparita nel 2025–2026** |

### Il candidato a 15 minuti bocciato
Canale di 48 ore in entrata, 4 ore in uscita, filtro EMA 75 a 4 ore, stop 3 ATR; circa 15 operazioni al mese per
mercato, tenute in mediana 6 ore. Somma dei risultati in multipli del rischio per operazione (R):

| | 2020–21 | 2022–23 | 2024 (scelta) | 2025 (scelta) | 2026 |
|---|---|---|---|---|---|
| BTC | +7 | −25 | +4 | +2 | −36 |
| ETH | +35 | −12 | +53 | +51 | −6 |

In media perde da 9 a 22 punti base a operazione in tutti i periodi fuori dalla scelta. Non si pubblica.

## Più mercati invece di candele più corte
Breakout a 1 ora v1, parametri invariati, su otto monete mai usate per sceglierlo (rendimento, spread raddoppiato;
periodi da febbraio a gennaio, il 2020 da aprile, il 2026 fino al 15 dicembre):

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|
| **SOL** | – | +27% | +7% | +18% | +1% | +25% | −7% |
| DOGE | – | +64% | −20% | −22% | +27% | +40% | −26% |
| AVAX | – | +38% | 0% | +3% | +11% | +31% | −13% |
| SUI | – | – | – | – | +9% | +56% | +8% |
| XRP | +3% | −5% | −10% | −21% | −6% | +29% | −25% |
| BNB | −25% | +41% | +4% | −17% | −11% | +25% | −26% |
| LINK | +11% | −5% | −14% | −11% | −25% | +16% | −17% |
| HYPE | – | – | – | – | – | – | −6% |

- In media il breakout guadagna negli anni con trend ampi (2021, 2025) e perde o resta fermo negli altri.
- **Aggiunto solo SOL**: terzo mercato per liquidità e positivo in cinque periodi su sei (SUI è sempre
  positivo, ma ha solo tre periodi). È comunque una scelta fatta
  guardando i risultati, quindi un po' ottimistica.
- Le monete sono quelle liquide oggi: chi è sparito nel frattempo manca, e questo migliora i numeri.
- I mercati si muovono insieme: tre bot non sono tre prove indipendenti.

## Cosa potrebbe cambiare la risposta
- **Ingressi con ordini limite** (0,015% invece di 0,045%): costi circa quattro volte più bassi, ma servono ordini che
  restano in attesa e un modello onesto di quando vengono eseguiti. Oggi i bot entrano solo a mercato.
- **Raccolta del funding** su due gambe (Agents 5): guadagna senza indovinare la direzione.
