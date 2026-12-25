-- The worker records when a venue's deposit or withdrawal arrived (ADR 0052). Like the other columns
-- of agent_operations, the app role may only move the operation forward, never change what was asked.
GRANT UPDATE (arrived_at) ON agent_operations TO defigents_app;
