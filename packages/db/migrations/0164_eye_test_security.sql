-- The Eye test (ADR 0061). Decks and questions are GLOBAL tables, read by the app role and written only by
-- app.save_eye_test_deck, owned by defigents_strategist. What a person answers is theirs alone (forced RLS):
-- the app role adds and reads it, and never changes or removes it.
ALTER TABLE eye_test_questions ADD CONSTRAINT eye_test_questions_values
  CHECK (number >= 0 AND length(coin) BETWEEN 1 AND 20 AND length(rule) BETWEEN 1 AND 40
         AND market_cost > 0 AND market_cost < 0.01 AND octet_length(bars) BETWEEN 100 AND 1000000);
--> statement-breakpoint
GRANT SELECT ON eye_test_decks, eye_test_questions TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON eye_test_decks, eye_test_questions TO defigents_strategist;
--> statement-breakpoint
ALTER TABLE eye_test_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE eye_test_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY eye_test_entries_user ON eye_test_entries FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON eye_test_entries TO defigents_app;
--> statement-breakpoint
-- Adds a deck with all its questions; false when it is already there as it is. A deck never changes: answers
-- given to other questions, or followed for other hours, could not be read together.
CREATE FUNCTION app.save_eye_test_deck(p_definition jsonb, p_questions jsonb)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_id text := p_definition ->> 'id';
    v_saved jsonb;
    v_total integer := (p_definition ->> 'questions')::integer;
  BEGIN
    IF v_id IS NULL OR v_id !~ '^[a-z0-9-]{1,40}$' OR v_total IS NULL OR p_questions IS NULL
       OR jsonb_typeof(p_questions) <> 'array' OR v_total NOT BETWEEN 1 AND 500
       OR jsonb_array_length(p_questions) <> v_total THEN
      RAISE EXCEPTION 'invalid eye test deck' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.eye_test_decks (id, definition) VALUES (v_id, p_definition) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      SELECT d.definition INTO v_saved FROM public.eye_test_decks d WHERE d.id = v_id;
      IF v_saved IS DISTINCT FROM p_definition THEN
        RAISE EXCEPTION 'this deck is already there with another definition' USING ERRCODE = '23505';
      END IF;
      RETURN false;
    END IF;
    INSERT INTO public.eye_test_questions (deck_id, number, coin, starts_at, rule, market_cost, bars)
    SELECT v_id, x.number, x.coin, x.starts_at, x.rule, x.market_cost, decode(x.bars, 'base64')
      FROM jsonb_to_recordset(p_questions) AS x(number integer, coin text, starts_at timestamptz, rule text,
                                                market_cost double precision, bars text);
    IF EXISTS (SELECT 1 FROM public.eye_test_questions q WHERE q.deck_id = v_id AND q.number >= v_total) THEN
      RAISE EXCEPTION 'the questions are not numbered from zero' USING ERRCODE = '22023';
    END IF;
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_strategist;
--> statement-breakpoint
ALTER FUNCTION app.save_eye_test_deck(jsonb, jsonb) OWNER TO defigents_strategist;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_strategist;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.save_eye_test_deck(jsonb, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.save_eye_test_deck(jsonb, jsonb) TO defigents_app;
