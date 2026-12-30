-- Swap S-5c (docs/piani/fase-swap-5.md). What counts is the link a swap came through, not who made it, and a link counts only
-- once the operator approved it. Whoever invites asks for a link; approving it is not in their hands.
CREATE POLICY swap_referrers_asked ON swap_referrers AS RESTRICTIVE FOR INSERT TO defigents_app
  WITH CHECK (status = 'waiting' AND decided_at IS NULL);
--> statement-breakpoint
GRANT UPDATE (status, decided_at) ON swap_referrers TO defigents_referrals;
--> statement-breakpoint
CREATE POLICY swap_referrers_decided ON swap_referrers FOR UPDATE TO defigents_referrals USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT (referral_code) ON deposit_swaps TO defigents_referrals;
--> statement-breakpoint
DROP FUNCTION app.accept_swap_referral(text);
--> statement-breakpoint
-- Whether a swap opened now counts for the link with this code: approved, and not of the very person who opens it.
CREATE FUNCTION app.swap_referral_counts(p_code text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (SELECT 1 FROM public.swap_referrers r
                    WHERE r.code = p_code AND r.status = 'approved'
                      AND r.user_id IS DISTINCT FROM app.current_user_id())
  $$;
--> statement-breakpoint
-- Approves a link or turns it down, also after having approved it: the swaps opened before keep counting. False for
-- anybody but the platform's own account.
CREATE FUNCTION app.decide_swap_referrer(p_referrer uuid, p_approved boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    UPDATE public.swap_referrers
       SET status = CASE WHEN p_approved THEN 'approved' ELSE 'refused' END, decided_at = now()
     WHERE user_id = p_referrer;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Delivered swaps that came through a link, not in the book yet. The code was written only if it counted at the opening.
-- CREATE OR REPLACE keeps owner and grants.
CREATE OR REPLACE FUNCTION app.swap_referrals_due(p_limit integer) RETURNS TABLE (tenant_id uuid, swap_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.tenant_id, s.id
      FROM public.deposit_swaps s
      JOIN public.swap_referrers r ON r.code = s.referral_code
      JOIN public.deposit_swap_progress p ON p.swap_id = s.id
     WHERE p.stage = 'delivered'
       AND NOT EXISTS (SELECT 1 FROM public.swap_referral_earnings e WHERE e.swap_id = s.id)
     ORDER BY s.created_at
     LIMIT greatest(least(p_limit, 100), 0)
  $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.book_swap_referral(p_swap_id uuid, p_kept_usd numeric) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_referrer uuid;
  BEGIN
    SELECT r.user_id INTO v_referrer
      FROM public.deposit_swaps s
      JOIN public.deposit_swap_progress p ON p.swap_id = s.id
      JOIN public.swap_referrers r ON r.code = s.referral_code
     WHERE s.id = p_swap_id AND p.stage = 'delivered';
    IF v_referrer IS NULL THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_referral_earnings (swap_id, referrer_id, kept_usd, share_bps)
      SELECT p_swap_id, v_referrer, p_kept_usd, c.share_bps
        FROM public.swap_referral_shares c ORDER BY c.id DESC LIMIT 1
      ON CONFLICT (swap_id) DO NOTHING;
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- Its columns change, so it is made again. Who waits for an answer comes first.
DROP FUNCTION app.swap_referral_book();
--> statement-breakpoint
CREATE FUNCTION app.swap_referral_book()
  RETURNS TABLE (referrer_id uuid, name text, code text, payout_address text, status text, swaps integer,
                 owed_usd numeric, paid_usd numeric, last_paid_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.user_id, u.display_name, r.code, r.payout_address, r.status, e.swaps, e.owed, p.paid, p.last_at
      FROM public.swap_referrers r
      JOIN public.users u ON u.id = r.user_id
      CROSS JOIN LATERAL (SELECT count(*)::integer AS swaps, coalesce(sum(x.owed_usd), 0) AS owed
                            FROM public.swap_referral_earnings x WHERE x.referrer_id = r.user_id) e
      CROSS JOIN LATERAL (SELECT coalesce(sum(x.usd), 0) AS paid, max(x.paid_at) AS last_at
                            FROM public.swap_referral_payments x WHERE x.referrer_id = r.user_id) p
     WHERE app.invite_allowed()
     ORDER BY (r.status = 'waiting') DESC, e.owed - p.paid DESC, u.display_name
     LIMIT 500
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.swap_referral_counts(text) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.decide_swap_referrer(uuid, boolean) OWNER TO defigents_referrals;
--> statement-breakpoint
ALTER FUNCTION app.swap_referral_book() OWNER TO defigents_referrals;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_referrals;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.swap_referral_counts(text), app.decide_swap_referrer(uuid, boolean),
  app.swap_referral_book() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.swap_referral_counts(text), app.decide_swap_referrer(uuid, boolean),
  app.swap_referral_book() TO defigents_app;
