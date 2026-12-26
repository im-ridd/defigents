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
- **Zerion:** dal 2026-12-26 il piano è il Developer, gratuito, da 2.000 chiamate al giorno (prima il demo, da 300, finito
  il 24 e il 25 dicembre); un quarto vale per posizioni DeFi, grafici e PnL. Se non basta più, oppure perde entrate reali
  in modo sistematico → un piano a pagamento o un'alternativa (DeBank Cloud).
- **Alchemy:** si supera il limite mensile o di throughput, oppure servono chain che non copre (Blast, Mantle, Sonic per il Portfolio) → piano a consumo o fornitore RPC alternativo.
- **Trasferimenti interni su Base e BNB:** nessuna fonte gratuita. Quando il ledger arriva su quelle chain serve un piano con trace (Alchemy a consumo, dRPC, QuickNode) o un nodo proprio.
- **CoinGecko Demo:** 10.000 chiamate al mese (il worker si ferma a 9.000). Se anche con i limiti sotto non basta,
  piano a pagamento o un'altra fonte di prezzo per i token che DefiLlama non conosce.
- **Qualsiasi fornitore** che chiude o cambia piano: si toglie dal registro e i contract test dicono se il sostituto è equivalente.

## Conseguenze
- Per l'uso personale i piani gratuiti bastano. Per il SaaS il costo dei piani a pagamento entra nel prezzo dell'abbonamento.
- Le chiamate vanno distribuite nel tempo: gli spike hanno ricevuto avvisi di limite da Alchemy con raffiche di richieste ravvicinate.

## Nota sul budget di CoinGecko (2026-12-06, superata da quella del 2026-12-24)
In produzione CoinGecko, chiesto a ogni giro di prezzi (15 minuti) per i token che DefiLlama non prezza, faceva
circa 950 chiamate al giorno: 5.693 delle 9.000 del mese già il 5 dicembre. Da qui:
- un token che CoinGecko ha prezzato si richiede dopo **6 ore** (nel frattempo vale l'ultimo prezzo salvato); uno
  che non conosce o non prezza dopo **7 giorni**;
- questa memoria sta su Valkey (`recall:`), così riavvii e deploy non rifanno le stesse domande;
- i wallet degli altri (Smart Money, ADR 0032) si prezzano senza CoinGecko: una balena ha centinaia di token
  sconosciuti e consumerebbe il mese in pochi giorni.
Stima: circa 130 chiamate al giorno per i ~30 token di oggi, dentro il budget.

## Nota sul budget di CoinGecko (2026-12-24)
Non è bastato: le 9.000 chiamate di dicembre sono finite il 13, a circa 440 al giorno. In produzione le facevano i token
chiesti uno per volta, quelli sconosciuti (altri 25 a ogni riavvio) e HBD, che DefiLlama non prezza più dal 7 dicembre
e che si chiedeva a ogni giro. `CoinGeckoPrices` ora chiede in un altro modo:
- una volta al giorno legge l'elenco delle coin con i loro contratti (`/coins/list?include_platform=true`): un token che
  non c'è non costa niente (dei 7.238 senza prezzo del 23 dicembre, CoinGecko ne conosceva 9);
- le coin che conosce si leggono tutte insieme (`/coins/markets`, 100 per chiamata) circa una volta l'ora; tra una
  lettura e l'altra vale l'ultima, con la sua ora;
- non dà più i decimali dei token, che vengono da chi legge i saldi;
- la memoria su Valkey (`recall:`) non c'è più: un riavvio costa tre chiamate.

Circa 25 chiamate al giorno, qualunque sia il numero dei token. I wallet degli altri restano senza CoinGecko.
CoinGecko scala solo le risposte riuscite, il nostro contatore ogni tentativo: il 24 dicembre la chiave rispondeva ancora.

## Nota sul budget di Zerion (2026-12-24)
Il 24 dicembre, dalle 13:26 UTC, Zerion rifiutava le posizioni DeFi (HTTP 429) e continuava a dare i saldi. Nella sua
[documentazione](https://developers.zerion.io/rate-limits) le letture delle posizioni (`only_complex`) hanno una quota
a parte, un quarto del piano: circa 75 al giorno sui 300 del piano demo. I dati di produzione tornano: una lettura ogni
6 ore per ognuno dei 13 wallet EVM, rifatta a ogni riavvio del worker (cinque messe online quel giorno), arriva a 75
intorno alle 13 UTC. Un wallet rifiutato riprovava poi tre volte a ogni snapshot e consumava anche il nostro tetto del
giorno: il 23 dicembre dalle 20:23 UTC mancavano per questo anche i saldi letti da Zerion. Da qui:
- la lettura di un wallet (6 ore) e l'elenco delle reti (un giorno) restano su Valkey (`readings:`): un riavvio non costa
  più niente, e 13 wallet fanno 52 letture al giorno. La chiave è un digest: lì non c'è nessun indirizzo;
- dopo un rifiuto nessun wallet chiede le posizioni per un'ora; in app restano quelle dell'ultima lettura;
- i saldi di Sonic e Blast, che Alchemy non dà, vengono sempre da Zerion: 48 letture al giorno per i due wallet di
  Agents, che cercano i fondi su tutte le reti a ogni snapshot. Sono nella quota normale, non in quella delle posizioni.

Oltre i 18 wallet EVM 75 letture non bastano più: allora serve il piano Developer.
