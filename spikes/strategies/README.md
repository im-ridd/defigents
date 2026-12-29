# Spike: nuove strategie per Agents (ricerca 10)

Prototipo usa e getta, solo dati pubblici e nessuna chiave. Risultati in
[docs/research/10-nuove-strategie.md](../../docs/research/10-nuove-strategie.md): 26 idee in due giri, A–E e F–Z. I dati
scaricati e i risultati stanno in `output/` (fuori da git, circa 500 MB); ogni script che scarica riprende da dove era
rimasto. I comandi si lanciano da questa cartella.

## Dati
1. `node src/fetch-majors.ts`: BTC, ETH e SOL a 5 minuti dal 2020, funding e prezzi spot dal 2017.
2. `node src/fetch-daily.ts`: candele giornaliere e funding di tutti i perp USDT di Binance, compresi quelli tolti dal
   listino (circa 15 minuti). `node src/check-panel.ts` cerca buchi e cambi di valore.
3. `node src/fetch-hyperliquid.ts`: candele di tutti i perp di Hyperliquid, compresi i 58 tolti dal listino, e il loro
   funding: fino al 2026-04-03 dal file di statistiche di Hyperliquid, dopo dall'API (circa mezz'ora, per i suoi limiti).
4. `node src/fetch-minutes.ts BTC` (anche ETH e SOL): candele da un minuto nei soli giorni laterali, per la griglia.
5. `node src/fetch-hourly.ts`: candele orarie delle 291 monete state fra le più scambiate all'inizio di un mese.
6. `node src/fetch-context.ts small`, `interest`, `unlocks`: MVRV, stablecoin, flussi degli ETF e volatilità; open interest a
   5 minuti di BTC, ETH e SOL; calendari degli sblocchi di oggi.
7. `python -I src/archived_unlocks.py <cartella>`: i calendari degli sblocchi com'erano pubblici a quel tempo, dalle copie di
   Internet Archive (una alla volta e con pause: rifiuta chi va veloce).
8. `node src/fetch-options.ts`: le opzioni su BTC scambiate su Deribit, che ha solo gli ultimi due anni.

## Controlli dei simulatori
- `node src/validate.ts BTC` (o ETH): la strategia Trend following riscritta sul conto di questo spike (`book.ts`) contro il
  motore di `packages/strategies`.
- `python -I src/check_carry.py output`: la candidata A riscritta da zero in un altro linguaggio.
- `node src/check-grid.ts`: la griglia su due percorsi fatti a mano e su un prezzo casuale, dove non deve guadagnare.
- `node src/check-market.ts`: il conto su un mercato solo (`market.ts`) su dieci percorsi fatti a mano.
- `python -I src/check_ladder.py BTC` (anche ETH e SOL): il DCA riscritto da zero in Python.
- `node src/check-lab.ts`: le regole vere della prova nel Lab (`packages/strategies/src/basket`, ADR 0048) contro il
  simulatore di A, lunedì per lunedì e giorno per giorno.

Per la verifica di Agents 7 (13 settimane) servono i dati nuovi: spostare la data di fine in `panel.ts`, `fetch-daily.ts` e
`fetch-hyperliquid.ts`, togliere da `output/` le cartelle `daily/` e `hyperliquid/daily/` e `funding-december.json`, poi
riscaricare e rilanciare `check-lab.ts` e `run-paper.ts hyperliquid`.

## Primo giro
- `node src/existing.ts <strategia> <coin>`: le strategie già nel Lab con il motore vero, un anno alla volta.
- A, funding fra monete:
  - `node src/run-carry.ts main` e `neighbours`: la versione principale e le vicine, sui dati di Binance;
  - `node src/run-carry-risk.ts stops`, `small`, `placebo`: stop per moneta, capitali piccoli, classifiche a caso;
  - `node src/run-hyperliquid.ts carry` e `weekdays`: prezzi, volumi e funding di Hyperliquid;
  - `node src/run-paper.ts binance` e `hyperliquid`: la versione proposta per il paper;
  - `node src/run-carry-checks.ts ties`, `market`, `weights`, `ranking`, `venues`, `phases`: le domande più piccole.
- B, trend su un paniere: `node src/run-trend.ts main`, `neighbours`, `single`.
- C, rimbalzo sugli indici: `node src/run-ibs.ts`.
- D, short delle nuove quotazioni: `node src/run-listings.ts`; `node src/run-hyperliquid.ts listings`.
- E, griglia: `node src/run-grid.ts main`, `neighbours`, `minutes`.

