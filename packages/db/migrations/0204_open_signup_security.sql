-- An account without an invite (ADR 0014), while the operator leaves sign-up open. A GLOBAL table, read by the app role:
-- nobody is signed in when the page asks. Only the platform's own account adds a choice, and none is ever changed.
GRANT SELECT ON signup_choices TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON signup_choices TO defigents_auth;
--> statement-breakpoint
CREATE FUNCTION app.choose_signup(p_open boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.signup_choices (open) VALUES (p_open);
    RETURN true;
  END
  $$;
--> statement-breakpoint
-- Lets the user of this transaction in. Written as an invite of the operator's already used, never as a link from the
-- server: app.invite_allowed() stays false for who comes in this way. At most 50 a day, whatever the addresses they
-- come from. False when sign-up is closed, when that many came already, or while there is no operator yet.
CREATE FUNCTION app.signup_take(p_name text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_operator uuid;
  BEGIN
    IF v_user IS NULL OR (SELECT c.open FROM public.signup_choices c ORDER BY c.id DESC LIMIT 1) IS NOT TRUE THEN
      RETURN false;
    END IF;
    SELECT t.used_by INTO v_operator FROM public.bootstrap_tokens t
     WHERE t.created_by IS NULL AND t.used_by IS NOT NULL ORDER BY t.used_at LIMIT 1;
    IF v_operator IS NULL THEN
      RETURN false;
    END IF;
    -- One at a time: two together cannot both pass the limit.
    PERFORM pg_advisory_xact_lock(hashtext('defigents.signup'));
    IF (SELECT count(*) FROM public.bootstrap_tokens t
         WHERE t.token_hash LIKE 'signup:%' AND t.used_at > now() - interval '1 day') >= 50 THEN
      RETURN false;
    END IF;
    INSERT INTO public.bootstrap_tokens (token_hash, expires_at, used_at, used_by, created_by, note)
      VALUES ('signup:' || v_user::text, now(), now(), v_user, v_operator, left(nullif(btrim(p_name), ''), 60));
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.choose_signup(boolean) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.signup_take(text) OWNER TO defigents_auth;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_auth;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.choose_signup(boolean), app.signup_take(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.choose_signup(boolean), app.signup_take(text) TO defigents_app;
