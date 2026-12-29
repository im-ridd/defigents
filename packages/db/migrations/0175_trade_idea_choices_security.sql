-- What a person chose on a trade idea is theirs alone (forced RLS). The app role adds and reads it and never changes
-- or removes it; an idea that already ended takes no choice (Agents 14, ADR 0064).
ALTER TABLE trade_idea_choices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade_idea_choices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_idea_choices_user ON trade_idea_choices FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id()
              AND EXISTS (SELECT 1 FROM trade_ideas i WHERE i.id = idea_id AND i.ending IS NULL));
--> statement-breakpoint
GRANT SELECT, INSERT ON trade_idea_choices TO defigents_app;
--> statement-breakpoint
-- The ideas tell the platform's own account under a category of their own, that can be switched off alone.
-- CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.raise_operator_alert(p_kind text, p_dedup_key text, p_data jsonb,
                                                    p_cooldown_seconds integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT app.alerts_enqueue(
      ARRAY(SELECT t.used_by FROM public.bootstrap_tokens t WHERE t.created_by IS NULL AND t.used_by IS NOT NULL),
      p_kind, CASE WHEN p_kind LIKE 'paper.%' THEN 'paper' WHEN p_kind LIKE 'ideas.%' THEN 'ideas' ELSE 'operator' END,
      p_dedup_key, p_data, p_cooldown_seconds)
  $$;
