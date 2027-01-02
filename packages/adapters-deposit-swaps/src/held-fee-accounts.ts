/** Public accounts that hold something at each service, for the tests: never a wallet of ours. */
export const HELD_FEE_ACCOUNTS = {
  /** The example of Relay's own documentation. */
  relay: '0x03508bb71268bba25ecacc8f620e01866650532c',
  /** Of the makers of NEAR Intents. */
  nearIntents: 'defuse-labs.near',
  /** The address of the other fixtures: it holds nothing. */
  empty: '0x52908400098527886e0f7030069857d2e4169ee7',
} as const;
