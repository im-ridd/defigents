-- Agents 2-1 (ADR 0039): the address book of withdrawals and the pauses the signer obeys.
--
-- withdrawal_addresses is tenant data (forced RLS). The app role adds, lists and removes entries
-- and may rename them, nothing else: the address and its activation time never change. A trigger
-- sets active_from to 24 hours after the insert whatever the insert says, so a compromised API
-- cannot add an address and use it at once. The read-only EVM and Solana wallets of a workspace
-- enter the book by a trigger on wallets, under the same wait; those already followed today enter
-- now, active at once (they were added before withdrawals existed).
--
-- The signer (its own login role) reads, for every workspace, only what it needs before signing:
-- the book, and the pauses of a wallet and of a whole workspace ("Pause all").

-- The wallets followed today, active at once; before RLS and the trigger, which would hold them back.
INSERT INTO withdrawal_addresses (tenant_id, family, address, label, wallet_id, active_from)
SELECT w.tenant_id, w.namespace, w.address, left(w.label, 60), w.id, now()
FROM wallets w
WHERE w.namespace IN ('eip155', 'solana') AND w.managed_wallet_id IS NULL AND length(w.label) > 0
ON CONFLICT ON CONSTRAINT withdrawal_addresses_unique DO NOTHING;
--> statement-breakpoint
ALTER TABLE withdrawal_addresses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE withdrawal_addresses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY withdrawal_addresses_tenant ON withdrawal_addresses FOR ALL
  USING (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON withdrawal_addresses TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (label) ON withdrawal_addresses TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (paused_at) ON agents_activations TO defigents_app;
--> statement-breakpoint
CREATE FUNCTION app.withdrawal_address_wait() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    NEW.active_from := now() + interval '24 hours';
    RETURN NEW;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER withdrawal_addresses_wait BEFORE INSERT ON withdrawal_addresses
  FOR EACH ROW EXECUTE FUNCTION app.withdrawal_address_wait();
--> statement-breakpoint
-- Runs as whoever adds the wallet (the app role, inside its workspace): RLS applies as usual.
CREATE FUNCTION app.wallet_to_withdrawal_address() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    INSERT INTO public.withdrawal_addresses (tenant_id, family, address, label, wallet_id)
    VALUES (NEW.tenant_id, NEW.namespace, NEW.address, left(NEW.label, 60), NEW.id)
    ON CONFLICT ON CONSTRAINT withdrawal_addresses_unique DO NOTHING;
    RETURN NULL;
  END
  $$;
--> statement-breakpoint
CREATE TRIGGER wallets_withdrawal_address AFTER INSERT ON wallets
  FOR EACH ROW
  WHEN (NEW.namespace IN ('eip155', 'solana') AND NEW.managed_wallet_id IS NULL AND length(NEW.label) > 0)
  EXECUTE FUNCTION app.wallet_to_withdrawal_address();
--> statement-breakpoint
CREATE POLICY withdrawal_addresses_signer ON withdrawal_addresses FOR SELECT TO defigents_signer USING (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, family, address, active_from) ON withdrawal_addresses TO defigents_signer;
--> statement-breakpoint
CREATE POLICY managed_wallets_signer ON managed_wallets FOR SELECT TO defigents_signer USING (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, id, state, paused_at) ON managed_wallets TO defigents_signer;
--> statement-breakpoint
CREATE POLICY agents_activations_signer ON agents_activations FOR SELECT TO defigents_signer USING (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, paused_at) ON agents_activations TO defigents_signer;
