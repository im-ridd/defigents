-- Operator page (ADR 0031): the platform's own account (the one opened with the setup link, the
-- same that may invite, ADR 0014) sees how the scans of every workspace are going. A narrow NOLOGIN
-- role reads only the columns needed (never addresses or history states) and owns the one
-- definer function, which answers nothing to any other account.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_operator') THEN
    CREATE ROLE defigents_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_operator TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (id, name) ON tenants TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, namespace, label, created_at, chains_checked_at) ON wallets TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (wallet_id, chain_id) ON wallet_chains TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (wallet_id, ts) ON balance_snapshot_runs TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (wallet_id, chain_id, complete, last_error, updated_at, synced_at) ON history_sync TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (wallet_id, chain_id) ON wallet_transactions TO defigents_operator;
--> statement-breakpoint
GRANT SELECT ON chains TO defigents_operator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invite_allowed() TO defigents_operator;
--> statement-breakpoint
CREATE POLICY tenants_operator ON tenants FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY wallets_operator ON wallets FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY wallet_chains_operator ON wallet_chains FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY balance_snapshot_runs_operator ON balance_snapshot_runs FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY history_sync_operator ON history_sync FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY wallet_transactions_operator ON wallet_transactions FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint

-- Every wallet of every workspace with each network it is active on: when it was checked, the
-- state of its history there and how many transactions are stored. Empty unless the caller is
-- the platform's own account.
CREATE FUNCTION app.operator_scans()
  RETURNS TABLE (tenant_name text, wallet_id uuid, wallet_label text, family text, wallet_created_at timestamptz,
                 chains_checked_at timestamptz, last_snapshot_at timestamptz, chain_id text, chain_name text,
                 history_complete boolean, history_error text, history_updated_at timestamptz,
                 history_synced_at timestamptz, transactions bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN;
    END IF;
    RETURN QUERY
      SELECT t.name, w.id, w.label, w.namespace, w.created_at, w.chains_checked_at,
             (SELECT max(r.ts) FROM public.balance_snapshot_runs r WHERE r.wallet_id = w.id),
             wc.chain_id, c.name, h.complete, h.last_error, h.updated_at, h.synced_at,
             (SELECT count(*) FROM public.wallet_transactions x
               WHERE x.wallet_id = w.id AND x.chain_id = wc.chain_id)
        FROM public.wallets w
        JOIN public.tenants t ON t.id = w.tenant_id
        LEFT JOIN public.wallet_chains wc ON wc.wallet_id = w.id
        LEFT JOIN public.chains c ON c.id = wc.chain_id
        LEFT JOIN public.history_sync h ON h.wallet_id = w.id AND h.chain_id = wc.chain_id
       ORDER BY t.name, w.created_at, c.name;
  END
  $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.operator_scans() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.operator_scans() TO defigents_app;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.operator_scans() OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
