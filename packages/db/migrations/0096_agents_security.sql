-- Agents 1a (ADR 0039, 0041). Two tenant tables the app role uses (agents_activations,
-- managed_wallets: forced RLS on the workspace) and two tables only the signer touches:
-- managed_keys (sealed keys, tenant data) and signer_platform (salt, parameters and check value of
-- the platform key). The app role has no privilege at all on the last two: a compromised API or
-- worker does not even see the sealed values.
--
-- defigents_signer is the signer service's own login role (password set by db:setup-app-role, never
-- in a migration). It gets plain grants on its two tables and nothing else; RLS on managed_keys lets
-- only that role through, because the signer serves every workspace after the platform unlock.
-- Deleting a managed wallet deletes its key through the foreign key (referential actions run as the
-- table owner, so the app role needs no privilege on managed_keys for that).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_signer') THEN
    CREATE ROLE defigents_signer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE agents_activations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agents_activations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY agents_activations_tenant ON agents_activations FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT ON agents_activations TO defigents_app;
--> statement-breakpoint
ALTER TABLE managed_wallets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE managed_wallets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY managed_wallets_tenant ON managed_wallets FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON managed_wallets TO defigents_app;
--> statement-breakpoint
ALTER TABLE managed_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE managed_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY managed_keys_signer ON managed_keys FOR ALL TO defigents_signer
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON managed_keys, signer_platform FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON managed_keys TO defigents_signer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON signer_platform TO defigents_signer;
