-- The baskets of coins (Agents 7, ADR 0048) are kept in the tables of the simulated funding bots. Their
-- log has one more kind of event: the review of a Monday, with the whole ranking in its details.
ALTER TABLE funding_trial_events DROP CONSTRAINT funding_trial_events_values;
--> statement-breakpoint
ALTER TABLE funding_trial_events ADD CONSTRAINT funding_trial_events_values
  CHECK (kind IN ('started', 'stopped', 'opened', 'closed', 'transfer', 'reviewed', 'skipped', 'error')
         AND length(message) BETWEEN 1 AND 500);
