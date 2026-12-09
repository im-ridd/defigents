# 0030 — Cronos

- **Stato:** Accettato
- **Data:** 2026-12-05
- **Base:** [piano della Fase 1b, blocco 1b-2](../piani/fase-1b.md) · [ADR 0005](0005-fornitori-dati-v1.md) ·
  [ADR 0017](0017-storico-transazioni.md)

## Contesto
L'utente vuole Cronos (rete EVM, coin CRO). Verificato il 2026-12-03 e il 2026-12-05:
- Alchemy non copre Cronos e l'API multichain di Etherscan non accetta la rete, quindi lo storico non può venire
  da lì.
- **dRPC** (chiave già in uso) serve Cronos (`network=cronos`) con lo stato storico e Multicall3: bastano per saldi,
  attività e il controllo del saldo nativo blocco per blocco.
- **L'explorer di Cronos** (`explorer-api.cronos.org/mainnet/api/v2`, chiave gratuita) parla il formato di
  Etherscan: `txlist`, `tokentx` e `txlistinternal`. I trasferimenti interni per indirizzo sono limitati a finestre
  di 10.000 blocchi (poche ore); per hash di transazione no.

## Decisione
- Cronos entra nel catalogo EVM (`eip155:25`, CRO = `slip44:394`, WCRO come token avvolto, dRPC). Saldi e attività
  passano dagli adapter RPC che già usiamo; i token da leggere sono quelli che lo storico ha incontrato.
- **Storico da un adapter generico `ExplorerHistory`** (formato Etherscan), senza ricevute dalla chain:
  - finestre di blocchi dalla più recente all'indietro: una pagina di `txlist` e una di `tokentx`; ogni finestra è
    completa sopra il blocco più basso delle pagine piene (le righe sotto si rileggono con la finestra dopo);
  - per ogni transazione mandata dal wallet si chiedono per hash le coin mosse dai contratti (swap, unwrap,
    rimborsi);
  - movimenti: coin native e token in entrata meno in uscita; la commissione è `gasUsed × gasPrice` quando il
    wallet ha mandato la transazione; una transazione fallita paga solo quella; wrap e unwrap di WCRO (eventi
    Deposit/Withdrawal, senza Transfer) diventano movimenti del token;
  - le nuove transazioni una volta l'ora, dall'alto fino all'ultimo blocco letto.
- Chiave in `CRONOS_EXPLORER_API_KEY`, solo nel worker; senza chiave Cronos ha saldi ma niente storico.
- Prezzi da DefiLlama (`cronos`, `coingecko:crypto-com-chain`) e CoinGecko; candele da DefiLlama (CRO non ha un
  mercato su Binance); logo dal CDN di CoinGecko (migrazione 0053). CRO e WCRO sono la stessa coin nella home.

## Alternative scartate
- **Ricostruire dalle ricevute come per Alchemy:** servirebbe comunque l'elenco delle transazioni, che solo
  l'explorer dà; le ricevute costerebbero due chiamate a transazione in più.
- **Trasferimenti interni per indirizzo:** finestre da 10.000 blocchi, migliaia di chiamate per un wallet di anni.

## Conseguenze
- Coin native mandate al wallet da contratti dentro transazioni di altri (un bridge che paga in CRO) non si vedono:
  il controllo del saldo nativo le segnala e la rete risulta "approssimata".
- L'adapter vale per ogni explorer in formato Etherscan: altre reti senza Alchemy si aggiungono con l'URL e la chiave.

## Quando rivederla
Se l'explorer cambia formato o limiti, o se il controllo del saldo mostra spesso CRO non spiegati.

## Aggiornamento 2026-12-09 — chiamate interne a pagine
- **Problema visto in produzione:** un wallet risultava con circa 18.000 CRO non spiegati. Il saldo storico via RPC
  (dRPC tiene lo stato passato) li fa comparire tutti in un blocco del 23/12/2021: un `borrow` su un mercato di
  prestito, transazione mandata dal wallet. L'explorer elenca le chiamate interne di una transazione a pagine, 20
  se non se ne chiedono di più: quella ne ha 35 e i CRO pagati al wallet erano oltre la ventesima.
- **Ora:** `txlistinternal` per hash chiede pagine da 1.000 righe e passa alla successiva finché una non è piena
  (al massimo 10, il limite dell'explorer). Gli storici di Cronos si rileggono da capo (migrazione 0074).
- Confrontando il saldo RPC con lo storico ricostruito, mese per mese, quel `borrow` era l'unico buco: restano
  circa 3 CRO di commissioni delle transazioni fallite del 2021, sotto la soglia di un dollaro.