## Secondo giro
Ogni prova passa da `idea.ts`, che controlla le sette condizioni e salva `output/second-<lettera>.json`.
- `node src/run-adaptive.ts` (F); `node src/run-cross.ts G` (anche K e Z); `node src/run-hedged.ts H` (anche I, Q e X).
- `node src/run-pairs.ts scores`, poi `main`, `twice`, `leverage`, `fifty`, `fixed` e `without`, poi `judge` (J). I pezzi
  restano in `output/pairs/`: per rifarli vanno tolti.
- `node src/run-single.ts L` (anche M, N e O); dopo L, `node src/run-residual.ts` aggiunge la sua quarta vicina.
- `node src/run-options.ts P` (anche V); `node src/run-context.ts R` (anche S, T, U e W: S vuole circa 600 MB di memoria).
- `node src/run-learning.ts BTC` (anche ETH e SOL, qualche minuto l'una), poi `judge` (Y).

Controlli decisi dopo i risultati:
- `node src/run-second-checks.ts`: W e la media del prezzo, P e la stessa esposizione tenuta ferma, ogni idea con gli otto bot.
- `node src/run-ladder-coins.ts`: P sulle dieci monete più scambiate di ogni gennaio.
- `node src/run-second-robust.ts momentum`, `together`: G sui prezzi di Hyperliquid; tutte le idee insieme.
- `node src/run-unlock-checks.ts known`, `control`, `stop`, `seven`, `hyperliquid`: X con i calendari di allora, contro monete
  della stessa età, con uno stop, su Hyperliquid.
- `node src/check-options.ts`: V ai prezzi veri delle opzioni e dal 2021.

## Dopo la ricerca 10: Ichimoku (2026-12-27)
Chiesta dall'utente; regole in testa allo script, scritte prima dei risultati. Non ancora in un documento.
- `node src/run-ichimoku.ts coins`, `majors`, `stocks`: 50 perp al giorno, BTC/ETH/SOL a 1 giorno, 4 ore e 1 ora, i 30 titoli del
  Dow Jones del 2010 (li scarica da Yahoo).
- `node src/run-ichimoku.ts closer years`, `neighbours`, `placebo`, `hyperliquid`: l'uscita sulla Kijun, scelta dopo i primi risultati.
- `python -I src/check_ichimoku.py output`: la stessa versione riscritta da zero.
- `node src/run-ichimoku.ts trial`: la prova del Lab giorno per giorno sui prezzi di Hyperliquid ([Agents 10](../../docs/piani/fase-agents-10.md)),
  con lo stop di sicurezza: +17,0% l'anno, discesa 23,9%. `closer hyperliquid` dà +12,5% e 36,7% perché riusa il posto di una
  posizione chiusa solo il giorno dopo; senza il limite di dieci posizioni i due conti coincidevano.
- `node src/run-ichimoku.ts lab`: le regole dell'app (`packages/strategies/src/ichimoku`) sugli stessi dati, operazione per operazione.
- Il 2026-12-27 il funding è passato dal valore d'ingresso a quello del giorno: i risultati detti prima erano più alti (+19,0% e +14,3%
  su Hyperliquid; su Binance quasi uguali, +28,0% invece di +28,1%). `check_ichimoku.py` ha ancora il conto vecchio.

## Confronti (dopo le prove)
- `node src/combine.ts paper-binance paper-hyperliquid`: ogni candidata con le strategie che ci sono già.
- `node src/tables.ts` e `node src/second-tables.ts`: le tabelle del documento, per anno e per fase di mercato.

## Ricerca 14: canali (2026-12-28)
Risultati in [docs/research/14-canali.md](../../docs/research/14-canali.md). Serve Python con numpy.
- `python src/run_channels.py main`: BTC, ETH e SOL, la versione principale e le vicine; poi `likeness`, la correlazione.
- `python src/run_channels.py coins` (circa due minuti) e `grid`: tutte le monete, tutte le combinazioni.
- `python src/run_channels.py random` e `perfect`: i controlli, su prezzi a caso e su un canale finto.
- `python src/run_channels.py intraday` (circa un minuto) e `tosses`: candele da 5, 15 e 30 minuti, e il loro controllo.

