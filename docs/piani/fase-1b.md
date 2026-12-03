# Fase 1b — Più reti, staking nativo e saldi manuali (proposta)

- **Stato:** confermata dall'utente il 2026-12-03 (ordine compreso), in corso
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
2. **1b-2 — Cronos.** Rete EVM: entra nel catalogo. Da verificare prima: chi dà token e storico (Alchemy non la
   copre; Cronoscan vuole una chiave; dRPC per il nativo).
3. **1b-3 — Dogecoin.** UTXO come Bitcoin: si riusa il pacchetto `bitcoin` con un fornitore per DOGE (Blockbook o
   BlockCypher, da provare), indirizzi e xpub (`dgub`).
4. **1b-4 — Cosmos Hub e THORChain.** Un pacchetto `cosmos` per le reti Cosmos SDK (API LCD pubbliche): saldi,
   deleghe ai validatori e ricompense come posizioni di staking in Earn, storico. THORChain ha anche RUNE in bond.
5. **1b-5 — Kaspa.** API pubblica `api.kaspa.org`: saldi e storico (niente staking).
6. **1b-6 — Staking nativo delle reti che leggiamo già:** TRX congelati e voti (TronGrid), stake account di Solana,
   pool di nominatori di TON (TonAPI). Diventano posizioni in Earn come lo Steem Power.
7. **1b-7 — Polkadot** (rete nuova, Substrate): saldi e staking (nomination pool). Da verificare il fornitore
   (Subscan chiede una chiave gratuita).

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
