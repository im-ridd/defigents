# 0029 — Litecoin

- **Stato:** Accettato
- **Data:** 2026-12-05
- **Base:** [piano della Fase 1b, blocco 1b-9](../piani/fase-1b.md) · [ADR 0010](0010-bitcoin-tron.md) ·
  [ADR 0017](0017-storico-transazioni.md) · [ADR 0023](0023-dogecoin.md)

## Contesto
L'utente (2026-12-05) vuole leggere Litecoin, sia da indirizzi singoli sia da chiavi estese. È una rete UTXO come
Bitcoin, con indirizzi propri: `L…` (P2PKH, versione 0x30), `M…` (P2SH, 0x32; i vecchi P2SH con il `3…` di
Bitcoin esistono ancora), `ltc1…` (SegWit). Le chiavi estese si presentano come `Ltub` (Ledger Live e altri, per
ogni tipo di account), `Mtub` (SegWit annidato) o con i prefissi di Bitcoin (`xpub`, `zpub`) in altri wallet.
Verificato il 2026-12-05: **litecoinspace.org** è un'istanza di mempool.space per Litecoin, con la stessa API
Esplora che usiamo per Bitcoin, senza chiave.

## Decisione
- **Stessa famiglia `bip122`** come Dogecoin: rete `bip122:12a765e31ffd4059bada1e25190f6e98` (prime 32 cifre del
  blocco genesi), coin `slip44:2` (LTC, 8 decimali). L'indirizzo dice la rete (`bip122ChainsOf`): `L`, `M`, `ltc1`,
  `Ltub` e `Mtub` sono Litecoin; un `3…` resta Bitcoin.
- **Una chiave con un prefisso di Bitcoin** (`xpub`, `ypub`, `zpub`) può essere un account Litecoin: si cerca su
  entrambe le reti e contano quelle con transazioni, come per le reti EVM. Costa una scansione in più (una ventina di
  chiamate) per chi incolla una chiave Bitcoin.
- **Gli adapter Esplora diventano per rete** (`UtxoNetwork`: rete, coin, versioni degli indirizzi, prefisso bech32,
  prefissi delle chiavi). Bitcoin resta il default; Litecoin usa litecoinspace.org per saldi, attività e storico,
  con una chiamata al secondo (come mempool.space). Taproot non si scandisce su Litecoin (quasi inutilizzato, venti
  chiamate in più per chiave).
- Prezzi da DefiLlama e CoinGecko (`litecoin`), candele da Binance (`LTCUSDT`), logo dal CDN di CoinGecko
  (migrazione 0052). Litecoin entra fra le coin principali: il "Binance-Peg Litecoin" su BNB Chain (simbolo LTC, stesso
  prezzo) si somma alla stessa riga, come BTCB con Bitcoin.

## Alternative scartate
- **BlockCypher** (come per Dogecoin): 100 chiamate l'ora, troppo poche per scandire una chiave estesa.
- **Una famiglia `ltc` a parte:** il namespace CAIP-2 è comunque `bip122` (stessa ragione di ADR 0023).
- **Chiedere all'utente la rete di una `zpub`:** un passo in più nel form, quando la scansione lo scopre da sola.

## Conseguenze
- Un solo fornitore: se litecoinspace.org non risponde, Litecoin resta all'ultimo saldo letto.
- Gli indirizzi MWEB (`ltcmweb1…`) non si leggono: le loro somme sono private per costruzione.

## Quando rivederla
Se litecoinspace.org diventa lento o limita le chiamate (riserva: BlockCypher per gli indirizzi singoli), o se
servono le coin MWEB.
