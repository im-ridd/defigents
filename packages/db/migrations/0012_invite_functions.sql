-- Invites from the site (ADR 0014). A signed-in user creates one-time links that open a NEW,
-- separate user and workspace for someone else (the same first-access flow as the CLI link).
-- - Only users whose own account came from a CLI link may invite: invited users cannot, so
--   invites never chain.
-- - At most 5 pending invites per user, each valid 7 days, revocable until used.
-- Invites are rows of bootstrap_tokens, reached only through these functions, owned by the
-- lookup role defigents_auth like the other pre-login functions (0003).
GRANT INSERT ON bootstrap_tokens TO defigents_auth;
--> statement-breakpoint

-- Revoked links are refused like used or expired ones. CREATE OR REPLACE keeps owner, search_path
-- and grants of 0003.
CREATE OR REPLACE FUNCTION app.bootstrap_token_check(p_token_hash text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.bootstrap_tokens
       WHERE token_hash = p_token_hash AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
    )
  $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.bootstrap_token_consume(p_token_hash text, p_user_id uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH consumed AS (
      UPDATE public.bootstrap_tokens SET used_at = now(), used_by = p_user_id
       WHERE token_hash = p_token_hash AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
      RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM consumed)
  $$;
--> statement-breakpoint

-- True when the signed-in user may invite: their own account came from a CLI link.
CREATE FUNCTION app.invite_allowed() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.bootstrap_tokens
       WHERE used_by = app.current_user_id() AND created_by IS NULL
    )
  $$;
--> statement-breakpoint

-- The signed-in user's invites, newest first. Never the token hash.
CREATE FUNCTION app.invites_list()
  RETURNS TABLE (id uuid, note text, created_at timestamptz, expires_at timestamptz,
                 used_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT t.id, t.note, t.created_at, t.expires_at, t.used_at, t.revoked_at
      FROM public.bootstrap_tokens t
     WHERE t.created_by = app.current_user_id()
     ORDER BY t.created_at DESC
     LIMIT 50
  $$;
--> statement-breakpoint

-- Stores a new invite for the signed-in user and returns its id.
-- 42501 when the user may not invite, 54000 when 5 invites are already pending.
CREATE FUNCTION app.invite_create(p_token_hash text, p_note text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_id uuid;
  BEGIN
    IF v_user IS NULL OR NOT app.invite_allowed() THEN
      RAISE EXCEPTION 'invites are not allowed for this user' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- One inviter at a time: two concurrent requests cannot both pass the limit.
    PERFORM pg_advisory_xact_lock(hashtext('defigents.invite:' || v_user::text));
    IF (SELECT count(*) FROM public.bootstrap_tokens
         WHERE created_by = v_user AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()) >= 5 THEN
      RAISE EXCEPTION 'too many pending invites' USING ERRCODE = 'program_limit_exceeded';
    END IF;
    INSERT INTO public.bootstrap_tokens (token_hash, expires_at, created_by, note)
      VALUES (p_token_hash, now() + interval '7 days', v_user, left(nullif(btrim(p_note), ''), 60))
      RETURNING id INTO v_id;
    RETURN v_id;
  END
  $$;
--> statement-breakpoint

-- Revokes a pending invite of the signed-in user; false when it is not theirs or no longer pending.
CREATE FUNCTION app.invite_revoke(p_id uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH revoked AS (
      UPDATE public.bootstrap_tokens SET revoked_at = now()
       WHERE id = p_id AND created_by = app.current_user_id() AND used_at IS NULL AND revoked_at IS NULL
      RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM revoked)
  $$;
--> statement-breakpoint

GRANT CREATE ON SCHEMA app TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.invite_allowed() OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.invites_list() OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.invite_create(text, text) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.invite_revoke(uuid) OWNER TO defigents_auth;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_auth;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.invite_allowed(), app.invites_list(), app.invite_create(text, text),
  app.invite_revoke(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invite_allowed(), app.invites_list(), app.invite_create(text, text),
  app.invite_revoke(uuid) TO defigents_app;
