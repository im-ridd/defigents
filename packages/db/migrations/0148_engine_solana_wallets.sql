-- Agents 8-2 (ADR 0049): the engine also serves the managed wallets that have only a Solana address.
-- Their swaps run there, and venues whose accounts are Solana addresses follow. Nothing else changes:
-- the function still gives ids only, and CREATE OR REPLACE keeps owner and grants.
GRANT SELECT (solana_address) ON managed_wallets TO defigents_scheduler;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.engine_claim(p_holder text, p_ttl_seconds integer)
  RETURNS TABLE (tenant_id uuid, wallet_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  #variable_conflict use_column
  BEGIN
    IF p_holder IS NULL OR length(p_holder) NOT BETWEEN 1 AND 100 OR p_ttl_seconds IS NULL
       OR p_ttl_seconds NOT BETWEEN 5 AND 600 THEN
      RAISE EXCEPTION 'invalid lease request' USING ERRCODE = '22023';
    END IF;
    -- Wallets gone, or no longer able to trade, free their lease.
    DELETE FROM public.engine_leases l
     WHERE NOT EXISTS (SELECT 1 FROM public.managed_wallets w
                        WHERE w.id = l.managed_wallet_id AND w.state = 'active'
                          AND (w.evm_address IS NOT NULL OR w.solana_address IS NOT NULL));
    -- Free wallets and expired leases are taken; a lease of another engine still running is not.
    INSERT INTO public.engine_leases AS l (managed_wallet_id, holder, claimed_at, expires_at)
      SELECT w.id, p_holder, now(), now() + make_interval(secs => p_ttl_seconds)
        FROM public.managed_wallets w
       WHERE w.state = 'active' AND (w.evm_address IS NOT NULL OR w.solana_address IS NOT NULL)
    ON CONFLICT (managed_wallet_id) DO UPDATE
      SET holder = EXCLUDED.holder,
          claimed_at = CASE WHEN l.holder = EXCLUDED.holder THEN l.claimed_at ELSE now() END,
          expires_at = EXCLUDED.expires_at
      WHERE l.holder = EXCLUDED.holder OR l.expires_at < now();
    RETURN QUERY
      SELECT w.tenant_id, w.id
        FROM public.engine_leases l
        JOIN public.managed_wallets w ON w.id = l.managed_wallet_id
       WHERE l.holder = p_holder AND l.expires_at > now()
       ORDER BY w.id;
  END
  $$;
