-- Device links (ADR 0015): a signed-in user creates a one-time link (shown as a QR code) that adds a
-- passkey of another device, typically their phone, to the same account. The user manages their
-- links under RLS; the phone, not signed in yet, reaches them only through the two lookup functions
-- below, which take the SHA-256 of the token and are owned by defigents_auth (like 0003).
ALTER TABLE device_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE device_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY device_links_user ON device_links FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
-- Only the lookup role, and only through the functions below.
CREATE POLICY device_links_lookup ON device_links FOR ALL TO defigents_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON device_links TO defigents_app;
--> statement-breakpoint
GRANT SELECT, UPDATE ON device_links TO defigents_auth;
--> statement-breakpoint

-- Owner of a valid (unused, unexpired) device link, or NULL.
CREATE FUNCTION app.device_link_check(p_token_hash text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT user_id FROM public.device_links
     WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
  $$;
--> statement-breakpoint

-- Consumes a device link atomically and returns its owner; NULL when already used or expired.
CREATE FUNCTION app.device_link_consume(p_token_hash text) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.device_links SET used_at = now()
     WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
    RETURNING user_id
  $$;
--> statement-breakpoint

GRANT CREATE ON SCHEMA app TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.device_link_check(text) OWNER TO defigents_auth;
--> statement-breakpoint
ALTER FUNCTION app.device_link_consume(text) OWNER TO defigents_auth;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_auth;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.device_link_check(text), app.device_link_consume(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.device_link_check(text), app.device_link_consume(text) TO defigents_app;
