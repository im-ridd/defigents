# Agents 2 — invii e prelievi — piano breve

- **Stato:** confermato il 2026-12-11, **fatto il 2026-12-12**. L'utente ha scelto di procedere con Agents e di rimandare avvisi
  Telegram, staging e monitoraggio dei consumi a migliorie successive; niente testnet: le prove si fanno sulla
  mainnet con piccole quantità.
- **Base:** [ADR 0039](../adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md) (policy, prelievi solo verso
  indirizzi dell'utente, rubrica con attesa di 24 ore, kill switch),
  [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (rilascio 2: rubrica, policy, scheda Log),
  [ADR 0041](../adr/0041-sblocco-del-signer-della-piattaforma.md) ("Pause all" degli utenti).
- **Obiettivo:** dalla pagina di un wallet gestito l'utente manda coin native e token (EVM e Solana) a un proprio
  indirizzo, conferma con la passkey e segue l'operazione fino alla conferma on-chain nella scheda Log.

## Scelte
- **Destinazioni ammesse,** e solo queste:
  - gli altri wallet gestiti del workspace: subito;
  - la **rubrica**: indirizzi nuovi aggiunti con la passkey, attivi dopo 24 ore. L'ora di attivazione la fissa un
    trigger del database, così nemmeno un'API compromessa può anticiparla. Toglierli è immediato.
  - i wallet in sola lettura entrano nella rubrica da soli: quelli già seguiti prima di questo passo subito, quelli
    aggiunti dopo con la stessa attesa di 24 ore (altrimenti un'API compromessa potrebbe "seguire" un indirizzo
    estraneo e prelevarci subito).
- **È il signer a controllare la destinazione:** legge da sé (permesso di sola lettura su quelle tabelle) se
  l'indirizzo è ammesso per quel workspace. Un'API compromessa può al massimo spostare fondi tra indirizzi
  dell'utente.
- **Richieste con uno scopo** (lezione di CRYPTO MANAGER): per lo scopo `transfer` il signer decodifica la
  transazione e accetta solo un trasferimento nativo o `transfer` di un token (EVM), un trasferimento di SOL o
  `transferChecked` SPL, con la creazione dell'account del token se manca (Solana). Qualunque altra chiamata viene
  rifiutata.
- **Niente tetti in dollari in questo passo:** un prelievo manuale verso i propri indirizzi, confermato con la
  passkey, non ne ha bisogno. I tetti per operazione e per giorno arrivano con le operazioni automatiche (passo 3).
- **Il signer resta senza internet:** costruisce niente, simula niente e non trasmette. L'API costruisce la
  transazione non firmata (pacchetti `evm` e `solana`), la simula via RPC, la manda al signer e trasmette i byte
  firmati. Cambia l'ADR 0039 ("simula, firma e invia" diventa "decodifica, controlla, firma"): lo aggiorno nel
  primo blocco.
- **Pausa:** "Pause all" dell'utente e pausa del singolo wallet. Le applica il signer, quindi bloccano davvero le
  firme. Fermare non chiede la passkey, riprendere sì.
- **Chiavi pronte in memoria:** allo sblocco il signer deriva e tiene le chiavi di firma (sezione "Velocità"
  dell'ADR 0039); a ogni blocco le azzera.

## Blocchi
1. **2-1 — Rubrica e pausa.** *Fatto il 2026-12-11.*
   - Database: tabella della rubrica con RLS, trigger delle 24 ore, stato di pausa.
   - API: rubrica, "Pause all" e pausa di un wallet.
   - Web: rubrica nella scheda Security, pulsanti di pausa.
   - *Fatto così:* migrazioni 0102–0103 (`withdrawal_addresses`, `paused_at` su `managed_wallets` e
     `agents_activations`); il signer ha `SELECT` solo sulle colonne che controlla (test guardia `SIGNER_READS`).
     Rotte `GET/POST/DELETE …/agents/addresses`, `POST …/agents/pause|resume` e `…/wallets/:id/pause|resume`;
     audit `withdrawal_address.added/removed`, `managed_wallet.paused/resumed`, `agents.paused/resumed`.
2. **2-2 — Firma nel signer.** *Fatto il 2026-12-11.*
   - Rotta `sign` con scopo `transfer`: decodifica EVM e Solana, controllo di destinazione, rete e pausa, firma.
   - Chiavi pronte in memoria; test con i vettori noti e con transazioni costruite dai test.
   - *Fatto così:* rotta `POST /sign/transfer`. EVM: solo EIP-1559 (RLP rigoroso), trasferimento nativo o
     `transfer` ERC-20, gas ≤ 200.000, niente access list, chainId uguale a quello chiesto. Solana: solo messaggi
     legacy con un solo firmatario (il wallet); ammessi ComputeBudget (limite ≤ 400k, priority fee ≤ 0,005 SOL),
     trasferimento System, `TransferChecked` SPL o Token-2022 verso l'account associato del destinatario, e la sua
     creazione. Il destinatario è quello che la transazione paga davvero, non quello dichiarato: deve stare nella
     rubrica usabile o essere un altro wallet gestito attivo dello stesso workspace (indirizzi ricavati dalle chiavi
     del signer). Nessuna firma prima di tutti i controlli; chiavi di firma in memoria dopo il primo uso e
     cancellate al blocco. Errori `TX_REFUSED` (422), `DESTINATION_NOT_ALLOWED` (403), `WALLET_PAUSED` (423).
     Test incrociati con viem (solo in sviluppo: l'immagine del signer resta senza).
3. **2-3 — Invio dall'API.** *Fatto il 2026-12-11.*
   - Costruzione della transazione: nonce e fee EIP-1559 su EVM, account del token su Solana; "Max" che lascia il
     gas.
   - Simulazione, passkey, firma, trasmissione.
   - Registro delle operazioni (stato, hash, tempi) e job del worker che segue la conferma e poi aggiorna i saldi.
   - *Fatto così:* costruisce, simula e trasmette il **worker** (ha le chiavi RPC, come per le ricerche dell'ADR
     0016), su una coda `agents` a domanda e risposta; l'API controlla wallet, pausa e destinazione, chiede la
     passkey, passa i byte al signer, verifica che la transazione firmata paghi chi è stato chiesto e la rimanda al
     worker. Nuova capacità `TransferProvider` (core) con contract test; adapter `EvmTransfers` (Alchemy, dRPC:
     `eth_estimateGas` come simulazione, fee EIP-1559 dall'ultimo blocco, fee L1 su OP Stack e Scroll) e
     `SolanaTransfers` (Helius, RPC pubblico: messaggio legacy, compute budget dalla simulazione, account del token
     del destinatario aperto se manca). Fixture registrate su indirizzi pubblici, nulla firmato né inviato.
     Tabella `agent_operations` (migrazioni 0104–0105): un invio alla volta per wallet, hash salvato prima della
     trasmissione, stati `preparing` → `sent` → `confirmed` / `failed` / `dropped`; il worker la segue a intervalli
     crescenti e poi aggiorna i saldi del workspace. Rotte `POST …/wallets/:id/transfers/quote` (senza passkey),
     `POST …/wallets/:id/transfers` (con passkey) e `GET …/agents/operations`; audit `agents.transfer.sent` /
     `refused`. Nel signer un tetto di fee per rete (zkSync escluso) al posto del solo tetto di gas, che su Arbitrum
     sarebbe stato troppo stretto.
4. **2-4 — Web.** *Fatto il 2026-12-11.*
   - Finestra "Send" dal wallet: rete, coin, importo, destinazione scelta tra quelle ammesse, riepilogo con la fee
     stimata.
   - Scheda **Log** con le operazioni, i loro esiti e i link all'explorer.
   - *Fatto così:* "Send" su ogni wallet attivo (spento se il wallet o tutto Agents è in pausa, o se il signer non
     è pronto). Le coin sono quelle dell'ultima scansione, token senza prezzo compresi e spam escluso; per
     convertire l'importo in unità base il portafoglio ora dà anche i `decimals` di ogni asset (null quando è
     mostrato in un'altra unità, come lo Steem Power). Destinazioni: gli altri wallet gestiti attivi e le voci
     pronte della rubrica. "Review" chiede il preventivo (importo, fee stimata e massima nella coin della rete),
     "Send with passkey" invia la stessa richiesta; ogni modifica al modulo annulla il preventivo. La scheda Log
     legge di nuovo ogni 5 secondi finché un invio è in corso e, quando uno finisce, ricarica i saldi.
   - *Rivisto il 2026-12-12, su richiesta dell'utente:*
     - nel Send solo le coin delle reti e i token con un prezzo, ciascuno con il suo contratto;
     - ogni wallet gestito ha la sua pagina (`/agents/wallet?id=…`): valore, variazione 24h, profitto, grafico del
       valore, schede Holdings / Activity (transazioni on-chain, ricezioni comprese) / Sends;
     - Send e Receive (QR e indirizzo EVM o Solana) a portata di mano; Pause, Edit, Export e Delete sotto "More";
     - nella scheda Wallets di Agents i wallet sono card cliccabili con avatar dai colori dell'indirizzo, valore,
       variazione del giorno e reti;
     - l'API accetta `managedWalletId` come ambito delle viste (portafoglio, storico, attività, Earn, analisi):
       i due wallet in lettura di un wallet gestito, EVM e Solana. Un id di un altro workspace dà una vista vuota
       (RLS), non un errore.
5. **2-5 — Documenti, deploy e prova.** *Fatto il 2026-12-12:* l'utente ha provato un invio vero con pochi
   dollari e funziona. Nello stesso giorno la pagina di Agents è stata ridisegnata: una pagina per wallet gestito,
   "Receive" con il codice QR, un selettore delle coin in "Send", schede dei wallet cliccabili.

Un commit e un push per blocco, `pnpm check` verde a ogni blocco.

## Cosa non si potrà verificare
- Senza staging, la prova on-chain vera è quella dell'utente in produzione con pochi fondi. Prima la coprono i test
  con transazioni firmate e decodificate in locale; se vuoi, provo l'invio in locale su una testnet (Sepolia, Solana
  devnet) con fondi presi da un faucet.
