# 0024 — Cosmos Hub e THORChain

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 1b, blocco 1b-4](../piani/fase-1b.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) ·
  [ADR 0017](0017-storico-transazioni.md) · [ADR 0018](0018-earn-e-posizioni.md) · [ADR 0023](0023-dogecoin.md)

## Contesto
L'utente (2026-12-03) vuole Cosmos Hub e THORChain, con lo staking in Earn. Entrambe sono reti Cosmos SDK con
API REST pubbliche (LCD), senza chiave. Verificato il 2026-12-03:
- **Cosmos Hub:** saldi, deleghe, ricompense, unbonding, inflazione e ricerca delle transazioni per evento. I nodi
  pubblici tengono circa cinque mesi di blocchi (dal 32.071.998). Publicnode rifiuta le ricerche per intervallo di
  altezza; Polkachu e cosmos.directory le accettano.
- **THORChain:** il nodo di Nine Realms non risponde; il gateway pubblico di Liquify sì (nodo e Midgard). Niente
  modulo di staking: il RUNE si "lega" ai nodi (bond), elencati in `/thorchain/nodes` (1,5 MB). Il nodo tiene
  circa un mese di blocchi; lo storico completo è in Midgard, con un formato tutto suo (swap fra reti, asset
  sintetici) e lento sugli indirizzi molto attivi.

## Decisione
- **Una famiglia `cosmos`** (namespace CAIP-2): reti `cosmos:cosmoshub-4` e `cosmos:thorchain-1`, coin `slip44:118`
  (ATOM, 6 decimali) e `slip44:931` (RUNE, 8 decimali). Indirizzi bech32 con checksum; il prefisso (`cosmos`,
  `thor`) dice la rete, come l'indirizzo per Bitcoin e Dogecoin (ADR 0023): il worker legge solo quella. Nuovo
  pacchetto `cosmos`.
- **Saldo = coin del wallet ovunque sia:** liberi + delegati ai validatori + in unbonding (Cosmos Hub) + legati ai
  nodi (THORChain). Le ricompense non ancora riscosse restano fuori dal saldo (sono nella posizione) finché non si
  riscuotono: così lo storico spiega ogni variazione del totale.
