# 0010 — Bitcoin e Tron (e perché TON aspetta)

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 1, blocco 1b](../piani/fase-1.md) · [ADR 0003](0003-identificativi-e-importi.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) · [ADR 0009](0009-solana-steem-hive.md)

## Contesto
Il piano chiedeva, "senza urgenza e in quest'ordine", Bitcoin (anche con xpub/zpub e gap limit), Tron (TRX e TRC-20 via TronGrid) e TON. Prima di scegliere gli identificativi ho controllato il repository ufficiale dei namespace CAIP (ChainAgnostic/namespaces, letto il 2026-11-30):
- `bip122` (Bitcoin) e `tron` hanno CAIP-2 e CAIP-10, ma **nessun CAIP-19** per gli asset;
- **TON non ha alcun namespace.**

## Decisione

### Bitcoin
- **Identificativi:** chain `bip122:000000000019d6689c085ae165831e93` (prefisso dell'hash del blocco genesi); BTC `slip44:0`, 8 decimali.
- **Wallet:** un indirizzo singolo (`1…`, `3…`, `bc1q…`, `bc1p…`; i bech32 si salvano in minuscolo) oppure una **chiave pubblica estesa**:
  - `xpub` → **tutti i tipi di script** (P2WPKH, P2PKH, Taproot BIP86, P2SH-P2WPKH), dal 2026-12-02: molti wallet
    (Ledger Live, Sparrow, Trezor Suite) esportano come `xpub` anche gli account SegWit e Taproot. Un wallet reale
    dell'utente era una `xpub` SegWit e risultava vuoto. Contano i tipi con transazioni; un tipo mai usato costa 20
    chiamate (solo il ramo di ricezione: il resto si guarda solo se qualcosa è arrivato);
  - `ypub` → BIP49, P2SH-P2WPKH;
  - `zpub` → BIP84, P2WPKH.
- **Derivazione locale** (`@scure/bip32`, `@noble/hashes`, `@scure/base`, le stesse versioni già usate da viem):
  - la chiave estesa **non lascia mai l'app**: ai fornitori arrivano solo i singoli indirizzi derivati;
  - la scansione segue entrambi i rami (ricezione e resto) fino a **20 indirizzi consecutivi mai usati** (gap limit BIP44), con un limite di sicurezza di 500 indirizzi per ramo;
  - i test verificano i vettori ufficiali BIP44/49/84 in due modi: le chiavi d'account ricavate dalla frase di test e i primi indirizzi.
- **Saldo:** solo confermato (`chain_stats`). Le transazioni in mempool non contano finché non entrano in un blocco.
- **Fornitori:** API Esplora pubbliche, **Blockstream prima e mempool.space di riserva**. Misura del 2026-11-30: mempool.space risponde 429 dopo circa 25 richieste ravvicinate, Blockstream ne ha retto 90 a due al secondo.
- **Una sola scansione per scoperta:** attività e saldi dello stesso operatore condividono la scansione per 60 secondi, quindi la scoperta delle chain non interroga ogni indirizzo due volte.
- **Taproot da xpub (BIP86):** supportato dal 2026-12-02 provando tutti i tipi di script (vedi sopra), con il vettore ufficiale BIP86 nei test (`@noble/curves` per la chiave ritoccata).

### Tron
- **Identificativi:** chain `tron:728126428` (ultimi 4 byte dell'hash genesi, in decimale, come da `tron/caip2.md`); TRX `slip44:195`, 6 decimali. Gli indirizzi sono base58 `T…` di 34 caratteri.
- **Token:** non esiste un CAIP-19 per Tron, quindi i TRC-20 usano il namespace `trc20:<indirizzo base58 del contratto>`, sullo stesso modello di `erc20`.
- **TRX posseduti:** liquidi + in stake (Stake 2.0 e 1.0) + in fase di sblocco. Come per lo Steem Power (ADR 0009), la suddivisione arriverà con le posizioni.
- **Decimali dei TRC-20:** TronGrid non li restituisce, quindi si leggono con `decimals()` sul contratto.
  - Restano in memoria per tutta la vita del processo; quelli di USDT, USDC e WTRX sono già noti.
  - Al massimo 50 letture nuove per giro: un wallet pieno di token spam completa la lista in più giri.
  - Finché mancano decimali, **la chain risulta fallita e non coperta**. Uno snapshot parziale mostrerebbe i token mancanti come venduti.
- **TronGrid funziona senza chiave** (`TRONGRID_API_KEY` facoltativa), ma conta i crediti spesi in ogni secondo dell'orologio: 500 con la chiave (misurato il 2026-12-24), 300 senza. Oltre, risponde 429 senza `Retry-After` e rifiuta ogni chiamata per 30 secondi (5 senza chiave).
  - Leggere un conto costa più di metà di quei crediti: quello appena letto per i saldi vale per 10 secondi anche per la posizione in staking, invece di chiederlo due volte di fila.
  - Il gate riprova una volta sola, dopo 31 secondi. Prima riprovava dopo 6 e 18 secondi, sempre dentro la sospensione, e più di metà delle letture orarie dello staking andava persa.

### Prezzi
- BTC e TRX per coin id (`bitcoin`, `tron`); i TRC-20 sulla piattaforma `tron`, sia in DefiLlama sia in CoinGecko. Gli id sono verificati con fixture registrate dal vivo.

### TON: rimandato, con una proposta
TON non ha un namespace CAIP. In più i suoi indirizzi non rientrano nei caratteri ammessi da CAIP-10 (`[-.%a-zA-Z0-9]`):
- la forma "user-friendly" in base64url contiene `_`;
- la forma grezza `0:<hex>` contiene `:`.

Proposta, da confermare prima di implementarla:
- chain `ton:-239`, l'id globale della mainnet usato anche da TON Connect;
- wallet salvato nella forma grezza con il punto come separatore, `0.<hex>`, ottenuta normalizzando qualsiasi formato incollato dall'utente;
- TON nativo come `slip44:607`, jetton come `jetton:<master in forma grezza>`.

## Alternative scartate
- **Mandare la xpub a un servizio che la scansiona** (molti indexer lo offrono): meno chiamate, ma consegna a terzi l'intera storia del wallet.
- **Solo mempool.space:** limiti troppo stretti per scansionare chiavi estese.
- **TRC-20 senza decimali, salvando solo l'importo grezzo:** l'importo resterebbe ambiguo e non convertibile in valore.

## Conseguenze
- **Costo di una chiave estesa:** almeno 40 chiamate, più una per ogni indirizzo usato. Con snapshot orari sono circa mille chiamate al giorno per chiave: sostenibile su Blockstream, ma da tenere d'occhio. Rimedio futuro: un nodo Esplora proprio, o una scansione completa solo durante la scoperta.
- Due nuovi pacchetti, `packages/bitcoin` e `packages/tron`; la migrazione 0008 aggiunge le due chain.

## Quando rivederla
- Se ChainAgnostic pubblica CAIP-19 per bip122 o Tron, o un namespace per TON.
- Quando serve Taproot da chiave estesa: supporto ai descrittori di output.
- Se il numero di chiavi estese cresce (SaaS): un nodo Esplora proprio o un indexer a pagamento.
