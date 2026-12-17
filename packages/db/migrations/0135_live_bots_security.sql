-- Agents 4-7 (ADR 0044): live bots.
--
-- A live bot trades through the engine's orders: trade_orders.origin 'bot' with bot_id, set when
-- the engine inserts the order and never changed, like the rest of what an order asks. Its mandate
-- is an `orders` mandate with bot_id, written by the API with the passkey (insert, already granted)
-- and only revoked by the app (revoked_at, already granted). The signer reads of trade_mandates only
-- the columns granted to it: bot_id is not one, it needs none.
--
-- bots.close_on_stop: the kill switch's choice, written by the API when the user stops a live bot.
GRANT UPDATE (close_on_stop) ON bots TO defigents_app;
