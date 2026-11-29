# 0007 — Esecuzione delle operazioni: modello ibrido

- **Stato:** Accettato
- **Data:** 2026-11-29

## Contesto
Oggi l'app legge soltanto. Più avanti dovrà anche agire: claim, swap, bridge, interazioni con i protocolli, ordini sui perp DEX, automazioni. Bisogna decidere chi firma.

Il brief prevedeva solo il **signer interno** (Fase 6), cioè hot wallet con chiavi cifrate dentro l'app. L'utente però:
- usa i wallet esterni più diffusi (MetaMask, Trust Wallet, Phantom);
- tiene i fondi principali fuori dall'app;
- vuole un'app completa sia su PC sia su mobile.

## Decisione
L'app non firma in un solo modo: **ogni operazione è un intento** ("scambia 100 USDC in ETH su Arbitrum"). Un `RouteProvider` lo trasforma in transazione e l'utente sceglie **chi la esegue**. Ci sono tre esecutori dietro la stessa interfaccia `ExecutionProvider`.

| Esecutore | Chi firma | Per cosa | Chiavi nell'app |
|---|---|---|---|
| `BrowserWalletExecutor` | l'utente, nel suo wallet | operazioni manuali, fondi principali, hardware wallet | nessuna |
| `LocalSigner` | il signer isolato (Fase 6) | automazioni e routine ripetitive | sì, cifrate, solo hot wallet con pochi fondi |
| Permessi delegati (`SessionKeyExecutor`, agent wallet dei perp DEX) | una chiave con poteri limitati | trading sui perp DEX, automazione per gli utenti del SaaS | solo chiavi senza permesso di prelievo |

### Wallet esterni
- **Connessione con gli standard, non con un wallet specifico:**
  - EVM: EIP-6963 per le estensioni (MetaMask, Trust Wallet, Phantom, Rabby);
  - Solana: Wallet Standard;
  - mobile: WalletConnect, che apre l'app del wallet.

  La libreria si sceglie all'implementazione e sta dietro un adapter nel web, così si può sostituire.
- **Collegare un wallet non è un login:** dimostra solo che l'utente controlla quell'indirizzo, con una firma di un messaggio leggibile, legato al dominio e con scadenza. L'accesso all'app resta con la passkey (ADR 0006).
- **La transazione la costruisce il server, la firma e la invia il wallet.** L'app registra nell'audit l'intento e l'hash risultante.
- **Un server compromesso potrebbe proporre una transazione malevola.** Difese:
  - simulazione dell'app con i cambi di saldo attesi, mostrata prima della firma;
  - il wallet mostra a sua volta cosa si firma;
  - niente approval illimitati di default;
  - per i fondi importanti, hardware wallet.

### Ordine di implementazione
La firma con wallet esterno arriva **prima** del signer interno, perché non custodisce chiavi e dà subito le prime azioni. Si parte con i claim nella Fase 2. Il signer interno resta per le automazioni (Fase 6), i permessi delegati per i perp DEX e il SaaS.

## Alternative scartate
- **Solo signer interno:** costringerebbe a spostare chiavi o fondi nell'app anche per operazioni manuali occasionali. Rischio inutile.
- **Solo wallet esterni:** niente automazioni, perché ogni firma richiede l'utente presente.
- **Wallet come login (Sign-In With Ethereum):** scomodo con un hardware wallet e più esposto al phishing della passkey. Resta un'opzione per il SaaS.
- **Wallet "embedded" di terze parti (MPC, chiavi gestite da un fornitore):** aggiungono un custode esterno e un fornitore difficile da sostituire.

## Conseguenze
- `ExecutionProvider` ha tre implementazioni previste; policy, simulazione e audit valgono per tutte.
- L'interfaccia di ogni azione mostra la scelta dell'esecutore, la simulazione e i limiti applicati.
- Su mobile la firma esterna passa da WalletConnect, un po' meno fluida. Le automazioni col signer interno si confermano invece con la passkey (Face ID o impronta).
- Bitcoin e Tron hanno meno standard di connessione dei wallet nel browser. Per loro si parte in sola lettura e la firma si valuta quando serve un'azione concreta.

## Quando rivederla
- Quando ERC-7715 / ERC-7710 (permessi richiesti al wallet) diventano finali: possono sostituire parte del signer interno.
- Quando gli smart wallet controllati da passkey saranno maturi e diffusi sulle chain usate.
- Se un wallet esterno molto usato non supporta gli standard scelti.
