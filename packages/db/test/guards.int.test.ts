import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerClient } from './helpers.ts';

/**
 * Structural guards: they fail as soon as a future migration forgets a security rule,
 * e.g. a new tenant table without forced RLS.
 */
/** Reference data shared by every tenant (ADR 0004): no RLS, never writable by the app role. */
const GLOBAL_TABLES = new Set([
  'chains',
  'bootstrap_tokens',
  'assets',
  'latest_prices',
  'yield_pools',
  'protocols',
  'incentive_campaigns',
  'job_status',
  'tracked_addresses',
  'tracked_perp_positions',
  'trader_candidates',
  'tracked_balances',
  'market_signals',
  'tracked_sync',
  'smart_money_lists',
  'candidate_positions',
  'pool_links',
  'airdrop_projects',
  'airdrop_tasks',
  'airdrop_updates',
  'airdrop_posts',
  'airdrop_proposals',
  'airdrop_facts',
  'airdrop_logos',
  'airdrop_candidates',
  'engine_leases',
  'strategy_runs',
  'strategy_versions',
  'funding_trials',
  'funding_trial_equity',
  'funding_trial_events',
  'funding_limit_probes',
  'swap_quote_samples',
  'swap_fee_choices',
  'signup_choices',
  'swap_fee_accounts',
  'swap_provider_choices',
  'swap_referral_shares',
  'swap_coins',
  'eye_test_decks',
  'eye_test_questions',
  'trade_ideas',
  'news_sources',
  'news_stories',
  'news_posts',
  'news_images',
]);
/**
 * Tables of the signer's own role only (ADR 0039, 0041): the app role has no privilege at all, the
 * signer role none elsewhere. signer_platform is global (one row, no RLS); managed_keys is tenant
 * data with forced RLS that lets only the signer role through.
 */
const SIGNER_TABLES: Record<string, readonly string[]> = {
  managed_keys: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  signer_platform: ['SELECT', 'INSERT', 'UPDATE'],
  swap_deposit_phrase: ['SELECT', 'INSERT', 'UPDATE'],
  swap_ticket_signatures: ['SELECT', 'INSERT'],
  swap_tickets: ['SELECT', 'INSERT'],
  venue_keys: ['SELECT', 'INSERT', 'UPDATE'],
  venue_nonces: ['SELECT', 'INSERT', 'UPDATE'],
  venue_signatures: ['SELECT', 'INSERT'],
};
/**
 * Columns of app tables the signer reads before signing: where a wallet may send funds and whether
 * it is paused (Agents 2), the mandates of orders and swaps (Agents 3), and the newest prices that
 * value a swap (3-8a). Read only, never written.
 */
