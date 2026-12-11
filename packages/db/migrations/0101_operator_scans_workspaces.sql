-- Operator page (ADR 0031): workspaces told apart by id and owner, not by name (every first
-- workspace is called "Personal"), and the wallets of Agents marked (ADR 0039). The narrow
-- operator role reads the owner's display name and the link of a wallet to Agents, nothing more.
GRANT SELECT (tenant_id, user_id, role, created_at) ON memberships TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (id, display_name) ON users TO defigents_operator;
--> statement-breakpoint
GRANT SELECT (managed_wallet_id) ON wallets TO defigents_operator;
--> statement-breakpoint
CREATE POLICY memberships_operator ON memberships FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
CREATE POLICY users_operator ON users FOR SELECT TO defigents_operator USING (true);
--> statement-breakpoint
DROP FUNCTION app.operator_scans();
--> statement-breakpoint
CREATE FUNCTION app.operator_scans()
  RETURNS TABLE (tenant_id uuid, tenant_name text, owner_name text, wallet_id uuid, wallet_label text, family text,
                 managed boolean, wallet_created_at timestamptz, chains_checked_at timestamptz,
                 last_snapshot_at timestamptz, chain_id text, chain_name text, history_complete boolean,
                 history_error text, history_updated_at timestamptz, history_synced_at timestamptz,
                 transactions bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN;
    END IF;
    RETURN QUERY
      SELECT t.id, t.name,
             (SELECT u.display_name FROM public.memberships m JOIN public.users u ON u.id = m.user_id
               WHERE m.tenant_id = t.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1),
             w.id, w.label, w.namespace, w.managed_wallet_id IS NOT NULL, w.created_at, w.chains_checked_at,
             (SELECT max(r.ts) FROM public.balance_snapshot_runs r WHERE r.wallet_id = w.id),
             wc.chain_id, c.name, h.complete, h.last_error, h.updated_at, h.synced_at,
             (SELECT count(*) FROM public.wallet_transactions x
               WHERE x.wallet_id = w.id AND x.chain_id = wc.chain_id)
        FROM public.wallets w
        JOIN public.tenants t ON t.id = w.tenant_id
        LEFT JOIN public.wallet_chains wc ON wc.wallet_id = w.id
        LEFT JOIN public.chains c ON c.id = wc.chain_id
        LEFT JOIN public.history_sync h ON h.wallet_id = w.id AND h.chain_id = wc.chain_id
       ORDER BY t.name, t.id, w.created_at, c.name;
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
