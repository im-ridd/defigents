-- Candidates may be vaults of the venue (block SM-2h-4): their name, leader, deposits and APR come with
-- the leaderboard numbers and are replaced with them. CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.replace_trader_candidates(p_candidates jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer;
  BEGIN
    IF jsonb_typeof(p_candidates) <> 'array' OR jsonb_array_length(p_candidates) = 0 THEN
      RETURN 0;
    END IF;
    WITH input AS (
      SELECT DISTINCT ON (x.address) x.*
        FROM jsonb_to_recordset(p_candidates) AS x(address text, display_name text, account_value numeric,
                                                   pnl_day numeric, roi_day numeric, pnl_week numeric,
                                                   roi_week numeric, pnl_month numeric, roi_month numeric,
                                                   volume_month numeric, pnl_all_time numeric,
                                                   roi_all_time numeric, volume_all_time numeric,
                                                   analysis_rank integer, vault_name text, vault_leader text,
                                                   vault_tvl numeric, vault_apr numeric)
       WHERE x.address ~ '^0x[0-9a-f]{40}$' AND x.account_value IS NOT NULL AND x.pnl_day IS NOT NULL
         AND x.roi_day IS NOT NULL AND x.pnl_week IS NOT NULL AND x.roi_week IS NOT NULL AND x.pnl_month IS NOT NULL
         AND x.roi_month IS NOT NULL AND x.volume_month IS NOT NULL AND x.pnl_all_time IS NOT NULL
         AND x.roi_all_time IS NOT NULL AND x.volume_all_time IS NOT NULL
         -- A vault comes whole, with a valid leader, or not at all.
         AND (x.vault_name IS NULL OR (x.vault_leader ~ '^0x[0-9a-f]{40}$' AND x.vault_tvl IS NOT NULL))
       ORDER BY x.address
    ), gone AS (
      DELETE FROM public.trader_candidates c WHERE NOT EXISTS (SELECT 1 FROM input i WHERE i.address = c.address)
    )
    INSERT INTO public.trader_candidates AS c (address, display_name, account_value, pnl_day, roi_day, pnl_week,
                                               roi_week, pnl_month, roi_month, volume_month, pnl_all_time,
                                               roi_all_time, volume_all_time, analysis_rank, vault_name,
                                               vault_leader, vault_tvl, vault_apr, listed_at)
    SELECT i.address, left(i.display_name, 100), i.account_value, i.pnl_day, i.roi_day, i.pnl_week, i.roi_week,
           i.pnl_month, i.roi_month, i.volume_month, i.pnl_all_time, i.roi_all_time, i.volume_all_time,
           i.analysis_rank, left(i.vault_name, 100), CASE WHEN i.vault_name IS NOT NULL THEN i.vault_leader END,
           CASE WHEN i.vault_name IS NOT NULL THEN i.vault_tvl END,
           CASE WHEN i.vault_name IS NOT NULL THEN i.vault_apr END, now()
      FROM input i
    ON CONFLICT (address) DO UPDATE SET
      display_name = EXCLUDED.display_name, account_value = EXCLUDED.account_value, pnl_day = EXCLUDED.pnl_day,
      roi_day = EXCLUDED.roi_day, pnl_week = EXCLUDED.pnl_week, roi_week = EXCLUDED.roi_week,
      pnl_month = EXCLUDED.pnl_month, roi_month = EXCLUDED.roi_month, volume_month = EXCLUDED.volume_month,
      pnl_all_time = EXCLUDED.pnl_all_time, roi_all_time = EXCLUDED.roi_all_time,
      volume_all_time = EXCLUDED.volume_all_time, analysis_rank = EXCLUDED.analysis_rank,
      vault_name = EXCLUDED.vault_name, vault_leader = EXCLUDED.vault_leader, vault_tvl = EXCLUDED.vault_tvl,
      vault_apr = EXCLUDED.vault_apr, listed_at = now();
    GET DIAGNOSTICS written = ROW_COUNT;
    RETURN written;
  END
  $$;
