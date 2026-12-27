# Spike di esecuzione (Agents 3-2)

Prototipo usa e getta del [piano Agents 3](../../docs/piani/fase-agents-3.md), fuori dal workspace e dalle regole
di qualità. Non importare nulla da qui: il codice vero si riscrive pulito nel signer e negli adapter.
Risultati: [docs/research/05-esecuzione.md](../../docs/research/05-esecuzione.md).

`npm install` in questa cartella (le stesse librerie del signer: `@noble/curves`, `@noble/hashes`; `viem` solo per
leggere i contratti e decodificare il calldata degli aggregatori).

| Comando | Cosa fa |
|---|---|
| `node src/hl/vectors.mjs` | rifà i vettori di firma dell'SDK Python di Hyperliquid con `src/hl/sign.mjs` |
| `node src/hl/probe.mjs` | testnet: letture e azioni firmate da una chiave usa e getta (creata in `output/testnet-key.json`); controlla l'indirizzo recuperato dalla firma |
| `node src/hl/stream.mjs [secondi] [mainnet]` | flussi websocket: frequenza, ping, richieste dal websocket, riconnessione |
| `node src/hl/bridge.mjs` | quale USDC accetta il Bridge2 su Arbitrum e su Arbitrum Sepolia |
| `node src/hl/funded.mjs` | giro completo sulla testnet: servono USDC finti sul conto usa e getta |
| `node src/swap/jupiter.mjs [in] [out] [importo]` | Jupiter `/build` e cosa il signer può controllare nell'istruzione |
| `node src/swap/decode-evm.mjs <cartella>` | decodifica il calldata di Kyber, Velora e LI.FI salvato dalle chiamate curl |
| `node src/swap/reference.mjs` | mid di Hyperliquid contro il prezzo eseguibile di Jupiter e Kyber |
| `node src/perp/pacifica.mjs` | testnet di Pacifica: un ordine firmato bene e uno firmato male |
| `VPS_SSH=<utente@indirizzo> node src/perp/pacifica-preflight.mjs` | mainnet di Pacifica, senza fondi: il VPS può operare? ([Agents 8](../../docs/piani/fase-agents-8.md)) |
| `VPS_SSH=<utente@indirizzo> node src/perp/pacifica-agent-key.mjs` | cosa può fare la chiave per gli ordini, e il limite sugli indirizzi IP |
| `node src/perp/pacifica-agent-escalation.mjs` | la chiave per gli ordini può allargarsi i permessi da sola? |
| `node spikes/execution/src/perp/txflow-vectors.mjs` | dalla radice del repository, senza rete: rifà le firme di esempio di TxFlow ([Agents 9](../../docs/piani/fase-agents-9.md)) |
| `node spikes/execution/src/perp/txflow-orders.mjs` | testnet di TxFlow: conto usa e getta, ordine in attesa, nostro id, doppioni |
| `node spikes/execution/src/perp/txflow-position.mjs` | dopo `txflow-orders`: posizione con stop e take profit, stop spostato, prelievo |
| `node spikes/execution/src/perp/txflow-stream.mjs` | dopo `txflow-orders`: flusso in tempo reale e uno stop che scatta |
| `node spikes/execution/src/perp/imperial-account.mjs` | Imperial: deposito, prelievo e chiave delegata di conti pubblici, solo simulati; ordini ritrovati dal contatore |
| `node spikes/execution/src/perp/imperial-session.mjs` | Imperial: durata e revoca dell'accesso, con una chiave usa e getta |
| `node spikes/execution/src/perp/arch-vectors.mjs` | dalla radice, come quelli sotto. Arch: le nostre firme contro gli esempi del suo SDK |
| `node spikes/execution/src/perp/arch-chain.mjs [pagine]` | Arch: depositi e prelievi veri di conti pubblici, riscritti e confrontati |
| `node spikes/execution/src/perp/arch-orders.mjs [conti]` | Arch: ordini ritrovati con il loro numero, e per quanto tempo restano leggibili |
| `node spikes/execution/src/perp/arch-testnet.mjs` | chain di prova di Arch: conto perp aperto, uscita chiesta e annullata con una chiave usa e getta |
| `node spikes/execution/src/perp/arch-bridge.mjs <1, 2 o 3>` | ponte USDC di Arch, senza fondi: accesso e indirizzi di deposito, prelievi di altri riscritti, un primo versamento |
| `VPS_SSH=<utente@indirizzo> node spikes/execution/src/perp/arch-preflight.mjs` | mainnet di Arch, senza fondi: le nostre firme sono accettate? Anche dal VPS |

`output/` (chiavi usa e getta della testnet) e `node_modules/` non vanno nel repository.
