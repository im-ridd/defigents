-- Swap S-3e-1 (docs/piani/fase-swap-3.md). Who brings people to Swap gets a part of our fee: an account book, the operator
-- pays by hand. The tables belong to the user who invites (forced RLS): they read their own link and figures, never who came.
-- Everything that crosses two people goes through the functions of the NOLOGIN role defigents_referrals (ADR 0008).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'defigents_referrals') THEN
    CREATE ROLE defigents_referrals NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT defigents_referrals TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO defigents_referrals;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.invite_allowed(), app.current_user_id(), app.current_tenant() TO defigents_referrals;
--> statement-breakpoint
ALTER TABLE swap_referrers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_referrers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_referrers_user ON swap_referrers FOR ALL
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_referrers TO defigents_app;
--> statement-breakpoint
GRANT UPDATE (payout_address) ON swap_referrers TO defigents_app;
--> statement-breakpoint
-- Whoever came reads that they did; the link itself is written by app.accept_swap_referral.
ALTER TABLE swap_referrals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_referrals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_referrals_user ON swap_referrals FOR SELECT USING (user_id = app.current_user_id());
--> statement-breakpoint
GRANT SELECT (user_id, linked_at, first_swap_at) ON swap_referrals TO defigents_app;
--> statement-breakpoint
-- Not which swap it was, nor what stayed with us.
ALTER TABLE swap_referral_earnings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_referral_earnings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_referral_earnings_user ON swap_referral_earnings FOR SELECT USING (referrer_id = app.current_user_id());
--> statement-breakpoint
GRANT SELECT (id, referrer_id, share_bps, owed_usd, booked_at) ON swap_referral_earnings TO defigents_app;
--> statement-breakpoint
ALTER TABLE swap_referral_payments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE swap_referral_payments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY swap_referral_payments_user ON swap_referral_payments FOR SELECT USING (referrer_id = app.current_user_id());
--> statement-breakpoint
GRANT SELECT ON swap_referral_payments TO defigents_app;
--> statement-breakpoint
-- The part of whoever invites: a GLOBAL table, read by the app role. It starts from what the user chose on 2026-12-29.
GRANT SELECT ON swap_referral_shares TO defigents_app;
--> statement-breakpoint
INSERT INTO swap_referral_shares (share_bps) VALUES (2500);
--> statement-breakpoint
GRANT SELECT ON swap_referrers, swap_referrals, swap_referral_earnings, swap_referral_payments, swap_referral_shares
  TO defigents_referrals;
--> statement-breakpoint
GRANT INSERT ON swap_referrals, swap_referral_payments, swap_referral_shares TO defigents_referrals;
--> statement-breakpoint
GRANT INSERT (swap_id, referrer_id, kept_usd, share_bps) ON swap_referral_earnings TO defigents_referrals;
--> statement-breakpoint
GRANT UPDATE (first_swap_at) ON swap_referrals TO defigents_referrals;
--> statement-breakpoint
GRANT SELECT (id, display_name) ON users TO defigents_referrals;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, created_by, created_at) ON deposit_swaps TO defigents_referrals;
--> statement-breakpoint
GRANT SELECT (swap_id, stage) ON deposit_swap_progress TO defigents_referrals;
--> statement-breakpoint
CREATE POLICY swap_referrers_book ON swap_referrers FOR SELECT TO defigents_referrals USING (true);
--> statement-breakpoint
CREATE POLICY swap_referrals_book ON swap_referrals FOR ALL TO defigents_referrals USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY swap_referral_earnings_book ON swap_referral_earnings FOR ALL TO defigents_referrals
  USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY swap_referral_payments_book ON swap_referral_payments FOR ALL TO defigents_referrals
  USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY users_referrals ON users FOR SELECT TO defigents_referrals USING (true);