const SIGNER_READS: Record<string, readonly string[]> = {
  agents_activations: ['paused_at', 'tenant_id'],
  assets: ['decimals', 'id', 'spam'],
  latest_prices: ['asset_id', 'ts', 'usd'],
  managed_wallets: ['id', 'paused_at', 'state', 'tenant_id'],
  trade_mandates: [
    'buy_asset',
    'cross_margin',
    'expires_at',
    'id',
    'kind',
    'managed_wallet_id',
    'markets',
    'max_leverage',
    'max_order_notional',
    'max_sell',
    'max_total_notional',
    'min_buy',
    'network',
    'reduce_only',
    'revoked_at',
    'sell_asset',
    'sides',
    'tenant_id',
    'venue',
  ],
  withdrawal_addresses: ['active_from', 'address', 'family', 'tenant_id'],
};
/** Global hypertables (no tenant data): readable by the app role, never writable. */
const GLOBAL_HYPERTABLES = new Set([
  'prices',
  'price_candles',
  'tracked_events',
  'positioning_history',
  'market_metrics',
  'market_candles',
]);
/** Every SECURITY DEFINER function and the narrow role that must own it. */
const DEFINER_OWNERS: Record<string, string> = {
  add_market_metrics: 'defigents_refdata',
  airdrop_add_post: 'defigents_curator',
  airdrop_add_update: 'defigents_curator',
  airdrop_adopt_proposals: 'defigents_curator',
  airdrop_candidate_to_card: 'defigents_curator',
  airdrop_decide_proposal: 'defigents_curator',
  airdrop_delete: 'defigents_curator',
  airdrop_delete_logo: 'defigents_curator',
  airdrop_delete_update: 'defigents_curator',
  airdrop_merge_candidate: 'defigents_curator',
  airdrop_publish: 'defigents_curator',
  airdrop_record_posts: 'defigents_curator',
  airdrop_record_reading_failure: 'defigents_curator',
  airdrop_save: 'defigents_curator',
  airdrop_save_facts: 'defigents_curator',
  airdrop_save_reading: 'defigents_curator',
  airdrop_set_candidate: 'defigents_curator',
  airdrop_set_logo: 'defigents_curator',
  alert_delivered: 'defigents_notifier',
  alerts_due: 'defigents_notifier',
  book_swap_referral: 'defigents_referrals',
  bootstrap_token_check: 'defigents_auth',
  bootstrap_token_consume: 'defigents_auth',
  choose_signup: 'defigents_auth',
  choose_swap_fee: 'defigents_operator',
  choose_swap_fee_account: 'defigents_operator',
  choose_swap_provider: 'defigents_operator',
  choose_swap_referral_share: 'defigents_referrals',
  claim_own_swaps: 'defigents_scheduler',
  decide_swap_referrer: 'defigents_referrals',
  deposit_swaps_due: 'defigents_scheduler',
  device_link_check: 'defigents_auth',
  device_link_consume: 'defigents_auth',
  engine_claim: 'defigents_scheduler',
  engine_release: 'defigents_scheduler',
  follow_trade_idea: 'defigents_strategist',
  invite_allowed: 'defigents_auth',
  invite_create: 'defigents_auth',
  invite_revoke: 'defigents_auth',
  invites_list: 'defigents_auth',
  news_add_source: 'defigents_curator',
  news_forget_images: 'defigents_curator',
  news_keep: 'defigents_curator',
  news_leave_out: 'defigents_curator',
  news_record_failure: 'defigents_curator',
  news_record_image: 'defigents_curator',
  news_record_posts: 'defigents_curator',
  news_remove_source: 'defigents_curator',
  news_turn_source: 'defigents_curator',
  open_trade_idea: 'defigents_strategist',
  operator_scans: 'defigents_operator',
  own_swap_costs_due: 'defigents_scheduler',
  own_swap_ledger: 'defigents_operator',
  post_limit_probe: 'defigents_strategist',
  raise_alert: 'defigents_notifier',
  raise_operator_alert: 'defigents_notifier',
  record_candidate_error: 'defigents_tracker',
  record_evm_error: 'defigents_tracker',
  record_evm_moves: 'defigents_tracker',
  record_job_run: 'defigents_scheduler',
  record_market_candles: 'defigents_refdata',
  record_market_metrics: 'defigents_refdata',
  record_market_signals: 'defigents_refdata',
  record_perp_moves: 'defigents_tracker',
  record_positioning: 'defigents_tracker',
  record_prices: 'defigents_refdata',
  record_strategy_run: 'defigents_strategist',
  record_swap_quotes: 'defigents_refdata',
  record_swap_referral_payment: 'defigents_referrals',
  record_tracker_error: 'defigents_tracker',
  recovery_code_redeem: 'defigents_auth',
  register_strategy_version: 'defigents_strategist',
  replace_candidate_positions: 'defigents_tracker',
  replace_incentive_campaigns: 'defigents_refdata',
  replace_protocols: 'defigents_refdata',
  replace_smart_money_list: 'defigents_tracker',
  replace_trader_candidates: 'defigents_tracker',
  replace_yield_pools: 'defigents_refdata',
  save_candidate_analysis: 'defigents_tracker',
  save_eye_test_deck: 'defigents_strategist',
  save_funding_step: 'defigents_strategist',
  save_perp_account: 'defigents_tracker',
  save_perp_curves: 'defigents_tracker',
  save_pool_links: 'defigents_refdata',
  save_strategy_results: 'defigents_strategist',
  save_swap_coins: 'defigents_refdata',
  save_tracked_balances: 'defigents_tracker',
  save_tracked_chains: 'defigents_tracker',
  session_resolve: 'defigents_auth',
  set_strategy_stage: 'defigents_strategist',
  settle_limit_probe: 'defigents_strategist',
  signup_take: 'defigents_auth',
  start_funding_trial: 'defigents_strategist',
  stop_funding_trial: 'defigents_strategist',
  swap_kept_totals: 'defigents_operator',
  swap_referral_book: 'defigents_referrals',
  swap_referral_book_swaps: 'defigents_referrals',
  swap_referral_counts: 'defigents_referrals',
  swap_referrals_due: 'defigents_referrals',
  telegram_chat_user: 'defigents_notifier',
  telegram_link: 'defigents_notifier',
  telegram_unlink: 'defigents_notifier',
  track_address: 'defigents_tracker',
  track_latest_price: 'defigents_refdata',
  tracked_followed: 'defigents_tracker',
  upsert_assets: 'defigents_refdata',
  upsert_price_candles: 'defigents_refdata',
  wallet_refs: 'defigents_scheduler',
};

