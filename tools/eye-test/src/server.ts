import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import type { AnswerRequest } from './app/contract.ts';
import type { EyeTest } from './app/eye-test.ts';
import { ROOT } from './data/paths.ts';
import { EyeTestError } from './domain/errors.ts';

/** Serves the page and its few calls, to this computer only. */

const LARGEST_BODY = 100_000;
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.ts': 'text/javascript' };
/** The page also uses the pure logic: nothing else of the server is reachable. */
const PUBLIC = [join(ROOT, 'web'), join(ROOT, 'src', 'domain')];

function send(response: ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  send(response, status, 'application/json', JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request.setEncoding('utf8')) {
    text += String(chunk);
    if (text.length > LARGEST_BODY) throw new EyeTestError('too-large', 'Too much text.');
  }
  const value: unknown = JSON.parse(text);
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

const isText = (x: unknown): x is string => typeof x === 'string';
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function isPlan(x: unknown): boolean {
  if (x === null) return true;
  if (typeof x !== 'object') return false;
  const { side, limit, stop, target } = x as Record<string, unknown>;
  return (
    (side === 'long' || side === 'short') && (limit === null || isNumber(limit)) && isNumber(stop) && isNumber(target)
  );
}

function parseAnswer(body: Record<string, unknown>): AnswerRequest {
  const { question, plan, reasons, note, levels } = body;
  const valid =
    isNumber(question) &&
    isPlan(plan) &&
    isText(note) &&
    Array.isArray(reasons) &&
    reasons.every(isText) &&
    Array.isArray(levels) &&
    levels.every(isNumber);
  if (!valid) throw new EyeTestError('bad-request', 'The answer is not complete.');
  return { question, plan: plan as AnswerRequest['plan'], reasons, note, levels };
}

async function callApi(test: EyeTest, method: string, path: string, request: IncomingMessage): Promise<unknown> {
  const [, deck = '', action = ''] = /^\/api\/decks\/([a-z0-9-]+)\/(\w+)$/.exec(path) ?? [];
  switch (`${method} ${action}`) {
    case 'GET ':
      if (path === '/api/decks') return test.decks();
      break;
    case 'GET question':
      return test.current(deck);
    case 'GET results':
      return test.results(deck);
    case 'POST wait': {
      const { question, minutes } = await readBody(request);
      return test.wait(deck, Number(question), Number(minutes));
    }
    case 'POST answer':
      return test.answer(deck, parseAnswer(await readBody(request)));
  }
  throw new EyeTestError('not-found', 'There is nothing here.');
}

function sendFile(response: ServerResponse, path: string): void {
  const file = resolve(ROOT, path === '/' ? 'web/index.html' : `.${path}`);
  const type = TYPES[extname(file)];
  if (type === undefined || !PUBLIC.some((folder) => file.startsWith(folder + sep))) {
    sendJson(response, 404, { error: { code: 'not-found', message: 'There is nothing here.' } });
    return;
  }
  const text = readFileSync(file, 'utf8');
  send(response, 200, type, extname(file) === '.ts' ? stripTypeScriptTypes(text) : text);
}

/** Another site open in the same browser must not be able to answer for the person. */
function comesFromThisPage(request: IncomingMessage): boolean {
  const host = request.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return false;
  return (
    request.method !== 'POST' ||
    (request.headers.origin === `http://${host}` && request.headers['content-type'] === 'application/json')
  );
}

async function handle(test: EyeTest, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  if (!comesFromThisPage(request)) {
    sendJson(response, 403, { error: { code: 'forbidden', message: 'Open the page on this computer.' } });
  } else if (pathname.startsWith('/api/')) {
    sendJson(response, 200, await callApi(test, request.method ?? 'GET', pathname, request));
  } else {
    sendFile(response, pathname);
  }
}

function sendError(response: ServerResponse, error: unknown): void {
  if (error instanceof EyeTestError) {
    sendJson(response, error.code === 'not-found' ? 404 : 400, { error: { code: error.code, message: error.message } });
    return;
  }
  console.error(error);
  sendJson(response, 500, {
    error: { code: 'internal', message: 'Something went wrong. The details are in the window that runs the test.' },
  });
}

export function createEyeTestServer(test: EyeTest): Server {
  return createServer((request, response) => {
    handle(test, request, response).catch((error: unknown) => {
      sendError(response, error);
    });
  });
}
