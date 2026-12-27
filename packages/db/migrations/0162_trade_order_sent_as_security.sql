-- Agents 9-6b (ADR 0060): the engine writes the id an order was signed with before it sends it (Arch).
GRANT UPDATE (sent_as) ON trade_orders TO defigents_app;
