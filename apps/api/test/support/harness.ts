import type { CeremonyStart, MeResponse } from '@defigents/api-contract';
import { createBootstrapToken, createDatabase, type DatabaseHandle } from '@defigents/db';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { expect, inject } from 'vitest';
import { buildApp, type AppDeps } from '../../src/app.ts';
import { randomToken, sha256Hex } from '../../src/auth/crypto.ts';
import { MemoryFlowStore } from '../../src/auth/flows.ts';
import type { ApiConfig } from '../../src/config.ts';
import { SESSION_COOKIE } from '../../src/http/session.ts';
import { SoftAuthenticator } from './authenticator.ts';

export const ORIGIN = 'http://localhost:3000';

type Payload = NonNullable<InjectOptions['payload']>;

export function testConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    databaseUrl: inject('appUrl'),
    valkeyUrl: undefined,
    host: '127.0.0.1',
    port: 0,
    logLevel: 'silent',
    trustProxy: 'loopback',
    webOrigin: ORIGIN,
    relyingParty: { id: 'localhost', name: 'DeFiGents test' },
    session: { idleSeconds: 1800, maxSeconds: 43_200, reauthSeconds: 300 },
    authRateLimitPerMinute: 1000,
    exposeOpenApi: true,
    exchangeSealKey: undefined,
    signer: undefined,
    telegramBot: undefined,
    venueNetwork: 'mainnet',
    backupDir: undefined,
    ...overrides,
  };
}

export interface TestApp {
  app: FastifyInstance;
  database: DatabaseHandle;
  close: () => Promise<void>;
}

export async function startApp(
  overrides: Partial<ApiConfig> = {},
  deps: Pick<
    AppDeps,
    | 'snapshotTrigger'
    | 'walletLookups'
    | 'followKickoff'
    | 'airdropReadKickoff'
    | 'channelChecker'
    | 'newsReadKickoff'
    | 'airdropFactsKickoff'
    | 'airdropVenuesKickoff'
    | 'airdropPointsKickoff'
    | 'signer'
    | 'transferNetwork'
    | 'venueGateway'
    | 'archGateway'
    | 'engineWaker'
    | 'swapQuoter'
    | 'depositSwapAsker'
    | 'depositSwapSigner'
    | 'ownSwapGas'
    | 'walletLooker'
    | 'fundingStepper'
    | 'basketStepper'
    | 'ichimokuStepper'
    | 'now'
    | 'sleep'
  > = {},
): Promise<TestApp> {
  const config = testConfig(overrides);
  const database = createDatabase({ connectionString: config.databaseUrl, maxConnections: 5 });
  const app = await buildApp({ config, db: database.db, flows: new MemoryFlowStore(), ...deps });
  return {
    app,
    database,
    close: async () => {
      await app.close();
      await database.close();
    },
  };
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

/** A browser stand-in: keeps the session cookie and always sends the web app's Origin. */
export class TestClient {
  readonly #app: FastifyInstance;
  readonly #origin: string;
  sessionToken: string | undefined;

  constructor(app: FastifyInstance, origin = ORIGIN) {
    this.#app = app;
    this.#origin = origin;
  }

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body?: Payload,
    headers: Record<string, string> = {},
  ): Promise<ApiResponse> {
    const response = await this.#app.inject({
      method,
      url,
      ...(body === undefined ? {} : { payload: body }),
      headers: {
        origin: this.#origin,
        ...(this.sessionToken ? { cookie: `${SESSION_COOKIE}=${this.sessionToken}` } : {}),
        ...headers,
      },
    });
    const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
    if (cookie) this.sessionToken = cookie.value === '' ? undefined : cookie.value;
    return { status: response.statusCode, body: response.body === '' ? undefined : response.json() };
  }

  post(url: string, body?: Payload): Promise<ApiResponse> {
    return this.request('POST', url, body);
  }

  put(url: string, body: Payload): Promise<ApiResponse> {
    return this.request('PUT', url, body);
  }

  patch(url: string, body: Payload): Promise<ApiResponse> {
    return this.request('PATCH', url, body);
  }

  get(url: string): Promise<ApiResponse> {
    return this.request('GET', url);
  }

  /** A GET whose answer is not JSON (an image): its status, headers and bytes. */
  async getRaw(url: string): Promise<{ status: number; headers: Record<string, unknown>; bytes: Buffer }> {
    const response = await this.#app.inject({
      method: 'GET',
      url,
      headers: {
        origin: this.#origin,
        ...(this.sessionToken ? { cookie: `${SESSION_COOKIE}=${this.sessionToken}` } : {}),
      },
    });
    return { status: response.statusCode, headers: response.headers, bytes: response.rawPayload };
  }

  delete(url: string): Promise<ApiResponse> {
    return this.request('DELETE', url);
  }

  async me(): Promise<MeResponse> {
    const response = await this.get('/api/me');
    expect(response.status).toBe(200);
    return response.body as MeResponse;
  }
}

