# 0017 — Storico delle transazioni (EVM)

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 4](../piani/fase-4.md) · [ricerca §7–8](../research/01-provider-dati-ed-esecuzione.md) · [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0003](0003-identificativi-e-importi.md) · [ADR 0004](0004-multi-tenancy-rls.md)

## Contesto
L'utente vuole lo storico delle transazioni prima degli airdrop, completo, riempito pian piano. Lo spike del
2026-11-29 ha mostrato che nessun fornitore elenca tutte le transazioni da solo e che gli importi esatti si
ottengono solo dalla chain.

## Decisione
- **Modello in `core`:** `LedgerTransaction` con i movimenti netti del wallet per asset, in unità base con segno,
  la fee a parte nell'asset nativo, un tipo (`send`, `receive`, `swap`, `contract`, `failed`) e il flag `complete`.
- **Capacità `HistoryProvider` a passi limitati:** ogni passo prima recupera i blocchi nuovi, poi legge una pagina
  più indietro. Il progresso è uno stato opaco dell'adapter salvato in `history_sync`. Se cambia l'adapter, si riparte.
- **Adapter EVM `AlchemyHistory`:**
  - **scoperta** con la Transfers API di Alchemy, in entrata e in uscita (con la categoria `internal` dove esiste);
  - **ricostruzione dalla receipt** via RPC: eventi `Transfer` ERC-20, wrap/unwrap del nativo, valore, fee
    (con la fee L1 dei rollup); su zkSync il nativo passa dai log e la fee è ciò che va al bootloader meno il rimborso;
  - **nativo mosso dai contratti** (rimborsi, unwrap): variazione del saldo del wallet tra il blocco e quello prima,
    se in quel blocco c'è una sola transazione del wallet. Altrimenti si usa il solo valore e `complete` è falso;
  - le transazioni già salvate non si ricostruiscono di nuovo;
  - **transazioni inviate senza trasferimenti** (approvazioni, chiamate fallite): finita la lettura dei
    trasferimenti, il nonce del wallet dice quante ne ha inviate. Per ogni nonce non ancora visto, una ricerca
    binaria con `eth_getTransactionCount` trova il blocco (circa 25 chiamate) e il blocco dà la transazione.
    Cinque per passo; lo storico è completo quando ogni nonce è stato trovato.
- **Database:** `wallet_transactions`, `wallet_movements` e `history_sync` sono tabelle del tenant con RLS forzata.
  Importi in `numeric(78,0)`.
- **Worker:** coda propria `history`, un passo alla volta, pianificato ogni 15 minuti per ogni wallet e chain attiva.
  Finché lo storico non è completo, il passo successivo parte dopo 15 secondi.
- **Spam:**
  - nascoste le transazioni inviate da altri che non muovono niente di utile al wallet: solo token spam, oppure
    nessun asset fungibile (NFT, falsi "trasferimenti" dell'address poisoning);
  - l'euristica riconosce ora i ticker sosia (lettere Lisu, Cirillico o Greco mischiate al latino, accenti,
    caratteri invisibili);
  - ogni 15 minuti l'euristica viene riapplicata agli asset mai giudicati.

## Verifica sui dati reali (sviluppo, 2026-11-30)
Ricostruite 1.100 transazioni su 10 reti EVM. Per le reti con storico completo, la somma dei movimenti è stata
confrontata con lo snapshot dei saldi:
- **token:** coincidono, salvo quelli che crescono senza trasferimenti (aToken di Aave con gli interessi, token "reflection");
- **nativo:** differenze, per due motivi noti:
  - le transazioni inviate dal wallet che non muovono token (approvazioni, chiamate fallite, attivazioni) non
    compaiono nella Transfers API, quindi le loro fee mancano;
  - i depositi dei bridge verso le L2 sono transazioni di tipo speciale che non sempre compaiono.

## Solana (aggiunto il 2026-12-01)
- **`SolanaHistory`:** firme del wallet con `getSignaturesForAddress`, poi ogni transazione con `getTransaction`.
- **Movimenti esatti per costruzione:** il runtime registra i saldi di ogni account prima e dopo (SOL e token).
  - Il movimento è la differenza, per gli account del wallet.
  - La fee è del primo firmatario e si tiene a parte.
  - L'affitto (rent) dei nuovi account token risulta come uscita di SOL.
- **Fornitore:** Helius se configurato, altrimenti l'RPC pubblica (con il suo limite di frequenza).

## Steem e Hive (aggiunto il 2026-12-01)
- **`GrapheneHistory`:** `condenser_api.get_account_history` dai nodi, 1.000 operazioni per chiamata, con il nodo
  successivo se uno non risponde. Importi esatti, nessuna fee: le azioni del wallet hanno fee 0, quelle di altri `null`.
- **Cosa conta:**
  - trasferimenti, risparmi e power up/down verso altri;
  - ricompense quando vengono riscosse (`claim_reward_balance`); prima non fanno parte del saldo;
  - ricompense da witness (`producer_reward`);
  - interessi, conversioni, mercato interno, quote di creazione account, pagamenti delle proposte (Hive).
  - Power up/down, risparmi e voti verso se stessi non cambiano il totale e non compaiono.
- **Steem/Hive Power in VESTS esatti**, come asset proprio (NAI @@000000037). Il cambio con STEEM/HIVE cambia nel
  tempo e i nodi danno solo quello di oggi, quindi lo storico non converte: la conversione al cambio del periodo
  arriva con il valore nel passato (4d), stimata dalle operazioni che contengono entrambi.
- **Ricompense da witness sommate per giorno:** arrivano ogni pochi minuti e riempivano l'elenco. Ogni giorno è
  un totale progressivo (`accumulate`): ogni passo aggiunge i nuovi VESTS a quelli già salvati, senza doppi conteggi,
  perché le operazioni lette da passi diversi non si sovrappongono. Lo storico Steem/Hive già salvato è stato
  ricostruito (migrazione 0017).
- **Collegamenti:** SteemWorld per Steem (pagina del blocco), hiveblocks per Hive.

## Alternative scartate
- **Solo i dati della Transfers API, senza receipt:** gli importi del nativo mosso dai contratti e le fee mancherebbero.
- **Zerion come scoperta principale:** circa 300 chiamate al giorno, troppo poche per riempire tutto lo storico.
- **`debug_trace` per il nativo interno:** non c'è nel piano gratuito di Alchemy.

## Conseguenze e passi successivi
- La ricerca per nonce chiude il buco delle fee; resta quello dei depositi dei bridge verso le L2, da verificare
  con il confronto tra storico e snapshot (blocco 4d).
- Classificazione per protocollo (borrow Aave, depositi su Hyperliquid…) più avanti.

## Quando rivederla
- Se Alchemy cambia la Transfers API o i limiti gratuiti; per Solana, Steem/Hive e le altre reti (blocchi 4b e 4c).
