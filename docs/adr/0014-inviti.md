# 0014 — Inviti dal sito

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0006](0006-autenticazione-passkey.md) · [ADR 0013](0013-deploy-vps-e-backup.md)

## Contesto
Dopo il primo deploy l'utente pensava che chiunque potesse registrarsi. Oggi un account nasce solo da un link
di primo accesso generato sul server (`setup-link.sh`). L'utente vuole poter far usare l'app a qualche persona
senza aprire la registrazione a tutti. La registrazione pubblica resta un tema della fase SaaS: limiti dei
fornitori condivisi da tutti, carico sul VPS condiviso, abusi, privacy, recupero degli account.

## Decisione
- **Un invito è un link di primo accesso creato dal sito**, nella pagina "Invite people" del menu dell'account.
  - Il flusso di chi lo riceve è lo stesso del link da riga di comando (`/setup#token=…`): crea un utente e un
    **workspace suo**, separato da quello di chi invita. Nessuno vede i wallet dell'altro.
  - Gli inviti sono righe di `bootstrap_tokens` con `created_by`, `note` e `revoked_at`, salvate solo come hash.
    Il link si mostra una volta sola.
- **Chi può invitare:** solo gli account nati da un link generato sul server. Gli account invitati non possono
  invitare a loro volta, così gli inviti non si propagano a catena.
- **Limiti:** al massimo 5 inviti in attesa per account, ognuno valido 7 giorni, revocabile finché non è usato.
- **Sicurezza:**
  - creare un invito richiede la ri-autenticazione recente (fa entrare qualcuno); revocarlo no (riduce il rischio);
  - regole e limiti stanno nel database, in funzioni `SECURITY DEFINER` di `defigents_auth` come le altre
    ricerche prima del login (migrazione 0012). Il ruolo applicativo non legge né scrive la tabella;
  - creazione e revoca finiscono negli eventi di sicurezza dell'utente.

## Alternative scartate
- **Registrazione aperta:** rimandata alla fase SaaS (vedi contesto).
- **Inviti nel proprio workspace** (stesso portafoglio, ruoli owner/admin/viewer): utile per condividere un
  portafoglio, ma è un'altra funzione. I ruoli nel database ci sono già, la si aggiunge quando serve.
- **Inviti a catena senza limiti:** in pratica una registrazione aperta, con gli stessi problemi.

## Conseguenze
- Più utenti condividono le quote gratuite dei fornitori: con pochi invitati regge, con molti no. Il limite di
  5 inviti in attesa non limita il totale degli account: lo decide chi invita.
- Chi perde passkey e codici di recupero non può ancora recuperare il proprio account (ADR 0006): vale anche per
  gli invitati, e va detto loro.

## Quando rivederla
- Con la registrazione aperta (fase SaaS): limiti per utente su wallet e aggiornamenti, protezione dalle
  iscrizioni in massa, privacy e cancellazione dell'account.
- Se servono inviti nel proprio workspace.
