/**
 * Public, well-known Solana address used by the recorded fixtures (an exchange hot wallet).
 * Never put the user's wallets in fixtures (fase-1 rules).
 */
export const PUBLIC_SOLANA_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

/** Public, well-known SNS names for the fixtures (never the user's). */
export const SNS_TEST_NAMES = { known: 'bonfida.sol', unknown: 'defigents-no-such-name-zz9.sol' } as const;