## Ricerca 15: più timeframe, più monete, mercati tradizionali, AI (2026-12-28)
Risultati in [docs/research/15-strategie-su-piu-mercati.md](../../docs/research/15-strategie-su-piu-mercati.md). Serve Python con numpy e pandas; ogni passo sta in uno o due minuti.
- `python src/r15_fetch.py histdata`, `coins15`, `premium`, `spot`, `shares`, `events`, poi `python src/r15_shares.py`: scarica i dati e mette da parte quelli della prova finale.
- `python src/r15_checks.py account`, `future`, `planted`, `random BTC days`, `random BTC tosses`: i controlli.
- `python src/r15_run.py majors BTC ETH SOL`, `trad SPX GOLD EURUSD`, `top <k> <parti>`; `python src/r15_old.py study <mercati>`;
  `python src/r15_panel.py build`, `coins`, `shares`; poi `python src/r15_judge.py`: lo studio e il giudizio. `r15_doubt.py` guarda B10 da vicino.
- `python src/r15_ai.py prepare`, `random`, `rules <file>`, `genetic real`; `r15_trust.py` e `r15_trust_more.py`: l'AI.
- `python -W ignore src/r15_final.py floor`, `coins`, `single <k> <parti>`, `shares`, `trad <mercati>`, `ai-trad <mercati>`, `ai-spot <k> <parti>`; poi `r15_verdict.py coins`, `shares`, `trad`, `ai`,
  `trust`: la prova finale, **già usata il 2026-12-28: quei prezzi non sono più mai visti**. Con `rehearsal` in fondo gira sui dati di studio.
- `r15_after.py` e `r15_enough.py`: spiegazioni cercate dopo la prova finale.

## Ricerca 16: rimbalzi dopo i movimenti bruschi (2026-12-28)
Risultati in [docs/research/16-rimbalzi-dopo-movimenti-bruschi.md](../../docs/research/16-rimbalzi-dopo-movimenti-bruschi.md). Usa i dati della ricerca 15.
- `python src/r16_bounce.py majors <timeframe>`, `top <timeframe>`, `check`, `check more`: lo studio, la conferma sulle altre monete, i controlli.
- `python src/r16_search.py <5m|15m|1h>` (con `random <seme>`: prezzi a caso; seme da 900: con un rimbalzo vero): i parametri li scelgono i dati.
- `python src/r16_confirm.py fetch`, poi `5m`, `15m`, `1h`: cinque regole fisse su altre 27 monete. `r16_explain.py`: giorni peggiori e leva.

## Ricerca 17: fasi di mercato
Risultati in [docs/research/17-fasi-di-mercato.md](../../docs/research/17-fasi-di-mercato.md). In `output/r17/raw/` vanno i file della libreria di French (`french/*.zip`), gli indici di
Yahoo (`yahoo/*.json`) e `btc.csv` di Coin Metrics; servono anche i risultati salvati delle ricerche 10, 14, 15 e 16.
- `python src/r17_data.py`: storie lunghe in `daily.pkl`. `python src/r17_when.py`: blocco 1.
- `python src/r17_known.py pairs 300` (blocco 2) e `switch 300`; `python src/r17_switch.py stocks 200` (anche `btc` e `btc-from-stocks`): blocco 3.
- `node src/r17-trades.ts breakout BTC 1` (ogni bot e moneta, costi 1 o 2), poi `python src/r17_doubt.py`, `r17_calm.py`, `r17_others.py` (prima `run 0 2` e `run 1 2`), `r17_end.py`.
- `python -I src/r17_check.py`: il risultato principale rifatto da zero.

