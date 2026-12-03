-- Exchanges as chains of the `cex` namespace (Fase 8a, ADR 0027): the coins held on an exchange
-- are its tokens (`cex:htx/token:BTC`), so snapshots, prices and assets refer to these rows.
INSERT INTO chains (id, name, family) VALUES
  ('cex:htx', 'HTX', 'cex'),
  ('cex:binance', 'Binance', 'cex'),
  ('cex:bybit', 'Bybit', 'cex'),
  ('cex:okx', 'OKX', 'cex')
ON CONFLICT (id) DO NOTHING;
