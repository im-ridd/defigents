# Fase 2 — Airdrop e punti

- **Stato:** proposta del 2026-12-02, **sospesa lo stesso giorno** dall'utente per ripensare la sezione (vedi sotto).
  Prima si completa Earn.

## Ripensamento dell'utente (2026-12-02)
- I claim di Steem/Hive non c'entrano con gli airdrop.
- La sezione Airdrops deve essere soprattutto un **raccoglitore degli airdrop più seguiti e interessanti**, di tipi
  diversi (perp DEX e altri): un modello generico è difficile, va studiato come organizzarla.
- In futuro servirà probabilmente un agente che aggiorna dati, news, X/Twitter e altre fonti.
- Il piano qui sotto resta come base di partenza, da rifare dopo lo studio.
- **Riferimenti:** [brief §8.3 e §9](../PROJECT_BRIEF.md) · [ADR 0007](../adr/0007-esecuzione-ibrida.md) (esecuzione ibrida)
  · [ricerca §3.11–3.13](../research/01-provider-dati-ed-esecuzione.md) (Merkl, punti, simulazione)
- **Obiettivo:** un posto solo per gli airdrop che si seguono, i claim disponibili e il costo dei punti, e la prima
  azione firmata dal wallet esterno (un claim Merkl).

## Cosa c'è già e cosa manca
- **Già pronto:** ricompense Steem/Hive non riscosse nei saldi, storico delle transazioni con le fee (gas), posizioni
  e APR, audit log, riautenticazione.
- **Manca:** schede progetto, claim EVM, connessione dei wallet esterni, intenti e simulazione, punti, avvisi.
- **Da notare:** il brief chiede il "tracker punti dei perp DEX", ma la scelta dei perp DEX ha una sessione dedicata e
  l'utente non usa Lighter. In questa fase il tracker è generico (inserimento manuale + adapter "best effort" solo
  per i programmi indicati dall'utente); volume, fee, PnL e funding letti dalle venue arrivano con i `VenueAdapter`
  della sessione sui perp DEX e si agganciano allo stesso modello.

## Blocchi

### 2a — Schede progetto
- Nuova sezione **Airdrops** nel menu (anche nella barra in basso su telefono), con le schede Projects, Claims,
  Points.
- Scheda progetto del tenant: nome, stato (farming, snapshot annunciato, claim aperto, riscosso, perso), criteri noti,
  checklist dei task, scadenze (snapshot, apertura e chiusura del claim), wallet coinvolti, link, note.
- Elenco delle prossime scadenze in cima alla sezione.
- Tabelle `airdrop_projects`, `airdrop_tasks`, `airdrop_project_wallets` con RLS; API nel contratto Zod.

### 2b — Claim in lettura
- Capacità `ClaimableRewardsProvider` con contract test; primo adapter **Merkl** (`/v4/users/{address}/rewards`):
  importo maturato, già riscosso, da riscuotere, prove Merkle. Fixture su un indirizzo pubblico noto.
- Worker: lettura ogni 6 ore per i wallet EVM, tabella del tenant `claimable_rewards`.
- Scheda Claims: tutto ciò che si può riscuotere, per rete e wallet, con il valore in dollari. Dentro ci sono anche
  le ricompense Steem/Hive non riscosse (già lette). Totale "da riscuotere" anche in Earn.
- Da verificare all'inizio del blocco: limiti dell'API Merkl e se una chiamata copre tutte le chain.

### 2c — Wallet esterno e primo claim firmato
- **Connessione:** wagmi sopra viem (già usato), EIP-6963 per le estensioni (MetaMask, Trust Wallet, Phantom,
  Rabby), WalletConnect per il telefono. Libreria dietro un adapter nel web (ADR 0007).
- **Prova di controllo dell'indirizzo:** messaggio leggibile in formato EIP-4361, legato al dominio, con nonce e
  scadenza; verifica sul server (anche smart wallet con ERC-1271/6492). Non è un login.
- **Intenti:** tabella `execution_intents` (intento, wallet, chain, transazione non firmata, simulazione, stato, hash).
  Il server costruisce la chiamata `claim` del distributore Merkl, la simula (`alchemy_simulateAssetChanges` dietro una
  capacità `TxSimulator` con contract test) e mostra i cambi di saldo attesi; il wallet firma e invia; il worker
  conferma dalla receipt sulla chain. Intento e hash nell'audit log.
- ADR 0020: libreria dei wallet, intenti, simulazione, cosa si fa se la simulazione fallisce.
- **Serve all'utente:** un `projectId` gratuito di Reown (WalletConnect) per il telefono.

### 2d — Punti e costo per punto
- Programmi a punti del tenant collegati a una scheda progetto; punti nel tempo (inserimento manuale sempre
  disponibile, adapter "best effort" solo dove c'è un endpoint pubblico).
- Costi del farming: fee, PnL negativo, funding (manuali finché non ci sono i `VenueAdapter`), gas preso dallo
  storico per le transazioni verso i contratti del progetto, costo del capitale (capitale × tasso scelto × tempo).
- **Costo per punto** e **valore atteso per punto** a scenari (FDV e quota dell'airdrop ipotizzate dall'utente),
  confronto tra programmi.
- Importi come `bigint` + decimali; i valori calcolati senza `float` (ADR 0003).

### 2e — Avvisi minimi
- Notifiche nell'app (campanella e pagina): nuovo claim disponibile, scadenza entro N giorni, snapshot annunciato.
- Il canale esterno (Telegram o web push) e il motore di regole completo arrivano con la fase degli alert, insieme
  all'health factor, per non costruire due volte la stessa cosa. Da rivedere se l'utente vuole già un canale esterno.

## Fuori da questa fase
- `VenueAdapter` dei perp DEX e Hyperliquid (sessione dedicata).
- Firma su Solana (Phantom via Wallet Standard): si aggiunge quando c'è un'azione concreta, come per Bitcoin e Tron
  in ADR 0007. Phantom firma già le transazioni EVM.
- Claim Steem/Hive via Keychain: possibile blocco extra (2f) se l'utente lo vuole.
- Signer interno e automazioni (Fase 6); approval scanner (con il ledger).

## Lavori di contorno durante la fase
- Dal 2026-12-07: togliere l'eccezione `minimumReleaseAgeExclude` per cross-spawn 7.1.2 e il suo override.

## Criteri di completamento
- Una scheda progetto completa di task e scadenze, visibile anche su telefono a 390 px.
- I claim Merkl di un indirizzo pubblico noto coincidono con l'interfaccia di Merkl.
- Un claim Merkl reale riscosso dall'utente con MetaMask (estensione) e con WalletConnect (telefono), con
  simulazione mostrata prima della firma, conferma dalla chain e voce nell'audit log.
- Costo per punto calcolato su un programma reale dell'utente.
- `pnpm check` verde, README e STATO aggiornati.