- **Posizioni in Earn:** "ATOM staking" (delegato con i nomi dei validatori, ricompense da riscuotere, unbonding
  con la data del primo che si libera) e "RUNE bonded to nodes". Il tasso di staking di Cosmos Hub si legge dalla
  rete (nuove coin dell'anno meno la tassa della community, divise per quelle in staking: circa 15% oggi), prima
  della commissione del validatore; entra fra i "pool" come quello di Steem/Hive Power.
- **Storico di Cosmos Hub** dalla ricerca delle transazioni (`transfer.sender` e `transfer.recipient`): pagine
  dalle più recenti all'indietro per altezza, le nuove una volta l'ora. I movimenti verso e dai pool di staking
  non contano (restano coin del wallet), le coin pagate dal modulo di distribuzione sono ricompense, la commissione
  è il trasferimento fatto prima dei messaggi. Lo storico arriva fino a dove arriva il nodo: il valore prima di
  allora è ricostruito dal saldo di quel giorno e la rete è segnata come approssimata.
- Fornitori: Polkachu e cosmos.directory per Cosmos Hub (in quest'ordine), Liquify per THORChain; una chiamata ogni
  300 ms per fornitore. Prezzi da DefiLlama e CoinGecko (`cosmos`, `thorchain`), candele da Binance (`ATOMUSDT`,
  `RUNEUSDT`), loghi dal CDN di CoinGecko (migrazione 0046).
- Solo la coin della rete: gli altri token (IBC su Cosmos Hub, asset sintetici o "trade" su THORChain) non si
  leggono ancora.

## Alternative scartate
- **Una famiglia per rete:** stessa forma di indirizzo, stesse API; il prefisso basta a distinguerle.
- **Ricompense da riscuotere nel saldo:** totale più preciso di qualche centesimo, ma crescono a ogni blocco senza
  transazioni e lo storico non le spiegherebbe.
- **Mintscan o altri indicizzatori:** storico completo, ma con chiave a pagamento.
- **Storico di THORChain da Midgard subito:** formato a parte e riconciliazione difficile (gli swap pagano RUNE
  fuori dalle transazioni del wallet); rimandato.

## Conseguenze
- THORChain non ha ancora storico: il suo valore nel tempo parte dal primo snapshot ("no history").
- Uno slashing dei validatori riduce il saldo senza transazione: la differenza appare come non spiegata.
- Gli unbonding finiti tornano liberi senza transazione: per il saldo totale non cambia nulla.

## Quando rivederla
Se l'utente usa token IBC o asset di THORChain, se serve lo storico di THORChain (Midgard) o più di cinque mesi di
Cosmos Hub (un indicizzatore), o se aggiungiamo altre reti Cosmos (Osmosis, Celestia...: basta un descrittore e i
loro LCD).

## Aggiornamento 2026-12-05 — storico di THORChain da Midgard
- **Fonte:** Midgard (`/v2/actions?address=`) dallo stesso gateway pubblico di Liquify, senza chiave: azioni
  dalla più recente, 50 per pagina, poi le più vecchie con il token della pagina; le nuove una volta l'ora da
  `fromHeight`.
- **Movimenti:** RUNE ricevuti meno RUNE inviati dall'indirizzo in ogni azione. Bond e unbond non spostano nulla (il
  bond è già nel saldo) e sono `stake`; uno swap fra RUNE e una coin di un'altra rete è uno `swap` con la sola gamba
  in RUNE (l'altra, se è un wallet del workspace, la legge la sua rete); depositi e ritiri dai pool sono `contract`;
  le azioni fallite pagano solo la commissione. Più azioni con la stessa transazione (uno swap e il suo rimborso)
  diventano un movimento solo.
- **Commissioni:** un invio la riporta (`networkFees`). Per le altre azioni mandate dal wallet (depositi) si legge
  la transazione dal nodo, che però tiene circa un mese: per le più vecchie la commissione non si conosce e la
  transazione è segnata incompleta, quindi la rete può risultare "approssimata" per qualche frazione di RUNE.
- **Limiti:** le ricompense dei nodi crescono dentro il bond senza azioni, quindi un operatore o un bond provider
  vede la differenza come non spiegata. Asset sintetici, "trade" e "secured" restano fuori come prima.


## Aggiornamento 2026-12-05 — Cronos POS
- L'utente ha provato a inserire un wallet CRO `cro1…`: è un account di **Cronos POS Chain** (prima Crypto.org
  Chain), una rete Cosmos SDK distinta dalla rete EVM Cronos ([ADR 0030](0030-cronos.md)). Entra come terza rete
  della famiglia: `cosmos:crypto-org-chain-mainnet-1`, coin `slip44:394` (CRO, 8 decimali, denominazione
  `basecro`), prefisso `cro`.
- Stessi adapter di Cosmos Hub: saldi con delegati e unbonding, staking in Earn (`cro-staking`, tasso letto dalla
  rete, circa 3,7% il 2026-12-05), storico dalla ricerca delle transazioni. LCD pubblici di Polkachu e
  cosmos.directory, che tengono circa un anno di blocchi (dal 28.000.999).
- Il CRO di Cronos POS e quello di Cronos EVM sono la stessa coin nella home.
- Se una rete di staking non risponde, i tassi delle altre restano (prima un errore li nascondeva tutti).

## Aggiornamento 2026-12-09 — storico completo di Cronos POS e grafico senza movimenti
- **Problema visto in produzione:** due wallet (Cosmos Hub e Cronos POS) avevano lo storico "completo" ma nessuna
  transazione, pur avendone fatte molte. I nodi pubblici tengono solo gli ultimi mesi: Cosmos Hub dal blocco
  32.071.998 (circa luglio 2026), Cronos POS su Polkachu ormai solo dal 31.913.000 (circa fine settembre 2026;
  cosmos.directory circa un anno). Senza movimenti, anche i prezzi storici di ATOM e CRO non venivano scaricati e il
  grafico partiva dal giorno in cui il wallet era stato aggiunto.
- **Cronos POS dall'explorer di crypto.org** (`crypto.org/explorer/api/v1/accounts/{indirizzo}/transactions`,
  pubblico e senza chiave, indicizzato dalla genesi): finita la parte che il nodo tiene, lo storico prosegue con le
  pagine dell'explorer dalla più vecchia, tre per passo, saltando le transazioni già lette dal nodo. I wallet già
  "completi" riprendono da soli al passo successivo.
- **Movimenti dai messaggi:** l'explorer non riporta gli eventi, quindi ogni messaggio si legge per tipo: invii e
  multi-invii, ricompense e commissioni riscosse (anche quelle riscosse da una delega, `autoClaimedRewards`),
  trasferimenti IBC in uscita e CRO che rientra via IBC. La commissione è del wallet se l'ha firmata (cioè non ha solo
  ricevuto) o se è il `feePayer` indicato.
- **Limiti:** i messaggi eseguiti da altri per conto del wallet (authz `MsgExec`, es. il restake automatico) l'explorer
  non li decodifica e non li elenca fra quelli del wallet: le ricompense riscosse così restano fuori e la rete può
  risultare "approssimata".
- **Cosmos Hub:** nessun archivio gratuito trovato (publicnode tiene pochi giorni, Mintscan vuole una chiave a
  pagamento): resta il limite dei circa cinque mesi.
- **Prezzi per il grafico:** un asset che un wallet detiene oltre quanto il suo storico spiega (più vecchio di dove
  arriva il fornitore, o mai mosso) ha ora i prezzi storici dalla prima transazione di quel wallet sulla sua rete, non
  dal suo primo movimento. Il grafico mostra il saldo da lì (rete "approssimata") e mai prima: vedi l'aggiornamento
  dello stesso giorno nell'ADR 0017.
