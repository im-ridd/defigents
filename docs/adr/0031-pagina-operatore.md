# 0031 — Pagina admin (operatore della piattaforma)

- **Stato:** Accettato
- **Data:** 2026-12-05
- **Base:** [piano](../piani/fase-admin.md) · [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0006](0006-autenticazione-passkey.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) · [ADR 0014](0014-inviti.md)

## Contesto
L'utente vuole una pagina per tenere sotto controllo l'app: lo stato delle scansioni di ogni wallet, i tempi di
aggiornamento dei dati, i lavori del worker. I dati di tutti i workspace stanno dietro la RLS, e l'utente (2026-12-05)
**non vuole un utente o un ruolo admin**: la pagina deve essere raggiungibile solo dal suo account principale. I dati
degli invitati vanno bene **senza indirizzi**.

## Decisione
- **Chi:** l'account della piattaforma, cioè quello aperto con il link di primo accesso creato dal comando sul
  server (`bootstrap_tokens.created_by IS NULL`), lo stesso che può invitare (ADR 0014). Nessun ruolo nuovo: `me`
  espone `operator`, e la voce "Admin" compare nel menu dell'account solo lì. Per chiunque altro la pagina e l'API
  non esistono (404).
- **Come si leggono i dati di tutti i workspace:** un ruolo `defigents_operator` NOLOGIN, senza bypass della RLS,
  con il `SELECT` solo delle colonne che servono (mai indirizzi, mai lo stato interno degli adapter dello storico) e
  policy di sola lettura per sé. Possiede l'unica funzione `SECURITY DEFINER` `app.operator_scans()`, che risponde
  vuoto se chi chiama non è l'account della piattaforma; l'API controlla la stessa cosa prima di chiamarla.
- **Cosa mostra (blocco A1):** per workspace e wallet: nome, famiglia, ultimo controllo delle reti, ultimo saldo
  letto; per ogni rete attiva: stato dello storico (non iniziato, in lettura, fallito, completo), ultimo errore,
  ultimo passo, fino a quando è stato letto tutto, numero di transazioni. Si aggiorna da sola ogni 30 secondi.

- **Lavori e sistema (blocchi A2 e A3):**
  - una tabella globale `job_status`, una riga per tipo di lavoro, aggiornata dal worker alla fine di ogni esecuzione
    tramite `app.record_job_run` (di `defigents_scheduler`): ultima esecuzione, durata, esito, risultato, ultimo
    successo e ultimo errore, quante esecuzioni e quanti fallimenti. Non cresce: una riga per lavoro;
  - le code (in attesa, in corso, pianificati, falliti) e i lavori ricorrenti con la prossima esecuzione, letti
    dall'API direttamente da BullMQ;
  - il worker scrive ogni minuto in Valkey un rapporto (`operator:worker-status`, scade in 5 minuti): da quando gira,
    la sua versione e, per ogni servizio esterno, chiamate, errori, ultimo errore, stato del circuito e quote usate.
    Senza rapporto la pagina dice che il worker non gira;
  - la versione è il commit da cui è costruita l'immagine (`APP_VERSION`, argomento della build); la dimensione del
    database da `pg_database_size`.

## Alternative scartate
- **Un flag `admin` sugli utenti o un ruolo di piattaforma:** l'utente non lo vuole; l'account della piattaforma
  esiste già per gli inviti.
- **Una variabile d'ambiente con l'id dell'utente:** un passo in più sul server, e un errore la darebbe a un altro.
- **Leggere con la connessione owner dall'API:** l'API non deve mai avere un accesso che salta la RLS.

## Conseguenze
- Chi usa il link di primo accesso è l'operatore: il comando che lo crea va trattato come un'azione da proprietario
  del server (lo era già per gli inviti).
- Ogni nuova vista dell'admin che legge dati dei tenant passa da una funzione definer dello stesso ruolo, registrata
  nei test guardia.

## Quando rivederla
Se la piattaforma diventa un SaaS con più persone che la gestiscono: allora servirà un ruolo di piattaforma vero,
con audit delle letture.
