-- Agents 1b-1 (ADR 0039): a read wallet linked to the Agents wallet it belongs to.
-- The key goes by (tenant, managed wallet), so a link can never point to another workspace's
-- wallet; deleting the managed wallet clears only the link (the API turns the row back to
-- read-only in the same transaction, so its history stays in the portfolio).
ALTER TABLE wallets
  ADD CONSTRAINT wallets_managed_wallet_fk FOREIGN KEY (tenant_id, managed_wallet_id)
  REFERENCES managed_wallets (tenant_id, id) ON DELETE SET NULL (managed_wallet_id);
--> statement-breakpoint
-- The managed wallets already active (created in 1a) get their read wallets: one per family,
-- EVM addresses lowercase as everywhere else. An address already followed read-only joins its
-- Agents wallet with its history instead of being added twice.
INSERT INTO wallets (tenant_id, namespace, address, label, kind, managed_wallet_id)
SELECT m.tenant_id, a.namespace, a.address, m.name, 'execution', m.id
FROM managed_wallets m
CROSS JOIN LATERAL (
  VALUES ('eip155', lower(m.evm_address)), ('solana', m.solana_address)
) AS a (namespace, address)
WHERE m.state = 'active' AND a.address IS NOT NULL
ON CONFLICT ON CONSTRAINT wallets_tenant_address_unique
DO UPDATE SET kind = 'execution', managed_wallet_id = EXCLUDED.managed_wallet_id;
