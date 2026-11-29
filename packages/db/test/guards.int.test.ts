import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerClient } from './helpers.ts';

/**
 * Structural guards: they fail as soon as a future migration forgets a security rule,
 * e.g. a new tenant table without forced RLS.
 */
/** Reference data shared by every tenant (ADR 0004): no RLS, never writable by the app role. */
const GLOBAL_TABLES = new Set(['chains', 'bootstrap_tokens']);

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
      expect.arrayContaining(['audit_log', 'memberships', 'passkeys', 'sessions', 'tenants', 'users', 'wallets']),
    );
    const unprotected = rows
      .filter((r) => !GLOBAL_TABLES.has(r.table))
      .filter((r) => !r.rls || !r.forced || r.policies === 0)
      .map((r) => r.table);
    expect(unprotected).toEqual([]);
  });

  it('global tables are never writable by the application role', async () => {
    const { rows } = await owner.query<{ table: string; writable: boolean }>(
      `
      SELECT t AS table,
             has_table_privilege('defigents_app', t, 'INSERT') OR has_table_privilege('defigents_app', t, 'UPDATE')
             OR has_table_privilege('defigents_app', t, 'DELETE') AS writable
      FROM unnest($1::text[]) AS t`,
      [[...GLOBAL_TABLES]],
    );
    expect(rows.filter((r) => r.writable)).toEqual([]);
  });

  it('pre-authentication lookups are narrow definer functions owned by a role without bypass', async () => {
    const { rows } = await owner.query<{ fn: string; owner: string; pinned_path: boolean; public_exec: boolean }>(`
      SELECT p.proname AS fn, pg_get_userbyid(p.proowner) AS owner,
             coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%', false) AS pinned_path,
             has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prosecdef AND n.nspname IN ('public', 'app')
      ORDER BY p.proname`);
    expect(rows.map((r) => r.fn)).toEqual([
      'bootstrap_token_check',
      'bootstrap_token_consume',
      'recovery_code_redeem',
      'session_resolve',
    ]);
    for (const row of rows) {
      expect(row, row.fn).toEqual({ fn: row.fn, owner: 'defigents_auth', pinned_path: true, public_exec: false });
    }
    const { rows: roles } = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean; app_member: boolean }>(`
      SELECT rolsuper, rolbypassrls, pg_has_role('defigents_app', 'defigents_auth', 'USAGE') AS app_member
      FROM pg_roles WHERE rolname = 'defigents_auth'`);
    expect(roles[0]).toEqual({ rolsuper: false, rolbypassrls: false, app_member: false });
  });

  it('every hypertable is unreachable by the application role and exposed only through a guarded view', async () => {
    const { rows } = await owner.query<{
      hypertable: string;
      direct: boolean;
      view_barrier: boolean | null;
      check_option: string | null;
    }>(`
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
      WHERE h.hypertable_schema = 'public'`);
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
