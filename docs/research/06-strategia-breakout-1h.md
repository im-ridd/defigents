# Una strategia più frequente: breakout su candele da 1 ora (2026-12-22)

> **Nota del 2026-12-24:** i rendimenti di questa pagina usano la regola vecchia dello stop che segue il prezzo, più
> generosa di quella del bot live. Con quella nuova sono più bassi: vedi [ADR 0044](../adr/0044-strategie-e-bot.md).

## Domanda
Il trend following su 4h fa circa 1,5 operazioni al mese per mercato. Esiste una strategia più attiva che regga i costi
(commissione taker 0,045% per lato, slippage, funding)?

## Metodo
- **Scelta** solo su febbraio 2024 – gennaio 2026, diviso in due metà, su BTC ed ETH con gli stessi parametri.
- **Dati tenuti da parte**, guardati una volta sola a parametri fissati: febbraio – 15 dicembre 2026 e, dalle candele
  del perp di Binance, 2020 – 2023.
- Budget 1000 USDC, rischio medio (1% del budget per operazione), costi della 4-5, ogni periodo riparte da capo.

## Famiglie provate su 1h (rendimento medio dei periodi di scelta)
| Famiglia | Configurazioni | Medio | Positive in tutti e quattro i casi |
|---|---|---|---|
| Rientro sulla media (Bollinger) | 24 | −16,8% | 0 |
| Ritracciamento nel trend (RSI) | 32 | −11,6% | 0 |
| Supertrend | 12 | +0,5% | 1 |
| Momentum (ROC) | 24 | +2,1% | 2 |
| **Rottura del canale (Donchian)** | 48 | **+7,2%** | 8 |

Su 15 minuti le regole già provate (trend e RSI) perdono tra il 13% e il 26% in meno di un anno: le commissioni pesano
troppo.

Attorno alla rottura del canale (altre 114 configurazioni) i canali da 72 a 120 ore sono quasi tutti positivi. Scelta la
più attiva della zona stabile: canale di 72 ore in entrata, 24 in uscita, filtro EMA 75 su 4h, stop 2 ATR, trailing 6 ATR.

## Risultati (rendimento, massimo drawdown)
| Periodo (da febbraio) | Breakout BTC | Breakout ETH | Trend 4h BTC | Trend 4h ETH |
|---|---|---|---|---|
| 2020 (da aprile), da parte | +20,7% (13%) | +33,3% (11%) | −5,9% (8%) | +31,5% (5%) |
| 2021, da parte | −8,3% (22%) | +17,0% (18%) | +1,2% (4%) | +6,7% (5%) |
| 2022, da parte | +48,9% (9%) | +14,0% (16%) | +5,8% (5%) | −0,2% (3%) |
| 2023, da parte | +7,9% (13%) | −10,6% (19%) | +3,0% (3%) | +1,4% (5%) |
| 2024, scelta | +21,2% (16%) | +13,2% (24%) | +6,6% (5%) | −2,8% (5%) |
| 2025, scelta | +12,1% (12%) | +36,0% (12%) | +3,6% (4%) | +7,2% (3%) |
| **2026, da parte** | **+3,1% (28%)** | **−14,4% (24%)** | −0,1% (5%) | +9,2% (6%) |

Circa 7–8 operazioni al mese per mercato, tenute in mediana 18–22 ore; vince circa una su quattro (una su cinque nel 2026).

## Cosa se ne ricava
- È più attiva e su sette anni ha reso di più del trend following, con un drawdown in media quasi quattro volte più grande.
- **La verifica più recente è negativa** nel complesso: un vantaggio che si sta riducendo o un anno sfavorevole, i dati
  non lo distinguono. Non è pronta per i soldi veri.
- I parametri non vanno ritoccati guardando il 2026: quel periodo ormai è stato visto. La prova nuova è il paper.
- I risultati di anni diversi non sono indipendenti tra BTC ed ETH, che si muovono insieme.