--> statement-breakpoint
CREATE POLICY deposit_swaps_referrals ON deposit_swaps FOR SELECT TO defigents_referrals USING (true);
--> statement-breakpoint
CREATE POLICY deposit_swap_progress_referrals ON deposit_swap_progress FOR SELECT TO defigents_referrals USING (true);
--> statement-breakpoint
-- The signed-in user came through a link. The first link counts, for good, and only before their first swap.
CREATE FUNCTION app.accept_swap_referral(p_code text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid := app.current_user_id();
    v_referrer uuid;
  BEGIN
    SELECT r.user_id INTO v_referrer FROM public.swap_referrers r WHERE r.code = p_code;
    IF v_user IS NULL OR v_referrer IS NULL THEN
      RETURN 'unknown';
    END IF;
    IF v_referrer = v_user THEN
      RETURN 'own';
    END IF;
    IF EXISTS (SELECT 1 FROM public.deposit_swaps s WHERE s.created_by = v_user) THEN
      RETURN 'swapped';
    END IF;
    INSERT INTO public.swap_referrals (user_id, referrer_id) VALUES (v_user, v_referrer)
      ON CONFLICT (user_id) DO NOTHING;
    RETURN CASE WHEN FOUND THEN 'accepted' ELSE 'already' END;
  END
  $$;
--> statement-breakpoint
-- Delivered swaps of who came through a link, not in the book yet, within twelve months of their first one. Ids only: the
-- worker reads each inside its own workspace.
CREATE FUNCTION app.swap_referrals_due(p_limit integer) RETURNS TABLE (tenant_id uuid, swap_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.tenant_id, s.id
      FROM public.swap_referrals r
      JOIN public.deposit_swaps s ON s.created_by = r.user_id
      JOIN public.deposit_swap_progress p ON p.swap_id = s.id
     WHERE p.stage = 'delivered'
       AND (r.first_swap_at IS NULL OR s.created_at < r.first_swap_at + interval '12 months')
       AND NOT EXISTS (SELECT 1 FROM public.swap_referral_earnings e WHERE e.swap_id = s.id)
     ORDER BY s.created_at
     LIMIT greatest(least(p_limit, 100), 0)
  $$;
--> statement-breakpoint
-- Writes one of them in the book, with the dollars that stayed with us and the share of now. Once.
CREATE FUNCTION app.book_swap_referral(p_swap_id uuid, p_kept_usd numeric) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_user uuid;
    v_referrer uuid;
    v_at timestamptz;
  BEGIN
    SELECT r.user_id, r.referrer_id, s.created_at INTO v_user, v_referrer, v_at
      FROM public.deposit_swaps s
      JOIN public.deposit_swap_progress p ON p.swap_id = s.id
      JOIN public.swap_referrals r ON r.user_id = s.created_by
     WHERE s.id = p_swap_id AND p.stage = 'delivered'
       AND (r.first_swap_at IS NULL OR s.created_at < r.first_swap_at + interval '12 months');
    IF v_user IS NULL THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_referral_earnings (swap_id, referrer_id, kept_usd, share_bps)
      SELECT p_swap_id, v_referrer, p_kept_usd, c.share_bps
        FROM public.swap_referral_shares c ORDER BY c.id DESC LIMIT 1
      ON CONFLICT (swap_id) DO NOTHING;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    UPDATE public.swap_referrals SET first_swap_at = v_at WHERE user_id = v_user AND first_swap_at IS NULL;
    RETURN true;
  END
  $$;
--> statement-breakpoint
-- Everybody who invites and what they are owed: only for the platform's own account (ADR 0031), nothing for anybody else.
CREATE FUNCTION app.swap_referral_book()
  RETURNS TABLE (referrer_id uuid, name text, code text, payout_address text, people integer, swaps integer,
                 owed_usd numeric, paid_usd numeric, last_paid_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.user_id, u.display_name, r.code, r.payout_address,
           (SELECT count(*)::integer FROM public.swap_referrals l WHERE l.referrer_id = r.user_id),
           e.swaps, e.owed, p.paid, p.last_at
      FROM public.swap_referrers r
      JOIN public.users u ON u.id = r.user_id
      CROSS JOIN LATERAL (SELECT count(*)::integer AS swaps, coalesce(sum(x.owed_usd), 0) AS owed
                            FROM public.swap_referral_earnings x WHERE x.referrer_id = r.user_id) e
      CROSS JOIN LATERAL (SELECT coalesce(sum(x.usd), 0) AS paid, max(x.paid_at) AS last_at
                            FROM public.swap_referral_payments x WHERE x.referrer_id = r.user_id) p
     WHERE app.invite_allowed()
     ORDER BY e.owed - p.paid DESC, u.display_name
     LIMIT 500
  $$;
--> statement-breakpoint
-- The swaps behind what one person is owed, the newest first. Again only for the platform's own account.
CREATE FUNCTION app.swap_referral_book_swaps(p_referrer uuid)
  RETURNS TABLE (swap_id uuid, booked_at timestamptz, kept_usd numeric, share_bps smallint, owed_usd numeric)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT e.swap_id, e.booked_at, e.kept_usd, e.share_bps, e.owed_usd
      FROM public.swap_referral_earnings e
     WHERE e.referrer_id = p_referrer AND app.invite_allowed()
     ORDER BY e.id DESC
     LIMIT 50
  $$;
--> statement-breakpoint
-- The operator paid by hand, and writes it down: never more than what is owed.
CREATE FUNCTION app.record_swap_referral_payment(p_referrer uuid, p_usd numeric, p_address text, p_transaction text)
  RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_due numeric;
  BEGIN
    IF NOT app.invite_allowed() OR NOT EXISTS (SELECT 1 FROM public.swap_referrers r WHERE r.user_id = p_referrer) THEN
      RETURN 'unknown';
    END IF;
    -- One payment at a time for each person: two together would both pass the check.
    PERFORM pg_advisory_xact_lock(hashtext('defigents.referral-payment:' || p_referrer::text));
    IF EXISTS (SELECT 1 FROM public.swap_referral_payments p
                WHERE p.referrer_id = p_referrer AND p.transaction = p_transaction) THEN
      RETURN 'already';
    END IF;
    SELECT (SELECT coalesce(sum(e.owed_usd), 0) FROM public.swap_referral_earnings e WHERE e.referrer_id = p_referrer)
         - (SELECT coalesce(sum(p.usd), 0) FROM public.swap_referral_payments p WHERE p.referrer_id = p_referrer)
      INTO v_due;
    IF p_usd > v_due THEN
      RETURN 'over';
    END IF;
    INSERT INTO public.swap_referral_payments (referrer_id, usd, address, transaction)
      VALUES (p_referrer, p_usd, p_address, p_transaction);
    RETURN 'recorded';
  END
  $$;
--> statement-breakpoint
-- The share of the next swaps; those already in the book keep theirs. False for anybody but the platform's own account.
CREATE FUNCTION app.choose_swap_referral_share(p_share_bps integer) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_referral_shares (share_bps) VALUES (p_share_bps);
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.accept_swap_referral(text) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.swap_referrals_due(integer) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.book_swap_referral(uuid, numeric) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.swap_referral_book() OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.swap_referral_book_swaps(uuid) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.record_swap_referral_payment(uuid, numeric, text, text) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.choose_swap_referral_share(integer) OWNER TO defigents_referrals;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_referrals;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.accept_swap_referral(text), app.swap_referrals_due(integer),
  app.book_swap_referral(uuid, numeric), app.swap_referral_book(), app.swap_referral_book_swaps(uuid),
  app.record_swap_referral_payment(uuid, numeric, text, text), app.choose_swap_referral_share(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.accept_swap_referral(text), app.swap_referrals_due(integer),
  app.book_swap_referral(uuid, numeric), app.swap_referral_book(), app.swap_referral_book_swaps(uuid),
  app.record_swap_referral_payment(uuid, numeric, text, text), app.choose_swap_referral_share(integer) TO defigents_app;