export function errorCode(response: ApiResponse): string | undefined {
  const body = response.body as { error?: { code?: string } } | undefined;
  return body?.error?.code;
}

export async function newBootstrapToken(validMs = 600_000): Promise<string> {
  const token = randomToken();
  await createBootstrapToken(inject('ownerUrl'), sha256Hex(token), new Date(Date.now() + validMs));
  return token;
}

export function ceremony(response: ApiResponse): CeremonyStart {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as CeremonyStart;
}

export interface Account {
  client: TestClient;
  authenticator: SoftAuthenticator;
  recoveryCodes: string[];
  me: MeResponse;
}

/** Runs the whole first-access flow: bootstrap link, passkey creation, recovery codes. */
export async function setupAccount(app: FastifyInstance, name = 'Alice'): Promise<Account> {
  const client = new TestClient(app);
  const authenticator = new SoftAuthenticator(ORIGIN, 'localhost');
  const start = ceremony(
    await client.post('/api/auth/setup/options', {
      token: await newBootstrapToken(),
      displayName: name,
      workspaceName: `${name} workspace`,
    }),
  );
  const done = await client.post('/api/auth/setup/verify', {
    flowId: start.flowId,
    credential: authenticator.register(start.options),
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  const { recoveryCodes } = done.body as { recoveryCodes: string[] };
  return { client, authenticator, recoveryCodes, me: await client.me() };
}

/** First access with the token of an invite link, or without one where the address has none; returns the HTTP status of the first step. */
export async function acceptInvite(
  app: FastifyInstance,
  url: string,
  name: string,
): Promise<{ status: number; client: TestClient }> {
  const token = new URL(url).hash.replace('#token=', '') || url;
  const client = new TestClient(app);
  const authenticator = new SoftAuthenticator(ORIGIN, 'localhost');
  const options = await client.post('/api/auth/setup/options', {
    ...(token.startsWith('http') ? {} : { token }),
    displayName: name,
    workspaceName: `${name} workspace`,
  });
  if (options.status !== 200) return { status: options.status, client };
  const start = ceremony(options);
  const done = await client.post('/api/auth/setup/verify', {
    flowId: start.flowId,
    credential: authenticator.register(start.options),
  });
  return { status: done.status, client };
}

export async function loginWithPasskey(app: FastifyInstance, authenticator: SoftAuthenticator): Promise<TestClient> {
  const client = new TestClient(app);
  const start = ceremony(await client.post('/api/auth/login/options'));
  const done = await client.post('/api/auth/login/verify', {
    flowId: start.flowId,
    credential: authenticator.authenticate(start.options),
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return client;
}

export async function reauthenticate(client: TestClient, authenticator: SoftAuthenticator): Promise<ApiResponse> {
  const start = ceremony(await client.post('/api/auth/reauth/options'));
  return client.post('/api/auth/reauth/verify', {
    flowId: start.flowId,
    credential: authenticator.authenticate(start.options),
  });
}
