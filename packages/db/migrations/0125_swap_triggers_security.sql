-- Agents 3-9 (ADR 0042): synthetic orders on swaps.
--
-- What an order asks (kind, trigger and worst price) is written once by the API, like its amounts;
-- the engine (app role, inside withTenant) only records when its price was reached, the price seen
-- then, and when it was reached without a route at the worst price.
GRANT UPDATE (triggered_at, triggered_price, missed_at) ON swap_orders TO defigents_app;
