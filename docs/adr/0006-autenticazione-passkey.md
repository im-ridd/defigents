# 0006 — Autenticazione con passkey e sessioni server-side

- **Stato:** Accettato (implementato e verificato nella Fase 0c, 2026-11-29)
- **Data:** 2026-11-29

## Contesto
Il brief (§7) chiede: login con passkey, 2FA TOTP come riserva, sessioni brevi con cookie `httpOnly`/`secure`/`sameSite=strict`, protezione CSRF e ri-autenticazione per le azioni sensibili. L'app nasce per un solo utente ma deve poter diventare un SaaS. La protezione dell'account è critica: più avanti da qui si sbloccherà il signer.

## Decisione

### Credenziali
- **Solo passkey (WebAuthn), niente password.** Credenziali *discoverable* e verifica dell'utente (impronta, volto, PIN) obbligatorie. Il login non chiede un nome utente: il browser propone le passkey del sito, anche dal telefono via QR code.
- **SimpleWebAuthn** è usata in un solo modulo adapter (`apps/api/src/auth/webauthn.ts`). Gli algoritmi accettati sono espliciti (EdDSA, ES256, RS256), così non cambiano da soli quando la libreria si aggiorna.
- **Primo accesso con un link monouso.** `pnpm setup-link` lo genera dalla riga di comando con la connessione *owner*: l'app non può creare link.
  - Il token viaggia nel frammento dell'URL (`#token=`), quindi non finisce mai nei log del server né negli header Referer. Vale 30 minuti.
  - Il link si consuma atomicamente nella stessa transazione che crea utente, workspace, passkey, codici di recupero e sessione.
- **Codici di recupero:** 10 codici da 80 bit, monouso, salvati solo come SHA-256.
  - Si mostrano una sola volta e si possono rigenerare.
  - Chi accede con un codice ottiene subito la ri-autenticazione, così può registrare una nuova passkey.
- **TOTP non implementato (scostamento dal brief).** Senza password, un codice TOTP diventerebbe da solo una credenziale di accesso: più debole della passkey e soggetta a phishing.
  - Il caso "sono su un altro dispositivo" è coperto dalle passkey sincronizzate e dal login col telefono via QR.
  - Il caso "ho perso tutto" è coperto dai codici di recupero.

### Sessioni
- **Sessioni server-side in Postgres**, non JWT: una sessione si può revocare all'istante.
- **Il cookie contiene un token casuale da 256 bit; nel database c'è solo il suo SHA-256.**
- **Cookie `__Host-dg_session`:** `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, senza `Domain`. I browser considerano sicuro `http://localhost`, quindi funziona anche in sviluppo.
- **Durata (configurabile da `.env`):**
  - la sessione scade dopo **30 minuti di inattività** e comunque **dopo 12 ore**;
  - una ri-autenticazione sblocca le azioni sensibili per **5 minuti**.
- **Azioni sensibili:** oggi aggiungere o rimuovere passkey e rigenerare i codici. Le azioni che *riducono* il rischio, come terminare una sessione o uscire, non chiedono mai la ri-autenticazione.
- **Ogni utente vede le proprie sessioni attive** e può terminarle. Gli eventi di sicurezza (accessi, passkey, codici) finiscono in `auth_events`, tabella in sola aggiunta per l'app e separata dal registro del workspace.

### Isolamento nel database (estende ADR 0004)
- **Le tabelle di autenticazione appartengono a un utente, non a un tenant.** La RLS le filtra su `app.current_user_id()` (`withUser`).
- **Le ricerche fatte prima di sapere chi è l'utente passano da 4 funzioni `SECURITY DEFINER`:** cookie di sessione, codice di recupero, verifica e consumo del link.
  - Le funzioni appartengono al ruolo `defigents_auth`: niente login, niente bypass della RLS, permessi solo sulle colonne che servono.
  - Ricevono solo l'hash di un segreto che il chiamante possiede già, quindi non permettono di enumerare nulla.
  - `search_path` è fissato ed `EXECUTE` è tolto a `PUBLIC`.
- **Login con passkey:** l'utente si ricava dallo *user handle* firmato dall'autenticatore. La ricerca della passkey avviene già sotto RLS per quell'utente.
- **I test di guardia sono più severi.** Ogni tabella deve essere in uno di questi tre casi:
  - globale e non scrivibile dall'app;
  - hypertable con vista protetta;
  - con RLS forzata.

  Inoltre ogni funzione `SECURITY DEFINER` deve appartenere a `defigents_auth`.

### Protezioni HTTP
- **CSRF**, tre difese che si sommano: `SameSite=Strict`, controllo esatto dell'header `Origin` su ogni richiesta che modifica dati, e corpo solo JSON (`text/plain` è disattivato).
- **Rate limit:** 10 tentativi al minuto per IP su ogni endpoint di accesso e 300 al minuto sul resto. I contatori stanno su Valkey se configurato.
- **Cerimonie WebAuthn (challenge):** salvate su Valkey per 5 minuti e consumate una sola volta (`GETDEL`). Quelle di ri-autenticazione e di aggiunta passkey sono legate alla sessione che le ha avviate.
- **Stessa origine:** il browser parla solo con l'app web. `/api/*` passa all'API dal proxy di Next.js in sviluppo e da Caddy in produzione.
- **Header di sicurezza:**
  - **API:** Helmet;
  - **web:** `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`.

## Alternative scartate
- **Better Auth / Auth.js:** schema e flussi propri, difficili da far convivere con RLS e ruoli separati. Il controllo sui dettagli di sicurezza sarebbe stato minore.
- **Password + TOTP:** doppio segreto da proteggere, phishing possibile.
- **JWT senza stato:** non si possono revocare prima della scadenza.
- **Sessioni solo in Valkey:** più veloci, ma perdere Valkey vorrebbe dire perdere tutte le sessioni, e l'elenco o la revoca per utente sarebbero più complicati. Valkey resta per i dati brevi: challenge e rate limit.

## Conseguenze
- Chi perde tutte le passkey *e* tutti i codici di recupero si fa generare dall'amministratore un nuovo link di primo accesso. Il recupero di un account esistente da riga di comando arriverà con il SaaS.
- La verifica della catena di audit ricalcola l'intera catena a ogni pagina del registro. Va bene per volumi personali; con molti eventi servirà un punto di controllo (checkpoint).
- **Safari** non accetta cookie `Secure` su `http://localhost`: in sviluppo usare Chrome, Edge o Firefox. In produzione, con HTTPS, il problema non esiste.

## Quando rivederla
- **SaaS:** registrazione pubblica o su invito, recupero dell'account da riga di comando, Sign-In With Ethereum opzionale.
- **TOTP:** se si vuole davvero, come *secondo* fattore sopra i codici di recupero, non come credenziale di accesso da sola.
- **Più istanze dell'API:** Valkey diventa obbligatorio, oggi senza `VALKEY_URL` si usa la memoria.
