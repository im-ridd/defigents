export { wipe } from './bytes.ts';
export { EVM_PATH, SOLANA_PATH } from './derivation.ts';
export {
  assertPassphraseStrength,
  createPlatformKey,
  DEFAULT_KDF,
  MIN_PASSPHRASE_LENGTH,
  openPlatformKey,
  openWalletSecret,
  rewrapDek,
  sealWalletSecret,
  walletPlace,
  type KdfParams,
  type PlatformKeyRecord,
  type SealedWalletKey,
} from './envelope.ts';
export { EnvelopeError, InvalidSecretError, WrongPassphraseError } from './errors.ts';
export {
  confirmationMatches,
  generateMnemonic,
  NEW_PHRASE_WORDS,
  pickConfirmationPositions,
  type ConfirmationAnswer,
} from './mnemonic.ts';
export {
  addressesOf,
  decodeSecret,
  encodeSecret,
  exportText,
  parseImportedSecret,
  wipeSecret,
  type Family,
  type ManagedSecret,
  type WalletAddresses,
} from './secret.ts';