let owner: pg.Client;

beforeAll(async () => {
  owner = await ownerClient();
});

afterAll(async () => {
  await owner.end();
});

describe('security guards', () => {
  it('the application role is neither superuser nor able to bypass RLS', async () => {
    const { rows } = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean; rolcanlogin: boolean }>(
      `SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'defigents_app'`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: true });
  });

  it('every table is either global (read-only for the app), a hypertable, or protected by forced RLS', async () => {
    const { rows } = await owner.query<{ table: string; rls: boolean; forced: boolean; policies: number }>(`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND c.relname NOT IN (SELECT hypertable_name FROM timescaledb_information.hypertables)
      ORDER BY c.relname`);
    expect(rows.map((r) => r.table)).toEqual(
      expect.arrayContaining([
        'audit_log',
        'balance_snapshot_runs',
        'exchange_accounts',
        'memberships',
        'passkeys',
        'sessions',
        'tenants',
        'users',
        'wallet_chains',
        'wallets',
      ]),
    );
    const unprotected = rows
      .filter((r) => !GLOBAL_TABLES.has(r.table) && r.table !== 'signer_platform')
      .filter((r) => !r.rls || !r.forced || r.policies === 0)
      .map((r) => r.table);
    expect(unprotected).toEqual([]);
  });

  it('the signer role is a plain login role, never superuser, never able to bypass RLS', async () => {
    const { rows } = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean; rolcanlogin: boolean }>(
      `SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'defigents_signer'`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: true });
  });

  it('only the signer role reaches the sealed keys, and it reaches nothing else', async () => {
    const privileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    const { rows } = await owner.query<{ role: string; table: string; privilege: string }>(
      `
      SELECT r AS role, c.relname AS table, p AS privilege
      FROM unnest(ARRAY['defigents_app', 'defigents_signer']) AS r
      CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN unnest($1::text[]) AS p
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v')
        AND has_table_privilege(r, c.oid, p)
        AND (r = 'defigents_signer' OR c.relname = ANY($2::text[]))
      ORDER BY 1, 2, 3`,
      [privileges, Object.keys(SIGNER_TABLES)],
    );
    const expected = Object.entries(SIGNER_TABLES).flatMap(([table, granted]) =>
      [...granted]
        .sort((a, b) => a.localeCompare(b))
        .map((privilege) => ({ role: 'defigents_signer', table, privilege })),
    );
    expect(rows).toEqual(expected);
  });

  it('elsewhere the signer role only reads the columns it checks before signing (Agents 2)', async () => {
    const { rows } = await owner.query<{ table: string; column: string; privilege: string }>(
      `
      SELECT table_name AS table, column_name AS column, privilege_type AS privilege
      FROM information_schema.column_privileges
      WHERE grantee = 'defigents_signer' AND table_schema = 'public' AND NOT (table_name = ANY($1::text[]))
      ORDER BY 1, 2, 3`,
      [Object.keys(SIGNER_TABLES)],
    );
    expect(rows).toEqual(
      Object.entries(SIGNER_READS).flatMap(([table, columns]) =>
        [...columns].sort((a, b) => a.localeCompare(b)).map((column) => ({ table, column, privilege: 'SELECT' })),
      ),
    );
  });

  it('global tables are never writable by the application role', async () => {
    const { rows } = await owner.query<{ table: string; writable: boolean }>(
      `
      SELECT t AS table,
             has_table_privilege('defigents_app', t, 'INSERT') OR has_table_privilege('defigents_app', t, 'UPDATE')
             OR has_table_privilege('defigents_app', t, 'DELETE') AS writable
      FROM unnest($1::text[]) AS t`,
      [[...GLOBAL_TABLES, ...GLOBAL_HYPERTABLES]],
    );
    expect(rows.filter((r) => r.writable)).toEqual([]);
  });

  it('definer functions are narrow, owned by a dedicated role without bypass, never public', async () => {
    const { rows } = await owner.query<{ fn: string; owner: string; pinned_path: boolean; public_exec: boolean }>(`
      SELECT p.proname AS fn, pg_get_userbyid(p.proowner) AS owner,
             coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%', false) AS pinned_path,
             has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prosecdef AND n.nspname IN ('public', 'app')
      ORDER BY p.proname`);
    expect(rows.map((r) => r.fn)).toEqual(Object.keys(DEFINER_OWNERS));
    for (const row of rows) {
      expect(row, row.fn).toEqual({ fn: row.fn, owner: DEFINER_OWNERS[row.fn], pinned_path: true, public_exec: false });
    }
    const { rows: roles } = await owner.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
      app_member: boolean;
    }>(
      `SELECT rolname, rolsuper, rolbypassrls, rolcanlogin, pg_has_role('defigents_app', oid, 'USAGE') AS app_member
       FROM pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname`,
      [[...new Set(Object.values(DEFINER_OWNERS))]],
    );
    expect(roles).toHaveLength(new Set(Object.values(DEFINER_OWNERS)).size);
    for (const role of roles) {
      expect(role, role.rolname).toEqual({
        rolname: role.rolname,
        rolsuper: false,
        rolbypassrls: false,
        rolcanlogin: false,
        app_member: false,
      });
    }
  });

  it('every tenant hypertable is unreachable by the application role and exposed only through a guarded view', async () => {
    const { rows } = await owner.query<{
      hypertable: string;
      direct: boolean;
      view_barrier: boolean | null;
      check_option: string | null;
    }>(
      `
      SELECT h.hypertable_name AS hypertable,
             (has_table_privilege('defigents_app', format('public.%I', h.hypertable_name), 'SELECT')
              OR has_table_privilege('defigents_app', format('public.%I', h.hypertable_name), 'INSERT')
              OR has_table_privilege('defigents_app', format('public.%I', h.hypertable_name), 'UPDATE')
              OR has_table_privilege('defigents_app', format('public.%I', h.hypertable_name), 'DELETE')) AS direct,
             (SELECT 'security_barrier=true' = ANY (c.reloptions) FROM pg_class c
               WHERE c.relname = 'tenant_' || h.hypertable_name AND c.relkind = 'v') AS view_barrier,
             (SELECT v.check_option FROM information_schema.views v
               WHERE v.table_schema = 'public' AND v.table_name = 'tenant_' || h.hypertable_name) AS check_option
      FROM timescaledb_information.hypertables h
      WHERE h.hypertable_schema = 'public' AND NOT (h.hypertable_name = ANY($1::text[]))`,
      [[...GLOBAL_HYPERTABLES]],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row, row.hypertable).toEqual({
        hypertable: row.hypertable,
        direct: false,
        view_barrier: true,
        check_option: 'CASCADED',
      });
    }
  });

  it('global hypertables hold no tenant data and are read-only for the application role', async () => {
    const { rows } = await owner.query<{ hypertable: string; has_tenant: boolean; can_read: boolean }>(
      `
      SELECT t AS hypertable,
             EXISTS (SELECT 1 FROM information_schema.columns c
                      WHERE c.table_schema = 'public' AND c.table_name = t AND c.column_name = 'tenant_id') AS has_tenant,
             has_table_privilege('defigents_app', format('public.%I', t), 'SELECT') AS can_read
      FROM unnest($1::text[]) AS t`,
      [[...GLOBAL_HYPERTABLES]],
    );
    for (const row of rows) {
      expect(row, row.hypertable).toEqual({ hypertable: row.hypertable, has_tenant: false, can_read: true });
    }
  });

  it.each(['audit_log', 'auth_events'])('the application role can only append to %s', async (table) => {
    const { rows } = await owner.query<{ privilege: string; granted: boolean }>(
      `SELECT p AS privilege, has_table_privilege('defigents_app', $1, p) AS granted
       FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p`,
      [table],
    );
    expect(Object.fromEntries(rows.map((r) => [r.privilege, r.granted]))).toEqual({
      SELECT: true,
      INSERT: true,
      UPDATE: false,
      DELETE: false,
      TRUNCATE: false,
    });
  });
});
