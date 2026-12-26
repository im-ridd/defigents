-- The trials of the Lab tell the platform's own account under the category of what moves no funds
-- (ADR 0055): the category comes from the kind, anything else stays `operator`.
-- CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.raise_operator_alert(p_kind text, p_dedup_key text, p_data jsonb,
                                                    p_cooldown_seconds integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT app.alerts_enqueue(
      ARRAY(SELECT t.used_by FROM public.bootstrap_tokens t WHERE t.created_by IS NULL AND t.used_by IS NOT NULL),
      p_kind, CASE WHEN p_kind LIKE 'paper.%' THEN 'paper' ELSE 'operator' END, p_dedup_key, p_data,
      p_cooldown_seconds)
  $$;
--> statement-breakpoint
-- One transaction may now tell several facts (a position closed, another opened): each is due from
-- the moment it was raised, not from the start of the transaction, so they are sent in that order.
CREATE OR REPLACE FUNCTION app.alerts_enqueue(p_users uuid[], p_kind text, p_category text, p_dedup_key text,
                                              p_data jsonb, p_cooldown_seconds integer) RETURNS integer
  LANGUAGE sql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH queued AS (
      INSERT INTO public.alerts (user_id, kind, category, dedup_key, data, next_attempt_at)
      SELECT l.user_id, left(p_kind, 100), p_category, left(p_dedup_key, 200), p_data, clock_timestamp()
        FROM public.telegram_links l
       WHERE l.user_id = ANY (p_users)
         AND NOT (p_category = ANY (l.muted))
         AND NOT EXISTS (
           SELECT 1 FROM public.alerts a
            WHERE a.user_id = l.user_id AND a.dedup_key = left(p_dedup_key, 200)
              AND a.created_at > now() - make_interval(secs => greatest(p_cooldown_seconds, 0))
         )
      RETURNING 1
    )
    SELECT count(*)::integer FROM queued
  $$;
