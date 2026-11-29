# 0003 — Identificativi CAIP e importi

- **Stato:** Accettato
- **Data:** 2026-11-29

## Contesto
L'app copre famiglie di chain diverse (EVM, Solana, Steem/Hive, poi Cosmos, Bitcoin…) e ogni fornitore usa identificativi propri: Alchemy `matic-mainnet`, Zerion `binance-smart-chain`, DefiLlama `bsc`. Negli spike gli importi arrivavano a volte come stringhe esadecimali, a volte come numeri in virgola mobile. Un errore di precisione su un saldo o su un health factor è inaccettabile.

## Decisione
- **Chain:** CAIP-2, `namespace:reference` (reference di 1–32 caratteri). Esempi: `eip155:1`, `eip155:42161`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`. Per le famiglie senza namespace CAIP ufficiale (Steem, Hive) si usa il nome della famiglia e i primi 32 caratteri del chain id, come fa Solana con l'hash del genesis.
- **Account:** CAIP-10, `chain:indirizzo`. Gli indirizzi EVM si salvano in minuscolo (il checksum si ricalcola in uscita).
- **Asset:** CAIP-19, `chain/namespace:riferimento`. Esempi: `eip155:1/slip44:60` (ETH nativo), `eip155:42161/erc20:0xaf88…5831` (USDC).
- Ogni adapter traduce da e verso il formato del proprio fornitore: dentro l'app esistono solo identificativi CAIP.
- **Importi:** sempre `bigint` in unità base insieme ai `decimals` dell'asset (tipo `Amount`). Mai `number` per valori che finiscono in calcoli o nel database. La conversione a numero è solo per la visualizzazione.
- **Prezzi e valori in valuta:** decimali esatti (`numeric` in Postgres, stringhe decimali in TypeScript). Niente `float`.

## Alternative scartate
- Identificativi interni inventati (`"arbitrum"`): leggibili, ma da mappare comunque per ogni fornitore e non standard.
- `number` / `float`: perde precisione oltre 2^53 (tutti i token a 18 decimali).

## Conseguenze
- Le funzioni di parsing e formattazione stanno in `packages/core`, con test.
- Nell'interfaccia si mostrano nomi leggibili (es. "Arbitrum"), presi dal registro chain.

## Quando rivederla
Se compare una famiglia di chain che CAIP non copre bene: si estende il namespace, non si abbandona lo standard.
