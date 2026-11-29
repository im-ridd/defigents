# 0002 — Capacità e registro dei fornitori

- **Stato:** Accettato
- **Data:** 2026-11-29

## Contesto
Nel 2026 hanno chiuso Dune Sim (agosto) e Zapper (agosto); Etherscan ha reso a pagamento Base, BNB, Optimism e Avalanche. Gli spike ([ricerca](../research/01-provider-dati-ed-esecuzione.md)) hanno mostrato che **nessun fornitore è completo**: ognuno copre chain diverse, ha limiti diversi e sbaglia in modi diversi. Requisito esplicito: un servizio più completo trovato in futuro deve potersi integrare facilmente, senza rifare l'app.

## Decisione
1. **Porte per capacità.** Il core definisce interfacce per *cosa* serve, non per *chi* lo fornisce: `RpcTransport`, `BalanceProvider`, `HistoryProvider`, `TxDataSource`, `InternalTransferSource`, `PositionProvider`, `PriceProvider`, `MarketDataProvider`, `RewardsProvider`, `SecurityProvider`, `SimulationProvider`, `RouteProvider`, `VenueAdapter`, `ExecutionProvider`, `ProtocolDecoder`.
2. **Un registro unico** decide, da configurazione, quali adapter usare per ogni capacità e chain e in che ordine. Chiede al primo; se fallisce o non supporta la chain passa al successivo e **registra chi ha risposto**.
3. **Il router gestisce** rate limit, quote (giornaliere e mensili), cache, salute dei fornitori (circuit breaker) e ritentativi sui guasti temporanei: gli spike hanno incontrato DNS instabile, HTTP 429 ed errori "rate limit" restituiti con HTTP 200.
4. **Contract test per capacità**: una suite unica che ogni adapter deve passare, con fixture registrate (mai chiamate live in CI).
5. **Dati grezzi conservati** con fornitore e versione, per rielaborare senza riscaricare.
6. **Provenienza** su ogni dato (`source`, `fetchedAt`).

Validato nello spike: aggiungere Blockscout come fonte dei trasferimenti interni ha richiesto un file e una riga nel registro ([registry.ts](../../spikes/providers/src/receipts/registry.ts)).

## Alternative scartate
- **Un solo aggregatore** (es. Zerion): copertura buona ma incompleta (perde Berachain e alcune entrate reali), quota gratuita di circa 300 chiamate al giorno, rischio di chiusura.
- **Indexer proprio completo**: massima indipendenza, costo enorme per una persona; resta un'opzione per singole capacità più avanti.

## Conseguenze
- Più codice iniziale (interfacce, registro, contract test) in cambio di sostituzioni a costo basso.
- Le scelte concrete dei fornitori stanno in un ADR separato ([0005](0005-fornitori-dati-v1.md)), che si può sostituire senza toccare questo.

## Quando rivederla
Solo se il modello a capacità si rivela troppo rigido (es. un fornitore che conviene usare "in blocco" per più capacità insieme): in quel caso si aggiunge un adapter composito, non si rompe lo schema.
