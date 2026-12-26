-- swap_quote_samples (docs/piani/fase-swap.md, ADR 0056): a GLOBAL table of quotes, no tenant data. The app
-- role only reads it; the worker writes a round at a time through app.record_swap_quotes, owned by
-- defigents_refdata (ADR 0008).
ALTER TABLE swap_quote_samples ADD CONSTRAINT swap_quote_samples_values
  CHECK (round_at = date_trunc('hour', round_at, 'UTC')
         AND length(provider) BETWEEN 1 AND 40 AND length(sell_asset) BETWEEN 1 AND 200
         AND length(buy_asset) BETWEEN 1 AND 200 AND sell_asset <> buy_asset
         AND usd > 0 AND sell_amount > 0 AND sell_price > 0 AND buy_price > 0
         AND app_fee_bps BETWEEN 0 AND 100 AND (seconds IS NULL OR seconds >= 0)
         AND (expected_buy IS NULL) = (missing IS NOT NULL)
         AND (expected_buy IS NULL OR expected_buy > 0)
         AND (min_buy IS NULL OR (expected_buy IS NOT NULL AND min_buy > 0 AND min_buy <= expected_buy))
         AND (missing IS NULL OR length(missing) BETWEEN 1 AND 40)
         AND (detail IS NULL OR length(detail) <= 300));
--> statement-breakpoint
GRANT SELECT ON swap_quote_samples TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_quote_samples TO defigents_refdata;
--> statement-breakpoint
-- Saves the rows of a round; those already there stay as they are (a round run twice). Returns the rows
-- written.
CREATE FUNCTION app.record_swap_quotes(p_round timestamptz, p_rows jsonb)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF p_round IS NULL OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 1000 THEN
      RAISE EXCEPTION 'invalid swap quotes' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.swap_quote_samples (round_at, provider, sell_asset, buy_asset, usd, asked_at, sell_amount,
                                           sell_price, buy_price, app_fee_bps, expected_buy, min_buy, seconds,
                                           missing, detail)
    SELECT p_round, x.provider, x.sell_asset, x.buy_asset, x.usd, x.asked_at, x.sell_amount, x.sell_price,
           x.buy_price, x.app_fee_bps, x.expected_buy, x.min_buy, x.seconds, x.missing, x.detail
      FROM jsonb_to_recordset(p_rows) AS x(provider text, sell_asset text, buy_asset text, usd integer,
                                           asked_at timestamptz, sell_amount numeric, sell_price numeric,
                                           buy_price numeric, app_fee_bps integer, expected_buy numeric,
                                           min_buy numeric, seconds integer, missing text, detail text)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.record_swap_quotes(timestamptz, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_swap_quotes(timestamptz, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_swap_quotes(timestamptz, jsonb) TO defigents_app;
