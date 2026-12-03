-- incentive_campaigns (block 3h) is global reference data (ADR 0008): the app role only reads it; the
-- worker replaces a provider's whole reading through app.replace_incentive_campaigns.
GRANT SELECT ON incentive_campaigns TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON incentive_campaigns TO defigents_refdata;
--> statement-breakpoint
ALTER TABLE incentive_campaigns ADD CONSTRAINT incentive_campaigns_action CHECK (action IN ('lend', 'pool', 'hold', 'stake'));
--> statement-breakpoint
-- Input: [{ id, chain_id, name, action, protocol, protocol_name, protocol_url, deposit_symbols, deposit_prices,
-- tvl_usd, apr, native_apr, reward_symbols, ends_at, url }]. Replaces every campaign of p_source; only https
-- links are kept. Returns the campaigns written.
CREATE FUNCTION app.replace_incentive_campaigns(p_source text, p_campaigns jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    DELETE FROM public.incentive_campaigns WHERE source = left(p_source, 64);
    INSERT INTO public.incentive_campaigns AS c (id, chain_id, name, action, protocol, protocol_name, protocol_url,
                                                deposit_symbols, deposit_prices, tvl_usd, apr, native_apr,
                                                reward_symbols, ends_at, url, source, updated_at)
    SELECT DISTINCT ON (x.id) left(x.id, 100), left(x.chain_id, 100), left(x.name, 300), x.action,
           left(x.protocol, 100), left(x.protocol_name, 200),
           CASE WHEN x.protocol_url LIKE 'https://%' THEN left(x.protocol_url, 500) END,
           coalesce(x.deposit_symbols[1:10], '{}'), coalesce(x.deposit_prices[1:10], '{}'), x.tvl_usd, x.apr,
           x.native_apr, coalesce(x.reward_symbols[1:10], '{}'), x.ends_at,
           CASE WHEN x.url LIKE 'https://%' THEN left(x.url, 500) END, left(p_source, 64), now()
      FROM jsonb_to_recordset(p_campaigns) AS x(id text, chain_id text, name text, action text, protocol text,
                                                protocol_name text, protocol_url text, deposit_symbols text[],
                                                deposit_prices numeric[], tvl_usd numeric, apr numeric,
                                                native_apr numeric, reward_symbols text[], ends_at timestamptz,
                                                url text)
     WHERE x.id IS NOT NULL AND x.chain_id IS NOT NULL AND x.name IS NOT NULL
       AND x.action IN ('lend', 'pool', 'hold', 'stake') AND x.tvl_usd >= 0 AND x.apr IS NOT NULL
     ORDER BY x.id
    ON CONFLICT (id) DO UPDATE SET chain_id = EXCLUDED.chain_id, name = EXCLUDED.name, action = EXCLUDED.action,
      protocol = EXCLUDED.protocol, protocol_name = EXCLUDED.protocol_name, protocol_url = EXCLUDED.protocol_url,
      deposit_symbols = EXCLUDED.deposit_symbols, deposit_prices = EXCLUDED.deposit_prices,
      tvl_usd = EXCLUDED.tvl_usd, apr = EXCLUDED.apr, native_apr = EXCLUDED.native_apr,
      reward_symbols = EXCLUDED.reward_symbols, ends_at = EXCLUDED.ends_at, url = EXCLUDED.url,
      source = EXCLUDED.source, updated_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_refdata;
--> statement-breakpoint
ALTER FUNCTION app.replace_incentive_campaigns(text, jsonb) OWNER TO defigents_refdata;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_refdata;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.replace_incentive_campaigns(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.replace_incentive_campaigns(text, jsonb) TO defigents_app;
