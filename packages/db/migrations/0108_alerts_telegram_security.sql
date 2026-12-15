-- Alerts on Telegram (ADR 0043).
--
-- telegram_links, telegram_link_codes and alerts belong to a USER (forced RLS on the current user).
-- The app role sees and removes its own chat, switches categories off and creates its own link
-- codes; it never reads or writes the queue of alerts. Everything that crosses users (a chat
-- sending /start <code>, raising an alert for a workspace's members or for the operator, handing
-- the due alerts to the worker) goes through the definer functions below, owned by the NOLOGIN role
-- defigents_notifier.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_notifier') THEN
    CREATE ROLE defigents_notifier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_notifier TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_notifier;
--> statement-breakpoint
ALTER TABLE telegram_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE telegram_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY telegram_links_user ON telegram_links FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY telegram_links_notifier ON telegram_links FOR ALL TO defigents_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, DELETE ON telegram_links TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (muted) ON telegram_links TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON telegram_links TO defigents_notifier;
--> statement-breakpoint
ALTER TABLE telegram_link_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE telegram_link_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY telegram_link_codes_user ON telegram_link_codes FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY telegram_link_codes_notifier ON telegram_link_codes FOR ALL TO defigents_notifier
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON telegram_link_codes TO defigents_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON telegram_link_codes TO defigents_notifier;
--> statement-breakpoint
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE alerts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY alerts_notifier ON alerts FOR ALL TO defigents_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON alerts TO defigents_notifier;
--> statement-breakpoint
-- Who receives an alert: the members of a workspace, or the platform's own account (ADR 0031).
CREATE POLICY memberships_notifier ON memberships FOR SELECT TO defigents_notifier USING (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, user_id) ON memberships TO defigents_notifier;
--> statement-breakpoint
GRANT SELECT (created_by, used_by) ON bootstrap_tokens TO defigents_notifier;
--> statement-breakpoint
-- Queues an alert for each of the given users who has a chat, has not switched the category off and
-- was not told the same fact (dedup key) within the cooldown. Not a definer function: it runs only
-- inside the definer functions below, with their owner's rights. Returns how many were queued.
CREATE FUNCTION app.alerts_enqueue(p_users uuid[], p_kind text, p_category text, p_dedup_key text, p_data jsonb,
                                   p_cooldown_seconds integer) RETURNS integer
  LANGUAGE sql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH queued AS (
      INSERT INTO public.alerts (user_id, kind, category, dedup_key, data)
      SELECT l.user_id, left(p_kind, 100), p_category, left(p_dedup_key, 200), p_data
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
--> statement-breakpoint
-- An alert for the members of the current workspace (inside withTenant). Operator alerts are not
-- raised this way. Returns how many recipients it was queued for.
CREATE FUNCTION app.raise_alert(p_kind text, p_category text, p_dedup_key text, p_data jsonb,
                                p_cooldown_seconds integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_tenant uuid := app.current_tenant();
  BEGIN
    IF v_tenant IS NULL OR p_category = 'operator' THEN
      RETURN 0;
    END IF;
    RETURN app.alerts_enqueue(
      ARRAY(SELECT m.user_id FROM public.memberships m WHERE m.tenant_id = v_tenant),
      p_kind, p_category, p_dedup_key, p_data, p_cooldown_seconds);
  END
  $$;
--> statement-breakpoint
-- An alert for the platform's own account: the users whose account came from a CLI link (ADR 0031).
CREATE FUNCTION app.raise_operator_alert(p_kind text, p_dedup_key text, p_data jsonb, p_cooldown_seconds integer)
  RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT app.alerts_enqueue(
      ARRAY(SELECT t.used_by FROM public.bootstrap_tokens t WHERE t.created_by IS NULL AND t.used_by IS NOT NULL),
      p_kind, 'operator', p_dedup_key, p_data, p_cooldown_seconds)
  $$;
--> statement-breakpoint
-- /start <code>: links the chat to the code's user and spends the code (and the user's other ones).
-- A chat linked to someone else moves to this user. Null when the code is unknown or expired.
CREATE FUNCTION app.telegram_link(p_code_hash text, p_chat_id text, p_username text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid;
  BEGIN
    DELETE FROM public.telegram_link_codes WHERE expires_at < now() - interval '1 day';
    DELETE FROM public.telegram_link_codes WHERE code_hash = p_code_hash AND expires_at > now()
      RETURNING user_id INTO v_user;
    IF v_user IS NULL THEN
      RETURN NULL;
    END IF;
    DELETE FROM public.telegram_link_codes WHERE user_id = v_user;
    DELETE FROM public.telegram_links WHERE chat_id = p_chat_id AND user_id <> v_user;
    INSERT INTO public.telegram_links (user_id, chat_id, username)
    VALUES (v_user, p_chat_id, left(nullif(btrim(p_username), ''), 64))
    ON CONFLICT (user_id) DO UPDATE
      SET chat_id = EXCLUDED.chat_id, username = EXCLUDED.username, linked_at = now();
    RETURN v_user;
  END
  $$;
--> statement-breakpoint
-- /stop: forgets the chat. False when it was not linked.
CREATE FUNCTION app.telegram_unlink(p_chat_id text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    DELETE FROM public.telegram_links WHERE chat_id = p_chat_id;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- The user a chat is linked to, for /status and /pause; null for a stranger.
CREATE FUNCTION app.telegram_chat_user(p_chat_id text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT l.user_id FROM public.telegram_links l WHERE l.chat_id = p_chat_id $$;
--> statement-breakpoint
-- The alerts to send now, oldest first, with the chat they go to. Alerts not sent within a day are
-- given up, and rows older than 30 days are removed.
CREATE FUNCTION app.alerts_due(p_limit integer)
  RETURNS TABLE (id uuid, chat_id text, kind text, data jsonb, attempts integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    UPDATE public.alerts a SET status = 'failed', last_error = 'not delivered within a day'
     WHERE a.status = 'pending' AND a.created_at < now() - interval '1 day';
    DELETE FROM public.alerts a WHERE a.created_at < now() - interval '30 days';
    RETURN QUERY
      SELECT a.id, l.chat_id, a.kind, a.data, a.attempts
        FROM public.alerts a
        JOIN public.telegram_links l ON l.user_id = a.user_id
       WHERE a.status = 'pending' AND a.next_attempt_at <= now() AND NOT (a.category = ANY (l.muted))
       ORDER BY a.next_attempt_at
       LIMIT least(greatest(p_limit, 1), 100);
  END
  $$;
--> statement-breakpoint
-- What happened to an alert: `sent`, `retry` (tried again a minute later per attempt, at most three
-- attempts) or `failed` (never again).
CREATE FUNCTION app.alert_delivered(p_id uuid, p_outcome text, p_error text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF p_outcome = 'sent' THEN
      UPDATE public.alerts SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL
       WHERE id = p_id AND status = 'pending';
    ELSE
      UPDATE public.alerts
         SET attempts = attempts + 1,
             last_error = left(p_error, 300),
             status = CASE WHEN p_outcome = 'failed' OR attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END,
             next_attempt_at = now() + make_interval(mins => attempts + 1)
       WHERE id = p_id AND status = 'pending';
    END IF;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.alerts_enqueue(uuid[], text, text, text, jsonb, integer) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.raise_alert(text, text, text, jsonb, integer) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.raise_operator_alert(text, text, jsonb, integer) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.telegram_link(text, text, text) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.telegram_unlink(text) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.telegram_chat_user(text) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.alerts_due(integer) OWNER TO defigents_notifier;
--> statement-breakpoint
ALTER FUNCTION app.alert_delivered(uuid, text, text) OWNER TO defigents_notifier;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_notifier;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.alerts_enqueue(uuid[], text, text, text, jsonb, integer),
  app.raise_alert(text, text, text, jsonb, integer), app.raise_operator_alert(text, text, jsonb, integer),
  app.telegram_link(text, text, text), app.telegram_unlink(text), app.telegram_chat_user(text),
  app.alerts_due(integer), app.alert_delivered(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.raise_alert(text, text, text, jsonb, integer),
  app.raise_operator_alert(text, text, jsonb, integer), app.telegram_link(text, text, text),
  app.telegram_unlink(text), app.telegram_chat_user(text), app.alerts_due(integer),
  app.alert_delivered(uuid, text, text) TO defigents_app;
