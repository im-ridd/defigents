-- Agents 3-7a (ADR 0042): exits the engine manages itself.
--
-- The engine (app role) keeps a managed exit's memory between rounds (engine_state) and writes when
-- the venue answered a send (answered_at). What an order asks still never changes once written:
-- managed_by and triggered_at are set when the order is inserted.
GRANT UPDATE (engine_state, answered_at) ON trade_orders TO defigents_app;
