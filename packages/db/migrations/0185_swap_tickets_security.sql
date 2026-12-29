-- Swap S-3b (ADR 0063): the deposit addresses of ours belong to the signer alone.
--
-- swap_deposit_phrase holds the sealed phrase they all come from, swap_tickets what was agreed for each swap and
-- swap_ticket_signatures what was signed for it. The app role has no privilege on any of them: a compromised API or
-- worker can neither read a key nor change who receives a swap. The signer's role itself can only add tickets and
-- signatures: once written, no role of ours changes or removes them (a deleted workspace takes its own along).
ALTER TABLE swap_tickets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_tickets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_tickets_signer ON swap_tickets FOR ALL TO defigents_signer USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE swap_deposit_phrase ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_deposit_phrase FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_deposit_phrase_signer ON swap_deposit_phrase FOR ALL TO defigents_signer
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE swap_ticket_signatures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_ticket_signatures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_ticket_signatures_signer ON swap_ticket_signatures FOR ALL TO defigents_signer
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON swap_deposit_phrase, swap_tickets, swap_ticket_signatures FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON swap_deposit_phrase TO defigents_signer;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_tickets TO defigents_signer;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_ticket_signatures TO defigents_signer;
