/**
 * The signer's log: one JSON line per event, with a closed set of fields. Request bodies, phrases,
 * keys and passphrases have no field here, so they cannot reach the log by mistake.
 */
export interface LogFields {
  method?: string;
  path?: string;
  status?: number;
  ms?: number;
  code?: string;
  /** Class and system or SQLSTATE code of an unexpected error; never its message. */
  error?: string;
  state?: string;
  count?: number;
  host?: string;
  port?: number;
  /** The venue network signed for. */
  network?: string;
  /** How many addresses the trading keys may work from; never which. */
  tradingAddresses?: number;
}

export type Logger = (event: string, fields?: LogFields) => void;

export const jsonLogger: Logger = (event, fields = {}) => {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), service: 'signer', event, ...fields })}\n`);
};
