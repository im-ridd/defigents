# Valori di riferimento degli indicatori (TA-Lib)

Strumento della fase Agents 4-2 ([piano](../../docs/piani/fase-agents-4.md), [ADR 0040](../../docs/adr/0040-sezione-agents-e-motore-delle-strategie.md),
"Numeri: indicatori e ordini"). Fuori dal workspace pnpm: **non entra in CI né nelle dipendenze**. Serve solo a
rigenerare le fixture che i test di `packages/strategies` confrontano con gli indicatori.

- `fetch_candles.py` registra due serie di candele chiuse dall'API pubblica di Hyperliquid (nessuna chiave):
  BTC in 4 ore e ETH in 1 ora, 1000 candele ciascuna, fino al 2026-12-17 00:00 UTC (istante fisso, quindi la
  serie non cambia).
- `generate.py` calcola su quelle serie i valori di riferimento con **TA-Lib 0.8.4** (numpy 2.5.5). Supertrend e
  VWAP non esistono in TA-Lib: lo script li calcola da sé, dalla definizione di TradingView (`ta.supertrend`, sull'ATR
  di TA-Lib) e dalla VWAP di sessione sul prezzo tipico, come seconda implementazione indipendente.

Uscita in `packages/strategies/fixtures/` (`candles-*.json`, `reference-*.json`), che Prettier ignora: i file
restano come li scrive lo script, così una rigenerazione identica non produce differenze.

## Rigenerare (Docker Desktop avviato)

```sh
docker build -t defigents-talib-reference tools/talib-reference
docker run --rm -v "$PWD/packages/strategies/fixtures:/fixtures" defigents-talib-reference \
  sh -c "python fetch_candles.py /fixtures && python generate.py /fixtures"
```

Su Git Bash per Windows anteporre `MSYS_NO_PATHCONV=1` e usare il percorso con la lettera del disco.

Per aggiungere un indicatore: un caso in `CASES` di `generate.py` (con i nomi dei parametri del registro
TypeScript), poi rigenerare. Il test `reference.test.ts` fallisce se un indicatore registrato non ha almeno un caso.
