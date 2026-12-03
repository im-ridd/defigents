# 0023 — Dogecoin

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 1b, blocco 1b-3](../piani/fase-1b.md) · [ADR 0010](0010-bitcoin-tron.md) ·
  [ADR 0017](0017-storico-transazioni.md) · [ADR 0009](0009-solana-steem-hive.md)

## Contesto
L'utente (2026-12-03) vuole leggere anche Dogecoin. È una rete UTXO come Bitcoin, con indirizzi base58 propri
(`D…` P2PKH, `A…`/`9…` P2SH) e niente SegWit in pratica. Fornitori senza chiave provati il 2026-12-03:
- **Blockbook di Trezor** (`doge1.trezor.io`): dietro una verifica Cloudflare, non risponde a un server.
- **Blockchair:** un indirizzo alla volta senza chiave, ma dopo tre chiamate ha messo l'IP in lista nera
  temporanea; le richieste per più indirizzi o per xpub vogliono la chiave.
- **NOWNodes:** solo con chiave.
- **BlockCypher** (`api.blockcypher.com/v1/doge/main`): risponde senza chiave, 3 chiamate al secondo e 100 l'ora
  (anche con il token gratuito). Saldo confermato, numero di transazioni e riferimenti alle transazioni
  dell'indirizzo (entrate e uscite con importo), a pagine per altezza di blocco.

## Decisione
- **Stessa famiglia di Bitcoin (`bip122`)**: rete `bip122:1a91e3dace36e2be3bf030a65679fe82` (prime 32 cifre
  dell'hash del blocco genesi), coin `slip44:3`, 8 decimali. Un wallet Dogecoin è un wallet `bip122` il cui
  indirizzo dice la rete (`bip122ChainOf`): il worker cerca solo su quella, così un indirizzo Bitcoin non viene
  mai chiesto a BlockCypher né uno Dogecoin a Blockstream. Controllo del checksum nel pacchetto `bitcoin`.
- **BlockCypher** per saldo, attività e storico (adapter `BlockCypherBalances`, `BlockCypherActivity`,
  `BlockCypherHistory`), con `preciseIntegers` perché totali e grandi uscite superano 2^53 koinu. Gate: una
  chiamata ogni 400 ms e 2000 al giorno.
- **Storico:** la pagina più recente, poi pagine più vecchie qualche passo alla volta; le nuove una volta l'ora
  rileggendo gli ultimi dieci blocchi (un blocco sostituito si rilegge). Ogni transazione è entrate meno uscite
  dell'indirizzo; la commissione non è nei riferimenti, quindi in un invio è compresa nel movimento (il saldo resta
  esatto).
- Prezzi da DefiLlama e CoinGecko (`dogecoin`), candele da Binance (`DOGEUSDT`), logo dal CDN di CoinGecko
  (migrazione 0045). Nell'interfaccia un wallet `bip122` con indirizzo Dogecoin si chiama "Dogecoin".

## Alternative scartate
- **Una famiglia `doge` a parte:** il namespace CAIP-2 è comunque `bip122`; avrebbe rotto la regola "famiglia =
  namespace" (ADR 0008) per una sola differenza, il formato dell'indirizzo.
- **Blockchair o un Blockbook a pagamento:** più comodi (xpub in una chiamata), ma con chiave o limiti che non
  reggono senza; da rivedere se l'uso cresce.

## Conseguenze
- Le chiavi estese di Dogecoin (`dgub`) non si leggono ancora: scandirle costa decine di chiamate e il limite è
  100 l'ora. Si incollano gli indirizzi.
- Un solo fornitore: se BlockCypher non risponde, Dogecoin resta all'ultimo saldo letto.
- La commissione di un invio non si vede a parte.

## Quando rivederla
Se servono le `dgub`, se i wallet Dogecoin diventano molti (100 chiamate l'ora non bastano) o se un Blockbook
pubblico torna raggiungibile da server.
