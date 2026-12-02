# 0016 — Nomi (ENS, SNS, TON DNS) e account Steem/Hive nell'aggiunta dei wallet

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) · [ADR 0012](0012-viste-portafoglio.md)

## Contesto
Il riconoscimento automatico della famiglia funziona sugli indirizzi, ma l'utente voleva incollare anche nomi
come `vitalik.eth`. Prima venivano solo riconosciuti e rifiutati, perché `vitalik.eth` è anche un nome valido di
account Steem/Hive. Allo stesso modo, un nome come `steemit` veniva proposto sia per Steem sia per Hive, anche
dove l'account non esiste.

Entrambe le verifiche richiedono un fornitore (RPC, TonAPI, nodi Steem/Hive), e le chiavi dei fornitori le ha solo
il worker. L'API non deve chiamare servizi esterni fuori dagli adapter (ADR 0002) né ricevere chiavi.

## Decisione
- **Due nuove capacità** in `core`: `NameResolver` (nome → indirizzo di una famiglia) e `AccountDirectory`
  (l'account esiste?). Adapter, tutti con fixture registrate su nomi pubblici:
  - **ENS** (`.eth`) in `evm`, letto on-chain: registro ENS → resolver → `addr`. Normalizzazione ENSIP-15 di viem.
    I nomi serviti fuori dalla chain (CCIP-read) non vengono seguiti e risultano non trovati.
  - **SNS** (`.sol`) in `solana`, letto on-chain: indirizzo derivato del dominio (come l'SDK di Bonfida,
    verificato su `bonfida.sol`) e proprietario dall'account. Niente sottodomini né domini incartati in NFT.
  - **TON DNS** (`.ton`, `.t.me`) in `ton`, via TonAPI.
  - **Steem/Hive** in `graphene`: l'account esiste se un nodo lo restituisce; si prova il nodo successivo se uno fallisce.
- **Domanda e risposta tramite Valkey:** una coda dedicata `lookups` (contratto in `@defigents/jobs`). L'API
  aggiunge il job e aspetta la risposta per al massimo 8 secondi. Il worker la serve con un suo `Worker` (concorrenza 4),
  così non aspetta mai dietro agli snapshot. Risposte validate con Zod da entrambe le parti.
- **"Non trovato" e "non verificabile" sono diversi:**
  - un nome non registrato → messaggio chiaro;
  - un servizio non supportato (Unstoppable Domains, SPACE ID, `.btc`, Lens) → si chiede l'indirizzo;
  - fornitore giù, worker assente o tempo scaduto → "riprova o incolla l'indirizzo";
  - per Steem/Hive, se la verifica non riesce si propongono entrambe le reti come prima.
- **Un nome può essere anche un account (2026-12-02):** `jacopo.eth` è sia un nome ENS sia un nome valido su
  Steem/Hive. Si propongono tutti: l'indirizzo risolto e gli account Steem/Hive con quel nome, solo se esistono
  davvero (verifica riuscita). L'utente sceglie; se il nome ENS non risolve ma l'account esiste, resta l'account.
- **Si salva l'indirizzo risolto**, non il nome: il nome diventa l'etichetta proposta. Se il nome cambia
  destinazione, il wallet resta quello aggiunto.

## Alternative scartate
- **Risolvere nell'API:** servirebbero le chiavi dei fornitori anche lì.
- **API proxy di terzi per SNS** (Bonfida): provata il 2026-11-30, risponde con un errore Cloudflare. La lettura
  on-chain non dipende da loro.
- **Unstoppable Domains e SPACE ID:** richiedono un'API con chiave o contratti diversi per ogni rete; si
  aggiungono se servono.

## Conseguenze
- Aggiungere un wallet da un nome richiede che il worker sia attivo. Senza, l'utente incolla l'indirizzo.
- I resolver usano gli stessi limiti di frequenza degli altri adapter dello stesso fornitore.

## Quando rivederla
- Se servono altri name service, o se un nome deve "seguire" i cambi di indirizzo nel tempo.
