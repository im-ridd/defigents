-- latest_prices is global reference data (ADR 0008): the app role only reads it. A trigger on
-- prices keeps it current, whoever writes the price (app.record_prices, the backfill, tests).
GRANT SELECT ON latest_prices TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON latest_prices TO defigents_refdata;
--> statement-breakpoint
INSERT INTO latest_prices (asset_id, ts, usd, source)
SELECT DISTINCT ON (asset_id) asset_id, ts, usd, source FROM prices ORDER BY asset_id, ts DESC;
--> statement-breakpoint
-- Moves the asset's latest price forward when a newer one arrives; older ones (backfills) leave it.
CREATE FUNCTION app.track_latest_price() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    INSERT INTO public.latest_prices AS l (asset_id, ts, usd, source)
    VALUES (NEW.asset_id, NEW.ts, NEW.usd, NEW.source)
    ON CONFLICT (asset_id) DO UPDATE SET ts = EXCLUDED.ts, usd = EXCLUDED.usd, source = EXCLUDED.source
      WHERE EXCLUDED.ts > l.ts;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.track_latest_price() OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.track_latest_price() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER prices_track_latest AFTER INSERT ON prices
  FOR EACH ROW EXECUTE FUNCTION app.track_latest_price();
