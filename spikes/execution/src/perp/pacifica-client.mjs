// Shared by the Pacifica probes of Agents 8-1: throwaway keys, signed bodies, and the same curl from this PC or the server.
import { spawn } from 'node:child_process';
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';

export const API = 'https://api.pacifica.fi/api/v1';

const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
      : v;

export const newKey = () => {
  const secret = ed25519.utils.randomPrivateKey();
  return { secret, address: base58.encode(ed25519.getPublicKey(secret)) };
};

/** A request body: the header fields next to the data, signed over {type, header, data} by the account or by a linked key. */
export const signed = (type, data, { account, signer = account, tamper = '' }) => {
  const header = { timestamp: Date.now(), expiry_window: 30_000 };
  const message = JSON.stringify(sortKeys({ type, ...header, data })) + tamper;
  const signature = base58.encode(ed25519.sign(new TextEncoder().encode(message), signer.secret));
  const agent = signer === account ? {} : { agent_wallet: signer.address };
  return JSON.stringify({ account: account.address, signature, ...header, ...agent, ...data });
};

/** curl from 'pc' or 'vps'; the body goes through stdin, so nothing is left in a command line. */
export const curl = (from, url, { body, extra = '' } = {}) => {
  const post = body ? `-X POST -H 'content-type: application/json' --data-binary @-` : '';
  const command = `curl -sS -m 15 ${extra} ${post} -w '\\n%{http_code} %{time_total}' '${url}'`;
  const vps = ['ssh', ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=10', process.env.VPS_SSH, command]];
  const [program, args] = from === 'vps' ? vps : ['bash', ['-c', command]];
  return new Promise((resolve) => {
    const run = spawn(program, args, { timeout: 30_000 });
    let out = '';
    let err = '';
    run.stdout.on('data', (d) => (out += d));
    run.stderr.on('data', (d) => (err += d));
    run.on('close', () => {
      const lines = out.trim().split('\n');
      const [status, seconds] = (lines.pop() ?? '').split(' ');
      resolve({ status, ms: Math.round(Number(seconds) * 1000), text: lines.join(' ').trim() || err.trim() });
    });
    run.stdin.end(body ?? '');
  });
};

/** Answers quote the caller's address: never print it. */
const hideIps = (t) => t.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>').replace(/IP address \S+/g, 'IP address <ip>');

/** What the exchange said, without the envelope and with addresses shortened. */
export const said = (r) => {
  try {
    const { success, error, data } = JSON.parse(r.text);
    const text = success ? `OK ${JSON.stringify(data)}` : error;
    return `${r.status} ${hideIps(text).replace(/[1-9A-HJ-NP-Za-km-z]{40,}/g, (a) => `${a.slice(0, 4)}…`)}`;
  } catch {
    return `${r.status} ${r.text.slice(0, 200)}`;
  }
};