## Ricerca 18: parametri per fase
Risultati in [docs/research/18-parametri-per-fase.md](../../docs/research/18-parametri-per-fase.md). Usa i dati delle ricerche 15 e 17.
- `python src/r18_bars.py majors`, `coins 0 2`, `coins 1 2`, `trad 0 1`: le candele in `output/r18/bars/` (1,4 GB, si rifanno in un minuto: cancellarle dopo l'uso).
- `node src/r18-check.ts`: il simulatore contro il motore dell'app. `node src/r18-grid.ts <famiglia> [real] [15m,...]`: tutte le versioni di una famiglia; le parti
  di `breakout` vanno unite in `grid-breakout.json`.
- `node src/r18-choose.ts`: la scelta e la verifica. `r18-others.ts`: altre monete e mercati tradizionali. `r18-worth.ts`: quanto valgono filtro e numeri.
- `python src/r18_bars.py fake <seme>` e `node src/r18-grid.ts <famiglia> <seme>`: le storie finte, pronte ma non eseguite.

## Ricerca 19: ingressi e gestione della posizione
Risultati in [docs/research/19-ingressi-e-gestione.md](../../docs/research/19-ingressi-e-gestione.md). Le candele vanno in `output/r18/bars/`, da cancellare dopo l'uso.
- `python src/r19_bars.py majors`, `coins 0 2`, `coins 1 2`, `trad 0 2`, `trad 1 2`: candele da 1 ora con dentro quelle corte.
- `node src/r19-look.ts` (vuole `r18_bars.py majors`): da dove vengono i guadagni di oggi. `r19-check.ts`: confronto con la ricerca 18.
- `python src/r19_bars.py fake 1` e `node src/r19-random.ts 1`: prezzi casuali, nessun metodo deve guadagnare.
- `node src/r19-judge.ts`: scelta e verifica; con dei nomi di varianti in fondo guarda quelle.

## Ricerca 20: mercato agitato
Risultati in [docs/research/20-strategie-per-mercato-agitato.md](../../docs/research/20-strategie-per-mercato-agitato.md).
- `python src/r20_look.py`: le strategie già provate nei soli giorni agitati.
- `python src/r20_fast.py`, `r19_bars.py majors` e `coins`, poi `node src/r20-fade.ts`: la scelta della regola B sui prezzi già usati.
- `python src/r20_fetch.py list`, poi `0 3`, `1 3`, `2 3`: 1,3 GB di candele in `output/r20/unseen/`. **Usate il 2026-12-28: non sono più mai viste.**
- `python src/r20_open.py known`, `random 1,2`, `scale 40 50`: controlli; `part <k> 3` e `verdict`: la verifica. `r20_after.py`: la regola B in soldi.

## Ricerca 21: rischio rendimento sopra 1 a 3
Risultati in [docs/research/21-rischio-rendimento.md](../../docs/research/21-rischio-rendimento.md). Con le candele di `r19_bars.py`: `node src/r19-judge.ts "room of 3R" "goal at 3R" "stop or 3R"` e `node src/r21-fade.ts`
(prima `python src/r20_fast.py`).

## Ricerca 22: l'Eye test fatto da Claude
Risultati in [docs/research/22-occhio-di-claude.md](../../docs/research/22-occhio-di-claude.md). `python src/r22_sheets.py` disegna i grafici anonimi, `r22_answers.txt` contiene le risposte, `r22_score.py` il primo
verdetto, `r22_rule.py` l'albero (`r22_tree.json`), `r22_open.py check | known | fake | phases` il secondo.

## Ricerca 23: tutti i dati a breve termine
Risultati in [docs/research/23-tutti-i-dati-a-breve.md](../../docs/research/23-tutti-i-dati-a-breve.md). Nell'ordine: `r23_fetch.py` (dati), `r23_table.py` (informazioni), `r23_measure.py` (passo 1), `r23_model.py fit | speak | bot`
(con il Python di `output/r23/venv`, che ha LightGBM), `r23_second.py choose | prove`, e i controlli `r23_check.py`, `r23_doubt.py`, `r23_luck.py`.
I quattro controlli finali: `r23_stop.py`, `r23_costs.py`, `r23_book.py`, `r23_last.py`. **Le monete di `r23_last.json` sono state usate il 2026-12-29: non sono più mai viste.**

## Agents 12: il filtro «Bitcoin calmo» dell'app contro la ricerca 17
- `python src/a12_closes.py`, poi `node src/a12-swings.ts`: la misura dell'app giorno per giorno contro quella della ricerca.
- `node src/a12-proof.ts <breakout|support-resistance> <BTC|ETH|SOL> [free]`: le operazioni con e senza filtro, una per una. Con `free` senza le pause dopo le perdite: non
  deve restare niente da spiegare.

## Agents 14: gli avvisi dell'app contro la ricerca 25
- `python src/a14_export.py`, poi `node src/a14-proof.ts`: le uscite dal canale, una per una. `r25_new.py`: le venti monete più scambiate mai guardate prima.
- `node src/a14-breakouts.ts <breakout|nearest-level> <BTC|ETH|SOL>`: gli avvisi dei breakout contro il backtest. `node src/a14-window.ts` con gli stessi argomenti: uguali leggendo
  solo le ultime 2.000 candele.
- `node src/a14-replay.ts 14`: il lavoro vero del worker sui prezzi pubblici degli ultimi 14 giorni, senza salvare niente.
