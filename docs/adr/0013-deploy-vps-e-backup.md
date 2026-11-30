# 0013 — Deploy sul VPS condiviso e backup

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [piano della Fase 1, blocco 1d](../piani/fase-1.md) · [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0006](0006-autenticazione-passkey.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
DeFiGents va online su `https://defigents.example.com`, sullo stesso VPS di altri servizi. I vincoli sono quattro:
- gli altri servizi non devono mai essere disturbati;
- l'host ha già nginx con certbot su 80/443 e molte porte occupate;
- il disco è un RAID0 senza ridondanza;
- non c'è ancora un repository remoto né un registro di immagini.

## Decisione

### Immagini e servizi
- **Un `Dockerfile` con due immagini:**
  - `node-app`: API, worker e strumenti del database, con il TypeScript eseguito così com'è (type stripping di Node) e le sole dipendenze di produzione;
  - `web`: il server standalone di Next.js.
- **Build sul VPS** dal codice del commit (`git archive`), senza registro. Le immagini stanno fuori da git e nessun segreto entra in un'immagine (`.dockerignore`).
- **`compose.prod.yaml`, progetto `defigents`, rete dedicata:**
  - Postgres (TimescaleDB) e Valkey (con password) senza porte pubblicate;
  - web e API solo su `127.0.0.1`, porte 3310 e 3311, scelte fuori da quelle già occupate.
- **Rispetto degli altri servizi:**
  - limiti di CPU e memoria per servizio: in totale 3,25 CPU e circa 3,9 GB al massimo;
  - priorità CPU bassa (`cpu_shares: 512`);
  - log ruotati.
- **Segreti in un solo file, `/opt/defigents/.env` (permessi 600):**
  - lo genera `deploy/make-prod-env.mjs` sul PC: copia le chiavi dei fornitori dal `.env` locale e genera password nuove, diverse da quelle di sviluppo;
  - ogni servizio riceve solo le sue variabili: la connessione owner ce l'ha solo il servizio `tools`, usato per migrazioni, ruolo applicativo e link di primo accesso; le chiavi dei fornitori solo il worker.
- **`deploy/deploy.sh`** fa build, migrazioni, ruolo applicativo e avvio. È lo stesso comando per il primo deploy e per gli aggiornamenti.

### Rete e HTTPS
- **Il nginx dell'host** inoltra `/api/` all'API e il resto al web. Il certificato lo gestisce certbot, come per gli altri sottodomini.
- **`X-Forwarded-For` viene sovrascritto da nginx, mai accodato.**
  - L'API si fida solo degli indirizzi privati da cui arriva il bridge Docker (`TRUST_PROXY`).
  - Verificato in locale: le richieste arrivano dal gateway del bridge (172.x).
- **`WEB_ORIGIN=https://defigents.example.com`:** le passkey sono legate al dominio, quindi l'account di produzione si crea da capo con il link di primo accesso.

### Backup
- **Ogni notte (cron) due file, entrambi cifrati con age:**
  - i ruoli (`pg_dumpall --roles-only`), da ripristinare per primi perché policy e grant li nominano;
  - il database (`pg_dump` in formato custom).
- **Chiave pubblica sul server, chiave privata solo sul PC.** Il server può creare i backup ma non leggerli.
- **Conservazione:** 14 giorni sul VPS.
- **Copia sul PC:** il PC scarica i file ogni giorno con un'attività pianificata (`pull-backups.ps1`) e li conserva 60 giorni.
  - Il PC si collega con un account dedicato, `defibackup`, solo a chiave.
  - Quell'account ha soltanto SFTP in sola lettura (`restrict` e `sftp-server -R`) e legge solo la cartella dei backup.
- **Ripristino provato** con `restore-test.sh`: un container TimescaleDB usa e getta, poi `timescaledb_pre_restore` / `post_restore` e il conteggio delle righe. Sui dati di sviluppo, i conteggi di tutte le tabelle principali coincidono con l'originale.

## Alternative scartate
- **Caddy:** nginx occupa già 80/443 e gestisce gli altri sottodomini.
- **Registro di immagini o GitHub Actions:** il repository remoto non c'è ancora. Si potrà passare lì senza toccare compose e immagini.
- **`pnpm deploy`:** copia i pacchetti del workspace dentro `node_modules`, dove Node non esegue TypeScript.
- **Backup su un servizio cloud:** richiede un account e una chiave in più. Il PC basta, e la cartella dei backup può stare in OneDrive, tanto i file sono già cifrati.
- **Backup in chiaro, cifrati poi sul PC:** sul VPS resterebbero dati leggibili.

## Conseguenze
- **La build sul VPS usa la CPU per qualche minuto a ogni aggiornamento.** Il carico dell'host è basso e gli altri servizi hanno priorità, ma conviene aggiornare in momenti tranquilli.
- **I backup arrivano sul PC solo quando è acceso.** Il VPS ne tiene 14 giorni, quindi basta accenderlo almeno una volta ogni due settimane.
- **Senza la chiave age privata i backup sono illeggibili:** va conservata anche fuori dal PC, per esempio in un password manager.

## Quando rivederla
- Con il repository su GitHub: build in CI e immagini in un registro.
- Con altri utenti (SaaS): backup anche su object storage e monitoraggio con avvisi.
- Per il signer della Fase 6: VPS separato o SSH solo a chiave (ADR 0007).
