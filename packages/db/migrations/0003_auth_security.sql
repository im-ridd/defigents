-- Authentication security layer (ADR 0006). Runs as the owner role.
-- Auth tables belong to a user: RLS filters them on app.current_user_id().
-- The few lookups that happen BEFORE the user is known (session cookie, recovery code, bootstrap link)
-- use SECURITY DEFINER functions owned by a dedicated role that can touch only those columns' tables.

-- ---------------------------------------------------------------------------
-- Lookup role: owns the definer functions. NOLOGIN, no RLS bypass; it sees sessions and recovery
-- codes only through the policies below. The app role is NOT a member of it.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_auth') THEN
    CREATE ROLE defigents_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- Lets a non-superuser owner transfer function ownership to the lookup role.
GRANT defigents_auth TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_auth;
--> statement-breakpoint
GRANT SELECT, UPDATE ON sessions, recovery_codes, bootstrap_tokens TO defigents_auth;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row Level Security on user-owned tables.
-- ---------------------------------------------------------------------------
ALTER TABLE passkeys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE passkeys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE recovery_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE recovery_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY passkeys_user ON passkeys FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY sessions_user ON sessions FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY recovery_codes_user ON recovery_codes FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY auth_events_user ON auth_events FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
-- Only the lookup role, and only through the functions below.
CREATE POLICY sessions_lookup ON sessions FOR ALL TO defigents_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY recovery_codes_lookup ON recovery_codes FOR ALL TO defigents_auth USING (true) WITH CHECK (true);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Pre-authentication lookups. Each takes a SHA-256 of a secret the caller must already hold,
-- so it cannot be used to enumerate anything.
-- ---------------------------------------------------------------------------

-- Resolves a live session from its token hash and slides its idle expiry (at most every 30 s,
-- never beyond the absolute expiry). Returns no row when the session is unknown, revoked or expired.
CREATE FUNCTION app.session_resolve(p_token_hash text, p_idle_seconds integer)
  RETURNS TABLE (session_id uuid, user_id uuid, method text, created_at timestamptz, expires_at timestamptz, reauth_at timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH live AS (
      SELECT s.id, s.user_id, s.method, s.created_at, s.expires_at, s.reauth_at, s.last_seen_at
        FROM public.sessions s
       WHERE s.token_hash = p_token_hash
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND s.idle_expires_at > now()
    ), touched AS (
      UPDATE public.sessions s
         SET last_seen_at = now(),
             idle_expires_at = least(s.expires_at, now() + make_interval(secs => p_idle_seconds))
        FROM live
       WHERE s.id = live.id AND live.last_seen_at < now() - interval '30 seconds'
      RETURNING s.id
    )
    SELECT live.id, live.user_id, live.method, live.created_at, live.expires_at, live.reauth_at FROM live
  $$;
--> statement-breakpoint

-- Marks an unused recovery code as used and returns its owner, or NULL.
CREATE FUNCTION app.recovery_code_redeem(p_code_hash text) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.recovery_codes SET used_at = now()
     WHERE code_hash = p_code_hash AND used_at IS NULL
    RETURNING user_id
  $$;
--> statement-breakpoint

-- True when a bootstrap link is still valid (unused and not expired).
CREATE FUNCTION app.bootstrap_token_check(p_token_hash text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.bootstrap_tokens
       WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
    )
  $$;
--> statement-breakpoint

-- Consumes a bootstrap link atomically; false when it was already used or expired.
CREATE FUNCTION app.bootstrap_token_consume(p_token_hash text, p_user_id uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH consumed AS (
      UPDATE public.bootstrap_tokens SET used_at = now(), used_by = p_user_id
       WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
      RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM consumed)
  $$;
--> statement-breakpoint

-- The new owner needs CREATE on the schema to receive ownership; it is taken back right after.
GRANT CREATE ON SCHEMA app TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.session_resolve(text, integer) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.recovery_code_redeem(text) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.bootstrap_token_check(text) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.bootstrap_token_consume(text, uuid) OWNER TO defigents_auth;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_auth;
--> statement-breakpoint
-- Functions are executable by PUBLIC by default: restrict them to the app role.
REVOKE EXECUTE ON FUNCTION app.session_resolve(text, integer), app.recovery_code_redeem(text),
  app.bootstrap_token_check(text), app.bootstrap_token_consume(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.session_resolve(text, integer), app.recovery_code_redeem(text),
  app.bootstrap_token_check(text), app.bootstrap_token_consume(text, uuid) TO defigents_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Grants for the application role. bootstrap_tokens: none (owner + functions only).
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON passkeys, recovery_codes TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sessions TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON auth_events TO defigents_app;
