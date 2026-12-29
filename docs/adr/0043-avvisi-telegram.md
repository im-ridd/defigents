# 0043 — Avvisi su Telegram

- **Stato:** Accettato (2026-12-15, con il piano [Agents 3](../piani/fase-agents-3.md), blocco 3-1); esteso il 2026-12-26
  dall'[ADR 0055](0055-avvisi-su-tutto-quello-che-succede.md) (avvisi su tutto quello che succede, categoria `paper`)
  e dall'[ADR 0056](0056-swap-con-indirizzo-di-deposito.md) (scambi con indirizzo di deposito, categoria `swap`)
- **Data:** 2026-12-15
- **Base:** [brief §7 e §8.7](../PROJECT_BRIEF.md) (Telegram solo per leggere e ridurre il rischio) ·
  [ADR 0004](0004-multi-tenancy-rls.md) (RLS) · [ADR 0006](0006-autenticazione-passkey.md) (tabelle dell'utente) ·
  [ADR 0031](0031-pagina-operatore.md) (l'operatore è l'account della piattaforma) ·
  [ADR 0041](0041-sblocco-del-signer-della-piattaforma.md) (signer bloccato dopo un riavvio) ·
  [ADR 0042](0042-esecuzione-di-agents.md) (avvisi come condizione dei bot live)

## Contesto
Gli avvisi esistono solo dentro l'app (scadenze degli airdrop, A6). Con Agents servono fuori dall'app: dopo ogni
riavvio il signer è bloccato e nessuno lo sa finché non apre la pagina admin; gli invii finiscono mentre l'utente
non guarda; con i bot (Agents 4) ordini sconosciuti, kill switch e liquidazioni vicine non possono aspettare.
Il brief sceglie Telegram, con una regola: da Telegram si legge e si riduce il rischio, mai si sblocca o si avvia.

## Decisione
- **Un bot della piattaforma.** Lo crea l'operatore con BotFather. Il token sta solo nel `.env` del VPS e lo usa
  solo il worker; l'API conosce solo il nome del bot, per costruire il link.
- **Collegamento di una chat a un utente** (non a un workspace: un utente può averne più d'uno):
  - nella pagina Telegram alerts (fino al 2026-12-23 in Security) l'utente chiede un codice monouso, valido 10 minuti;
  - l'app apre `t.me/<bot>?start=<codice>`; il bot riceve `/start <codice>` e lega la chat all'utente;
  - nel database c'è solo l'hash del codice; un codice usato o scaduto non serve più;
  - solo chat private; una chat è legata a un solo utente, un utente a una sola chat;
  - si scollega dall'app o con `/stop`.
- **Il worker riceve con il long polling** (`getUpdates`): nessun webhook pubblico da esporre e proteggere. La
  posizione nella coda di Telegram si salva in Valkey, così un riavvio non rilegge i comandi già eseguiti.
- **Coda degli avvisi nel database** (outbox):
  - chi produce l'evento chiama una funzione `SECURITY DEFINER` dentro la sua stessa transazione: l'avviso esiste
    solo se il fatto è successo davvero;
  - un avviso del workspace va ai suoi membri con una chat collegata, uno dell'operatore agli utenti della
    piattaforma (ADR 0031);
  - ogni avviso ha una chiave anti-doppione e una pausa minima: lo stesso fatto non si ripete prima della pausa;
  - il worker manda gli avvisi in attesa ogni pochi secondi, con al massimo 3 tentativi; quelli non mandati in un
    giorno si lasciano; le righe si cancellano dopo 30 giorni;
  - l'avviso porta un tipo e pochi dati (nomi, importi), mai indirizzi o chiavi; il testo in inglese lo compone il
    worker con funzioni pure di `core`.
- **Comandi del bot:** `/status` (stato di Agents nei workspace dell'utente), `/pause` ("Pause all" in ogni
  workspace dove l'utente gestisce Agents, con l'audit come dall'app), `/stop`, `/help`. Nessun comando sblocca,
  riprende o avvia (brief §7).
- **Categorie** che l'utente può spegnere: `agents` (invii finiti, pausa e ripresa di Agents o di un wallet, poi
  ordini e bot) e `operator` (solo per l'operatore:
  signer bloccato, job che falliscono di fila, fornitori con la quota finita). Altre categorie (prezzi, airdrop,
  health factor, Smart Money) si aggiungono più avanti con lo stesso meccanismo.
- **Ruolo del database** `defigents_notifier` (`NOLOGIN`): possiede le funzioni che legano le chat, creano gli
  avvisi e li consegnano. L'app non legge né scrive direttamente la coda.
- **Il signer bloccato lo vede l'API**, l'unico servizio che gli parla: ne controlla lo stato ogni minuto e avvisa
  l'operatore quando lo trova bloccato, non inizializzato o, per tre controlli di fila, senza risposta.

## Alternative scartate
- **Webhook:** risposta più rapida, ma un endpoint pubblico in più, con il suo segreto e il suo limite di traffico.
  Il long polling basta per qualche messaggio al minuto.
- **Mandare l'avviso subito, da chi produce l'evento:** più semplice, ma un errore di Telegram farebbe fallire il
  job o la richiesta, e un fatto annullato (transazione fallita) potrebbe essere già stato annunciato.
- **Chat legata al workspace:** chi è membro di più workspace dovrebbe collegarsi più volte, e i viewer
  riceverebbero avvisi che non hanno chiesto.
- **Push del browser o email:** il brief li prevede, ma Telegram è quello che l'utente usa già (anche per il canale
  degli airdrop). Si aggiungono come altri canali sulla stessa coda.
- **Comandi che sbloccano o riprendono:** un telefono rubato con Telegram aperto basterebbe a riattivare i bot.

## Conseguenze
- Tre tabelle dell'utente (`telegram_links`, `telegram_link_codes`, `alerts`) con RLS forzata, un ruolo nuovo e le
  sue funzioni (test guardia).
- I messaggi passano dai server di Telegram: nomi dei wallet e importi li vede anche Telegram. Lo si dice accanto al
  pulsante di collegamento; gli indirizzi non ci sono mai.
- Senza `TELEGRAM_BOT_TOKEN` il worker non riceve e non manda nulla, e l'app nasconde il collegamento se manca
  `TELEGRAM_BOT_USERNAME`: lo sviluppo locale funziona senza bot.

## Quando rivederla
- Se servono avvisi entro pochi secondi (bot live con molti ordini): consegna spinta da Valkey al posto del
  controllo periodico.
- Quando si aggiungono push o email.
- Se gli utenti chiedono comandi in più: solo di lettura o che riducono il rischio.
