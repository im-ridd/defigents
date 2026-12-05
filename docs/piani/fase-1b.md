# Fase 1b — Più reti, staking nativo e saldi manuali (proposta)

- **Stato:** confermata dall'utente il 2026-12-03 (ordine compreso); chiusa il 2026-12-03 senza Polkadot (scelta
  dell'utente) e con Cronos in attesa della chiave dell'explorer
- **Base:** richiesta dell'utente del 2026-12-03 ("prima di proseguire con la fase successiva ampliare coin e reti
  supportate"), [STATO](../STATO.md), ADR [0008](../adr/0008-wallet-per-famiglia-worker-e-code.md),
  [0010](../adr/0010-bitcoin-tron.md), [0011](../adr/0011-ton.md)

## Obiettivo
Leggere le reti che oggi mancano, lo staking nativo delle reti che lo hanno, e i saldi che nessuna rete può
mostrare (Monero) inseriti a mano con la data di acquisto, così il grafico del portafoglio resta giusto.

Già supportate e quindi fuori: Bitcoin (xpub, tutti i tipi di indirizzo) e Optimism ("OP Mainnet" fra le EVM).

## Blocchi, uno alla volta
1. **1b-1 — Saldi manuali (Monero per primo; fatto il 2026-12-03, [ADR 0022](../adr/0022-saldi-manuali.md)).** Una coin qualsiasi con quantità e data di acquisto (prezzo di
   acquisto facoltativo, per il PnL futuro); modifica ed eliminazione, nell'audit log. Entrano nel totale, nella
   lista delle coin, nella pagina della coin e nel grafico del valore dalla data di acquisto in poi. Prezzi dai
   fornitori che già usiamo (DefiLlama, CoinGecko per id). Tabella del tenant con RLS.
2. **1b-2 — Cronos (rimandato: serve la chiave).** Rete EVM: entra nel catalogo. Verificato il 2026-12-03: il
   nodo pubblico `evm.cronos.org` dà saldo in CRO e numero di transazioni; Alchemy non copre Cronos, l'API
   multichain di Etherscan non accetta la rete, l'API dell'explorer di Cronos vuole una chiave. L'utente la
   prenderà più avanti; senza, solo CRO e token noti letti dal nodo, senza storico.
3. **1b-3 — Dogecoin (fatto il 2026-12-03, [ADR 0023](../adr/0023-dogecoin.md)).** UTXO come Bitcoin, nel pacchetto
   `bitcoin` e nella stessa famiglia `bip122`: indirizzi (non ancora le `dgub`), saldi, attività e storico da
   BlockCypher.
4. **1b-4 — Cosmos Hub e THORChain (fatto il 2026-12-03, [ADR 0024](../adr/0024-cosmos-thorchain.md)).** Pacchetto
   `cosmos` (API LCD pubbliche): saldi con delegati, unbonding e RUNE in bond; staking e bond come posizioni in
   Earn con il tasso di Cosmos Hub; storico di Cosmos Hub (circa cinque mesi, quanto tengono i nodi). Resta da
   fare: storico di THORChain (Midgard) e token IBC/asset di THORChain.
5. **1b-5 — Kaspa (fatto il 2026-12-03, [ADR 0025](../adr/0025-kaspa.md)).** API pubblica `api.kaspa.org`: saldi e
   storico (niente staking).
6. **1b-6 — Staking nativo delle reti che leggiamo già (fatto il 2026-12-03,
   [ADR 0026](../adr/0026-staking-nativo-tron-solana-ton.md)):** TRX in staking, voti e ricompense (TronGrid), stake
   account di Solana, nominator pool di TON (TonAPI). Posizioni in Earn come lo Steem Power; le coin in staking
   contano nel saldo. Restano da fare i tassi (APR).
7. **1b-7 — Polkadot: tolto il 2026-12-03.** L'utente non ha DOT; rete in calo e costosa da integrare (formato di
   indirizzo proprio, saldi e staking spostati su Asset Hub, storico solo con la chiave di Subscan).

### Seconda parte (confermata dall'utente il 2026-12-05, senza Sui)
Richiesta dell'utente: chiudere le reti rimaste a metà e aggiungere Litecoin (indirizzi singoli e chiavi estese).
Sui tolto dall'utente lo stesso giorno. Ordine: THORChain, Litecoin, Cronos (l'utente ha la chiave). Controllo in produzione del
2026-12-05: a parte gli exchange (niente storico, per scelta), i saldi che lo storico non spiega sono RUNE (nessuno
storico di THORChain), ATOM (i nodi tengono circa cinque mesi) e il wallet Tron di prova (pagamenti di dapp del
2020). Le coin tenute senza prezzo sono quasi tutte spam; l'unica reale è `autoSUSDai` su Arbitrum (~200 unità).

8. **1b-8 — Storico di THORChain (fatto il 2026-12-05, [ADR 0024](../adr/0024-cosmos-thorchain.md))** da Midgard (`/v2/actions?address=`, gateway Liquify che già usiamo): invii,
   ricezioni, swap, bond e unbond, ricompense. Il bond resta letto dal nodo (Midgard non è la fonte critica).
9. **1b-9 — Litecoin (fatto il 2026-12-05, [ADR 0029](../adr/0029-litecoin.md))** nella famiglia `bip122` come Dogecoin: indirizzi (legacy, P2SH, `ltc1`) e chiavi estese
   (`Ltub`/`Mtub`/`zpub`), saldi e storico da un'API in stile Esplora (litecoinspace.org, verificata il 2026-12-05);
   prezzi e candele come le altre coin (LTC ha il mercato su Binance).
10. **1b-2 — Cronos (fatto il 2026-12-05, [ADR 0030](../adr/0030-cronos.md))**: saldi da dRPC, storico dall'explorer
    (`explorer-api.cronos.org`, chiave gratuita in `CRONOS_EXPLORER_API_KEY`).
11. **Cronos POS (fatto il 2026-12-05, [ADR 0024](../adr/0024-cosmos-thorchain.md))**: gli account `cro1…` (rete Cosmos SDK, ex Crypto.org Chain) con staking e storico.
12. **Piccoli:** prezzo di `autoSUSDai` (se una fonte lo ha) e nota sui limiti di ATOM e del wallet Tron di prova.

Ogni rete nuova: ADR breve (fornitore, identificativi CAIP), adapter con contract test e fixture registrate su
indirizzi pubblici noti, prezzi del nativo, logo.

## Fuori da questa fase
- **Exchange in sola lettura** (Binance, HTX, Bybit, OKX…): fase a parte subito dopo, con un ADR sulla custodia
  delle chiavi API (cifrate, solo lettura verificata, mai mostrate).
- PancakeSwap/CAKE e altri protocolli con API proprie; punti e airdrop (studio dedicato).

## Criteri di completamento
- Ogni rete aggiunta mostra saldi, prezzi e storico come le altre; lo staking nativo compare in Earn.
- I saldi manuali entrano in totale, coin e grafico dalla data di acquisto.
- `pnpm check` verde, README e STATO aggiornati, cosa non verificato scritto.
