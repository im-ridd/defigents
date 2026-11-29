# 0005 — Fornitori di dati, prima scelta

- **Stato:** Accettato
- **Data:** 2026-11-29
- **Base:** spike su wallet reali, [ricerca sezioni 6–8](../research/01-provider-dati-ed-esecuzione.md)

## Decisione
Ordine nel registro ([ADR 0002](0002-capacita-e-registro-fornitori.md)) per capacità. "Verità" = lettura diretta via RPC.

| Capacità | 1° | 2° / riserva | Verità o controllo |
|---|---|---|---|
| RPC EVM | Alchemy | dRPC, poi RPC pubbliche | — |
| Saldi EVM | Alchemy Portfolio | Zerion | multicall `balanceOf` per i wallet operativi |
| Saldi Solana | Helius DAS | Zerion | RPC (`getTokenAccountsByOwner`) |
| Steem / Hive | nodi pubblici | il nodo dell'utente | concordanza tra nodi |
| Prezzi | DefiLlama Coins | CoinGecko Demo (metadati) | oracoli on-chain per i calcoli critici |
| Posizioni DeFi (scoperta) | Zerion | — | adapter on-chain per protocollo |
| Posizioni Aave v3 | adapter on-chain (per riserva) | Zerion | — |
| Perp DEX | `VenueAdapter` per venue (primo: Hyperliquid) | — | — |
| Storico (scoperta hash) | Zerion + Alchemy Transfers | Etherscan / Blockscout dove gratis | `eth_getTransactionByHash` |
| Importi del ledger | ricostruzione da receipt (RPC) | — | — |
| Trasferimenti interni | Etherscan (per hash) | Blockscout | trace RPC (a pagamento) |
| Claim | Merkl API | schede manuali | — |
| Sicurezza / spam | GoPlus + flag spam di Zerion | euristiche proprie | — |

## Criteri di uscita (quando cambiare)
- **Zerion:** la quota gratuita (~300 chiamate al giorno) non basta più, oppure perde entrate reali in modo sistematico → piano a pagamento o alternativa (DeBank Cloud).
- **Alchemy:** si supera il limite mensile o di throughput, oppure servono chain che non copre (Blast, Mantle, Sonic per il Portfolio) → piano a consumo o fornitore RPC alternativo.
- **Trasferimenti interni su Base e BNB:** nessuna fonte gratuita. Quando il ledger arriva su quelle chain serve un piano con trace (Alchemy a consumo, dRPC, QuickNode) o un nodo proprio.
- **Qualsiasi fornitore** che chiude o cambia piano: si toglie dal registro e i contract test dicono se il sostituto è equivalente.

## Conseguenze
- Per l'uso personale i piani gratuiti bastano. Per il SaaS il costo dei piani a pagamento entra nel prezzo dell'abbonamento.
- Le chiamate vanno distribuite nel tempo: gli spike hanno ricevuto avvisi di limite da Alchemy con raffiche di richieste ravvicinate.
