export { equalBytes, wipe } from './bytes.ts';
export { EVM_PATH, SOLANA_PATH, TAPROOT_PATH } from './derivation.ts';
export {
  assertPassphraseStrength,
  createPlatformKey,
  DEFAULT_KDF,
  isAcceptableKdf,
  MIN_PASSPHRASE_LENGTH,
  openPlatformKey,
  openWalletSecret,
  rewrapDek,
  sealWalletSecret,
  venueKeyPlace,
  walletPlace,
  type KdfParams,
  type PlatformKeyRecord,
  type SealedWalletKey,
} from './envelope.ts';
export { EnvelopeError, InvalidSecretError, WeakPassphraseError, WrongPassphraseError } from './errors.ts';
export {
  confirmationMatches,
  generateMnemonic,
  NEW_PHRASE_WORDS,
  wordCount,
  pickConfirmationPositions,
  type ConfirmationAnswer,
} from './mnemonic.ts';
export {
  addressesOf,
  decodeSecret,
  encodeSecret,
  exportText,
  parseImportedSecret,
  signingKeysOf,
  wipeSecret,
  wipeSigningKeys,
  type Family,
  type ManagedSecret,
  type SigningKeys,
  type WalletAddresses,
} from './secret.ts';
