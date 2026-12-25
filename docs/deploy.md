# Deploy e backup — procedura

Decisioni e motivi: [ADR 0013](adr/0013-deploy-vps-e-backup.md). Sostituisci `<IP-VPS>` con l'indirizzo del server.
I comandi "sul PC" vanno in **Git Bash** nella cartella del progetto, salvo dove è indicato PowerShell.

## 1. Primo deploy

Funziona come le altre app sul VPS: GitHub Actions entra via SSH come root con una chiave salvata nei secret.
In più costruisce le immagini su GitHub, così il VPS non compila mai accanto agli altri servizi: le scarica e basta.

### Una volta sola: segreti e chiave (dal PC, Git Bash)
```bash
ssh root@<IP-VPS> 'mkdir -p /opt/defigents'
node --env-file=.env deploy/make-prod-env.mjs https://<dominio>   # crea deploy/.env.production (dominio, password nuove, chiavi)
scp deploy/.env.production root@<IP-VPS>:/opt/defigents/.env
rm deploy/.env.production                           # i segreti restano solo sul server

ssh-keygen -t ed25519 -f ~/.ssh/defigents_deploy -N "" -C defigents-deploy
ssh root@<IP-VPS> 'cat >> /root/.ssh/authorized_keys' < ~/.ssh/defigents_deploy.pub
echo "<IP-VPS> $(ssh root@<IP-VPS> "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub")"   # riga per SSH_KNOWN_HOSTS
```
Se nei secret delle altre app usi già una chiave che hai ancora, puoi riusare quella e saltare `ssh-keygen`.

Su GitHub, nel repository: **Settings → Secrets and variables → Actions → New repository secret**, tre secret
con gli stessi nomi delle altre app:
- `SERVER_HOST`: l'IP del VPS;
- `SSH_PRIVATE_KEY`: tutto il contenuto di `~/.ssh/defigents_deploy` (la chiave **privata**);
- `SSH_KNOWN_HOSTS`: la riga stampata sopra.

### Primo deploy
Su GitHub: **Actions → Deploy → Run workflow** (branch `main`), oppure **Re-run jobs** su un'esecuzione fallita.
Dura qualche minuto. Il job copia `compose.prod.yaml` e `deploy/` in `/opt/defigents/app` e alla fine mostra i
servizi: `api`, `web`, `postgres` e `valkey` devono essere `healthy`, `worker` `Up`.

### HTTPS con nginx e certbot (VPS)
```bash
domain=<il tuo dominio>                             # lo stesso di WEB_ORIGIN nel .env
dig +short "$domain"                                # deve rispondere con l'IP del VPS
sed "s/DOMAIN/$domain/" /opt/defigents/app/deploy/nginx/defigents.conf >/etc/nginx/sites-available/defigents
ln -s /etc/nginx/sites-available/defigents /etc/nginx/sites-enabled/defigents
nginx -t && systemctl reload nginx
certbot --nginx -d "$domain"                        # scegli il redirect da HTTP a HTTPS se lo chiede
curl -s "https://$domain/api/health"                # {"status":"ok"}
```

### Primo accesso (VPS)
```bash
bash /opt/defigents/app/deploy/setup-link.sh
```
Apri il link entro 30 minuti, dal PC o dal telefono, e crea la passkey. Le passkey di `localhost` non valgono sul dominio di produzione: l'account di produzione è nuovo, quindi i wallet vanno aggiunti di nuovo.

## 2. Aggiornamenti
**Basta `git push` su `main`.** Se la CI è verde, il workflow Deploy parte da solo.
- **Rollback:** Actions → Deploy → Run workflow, con il commit da rimettere nel campo "commit".
- **Commit deployato:** `cat /opt/defigents/deployed-commit` sul VPS.
- **Ripiego senza GitHub:** `bash /opt/defigents/app/deploy/deploy.sh` costruisce le immagini sul VPS
  (qualche minuto di CPU: meglio in un momento tranquillo per gli altri servizi).

I dati restano nei volumi Docker; `/opt/defigents/.env` non si tocca (deve contenere `WEB_ORIGIN=https://<dominio>`: senza, il deploy si ferma prima di toccare i servizi), salvo i segreti aggiunti dopo il primo
deploy, che `deploy/lib.sh` genera da solo se mancano (`SIGNER_DB_PASSWORD`, `SIGNER_API_TOKEN`), senza stamparli.

**Indirizzo del server per Pacifica (ADR 0050).** Il deploy scrive una volta `SIGNER_TRADING_KEY_IPS` con l'indirizzo IPv4 pubblico da
cui escono i contenitori, senza stamparlo. Le chiavi per gli ordini su Pacifica valgono solo da lì. Se il server cambia indirizzo:
correggere la riga, rifare il deploy, sbloccare il signer, e premere di nuovo *Enable* sulla pagina di ogni wallet che usa Pacifica.

**Avvisi su Telegram (ADR 0043).** Facoltativi. L'operatore crea il bot con @BotFather (`/newbot`) e aggiunge a
`/opt/defigents/.env` `TELEGRAM_BOT_TOKEN` (lo legge solo il worker) e `TELEGRAM_BOT_USERNAME` (il nome del bot
senza @, per l'API); poi `c up -d api worker` (la funzione `c` è nella sezione sotto) o il deploy successivo. Ognuno collega la propria
chat dalla pagina Security. Un bot si usa da un solo posto: per provare in locale serve un altro bot.

**Signer (ADR 0039, 0041).** Riparte bloccato: dopo ogni suo riavvio l'operatore lo sblocca dalla pagina operatore
con la passphrase della piattaforma. Il deploy da GitHub lo ricrea **solo se cambia il suo contenuto** (hash in
`/signer-content.sha256` dentro l'immagine: codice del signer e sue dipendenze); il log del deploy dice "Signer
unchanged" oppure "Signer changed". Il ripiego `deploy.sh` invece lo riavvia sempre.

**Primo avvio del signer.** Il primo deploy che lo contiene genera i suoi segreti, abilita il login del suo ruolo
e lo avvia senza passphrase. Dalla pagina Admin (riquadro "Signer") l'operatore sceglie la passphrase della
piattaforma, almeno 16 caratteri, **dopo averla salvata nel password manager**: non è salvata da nessuna parte e
senza di lei, dopo un riavvio, i wallet gestiti non si riaprono più. Il signer resta sbloccato fino al prossimo
riavvio (anche del VPS) o a un blocco dalla stessa pagina; cinque passphrase sbagliate in 15 minuti sospendono lo
sblocco. Stato e log: `c ps signer` e `c logs --tail 50 signer` (mai frasi, chiavi o passphrase nei log).

## 3. Backup del database

Ogni notte alle 03:15 il VPS salva ruoli e database, cifrati con `age` verso la **tua** chiave pubblica: il server
li crea ma non può rileggerli. Restano 14 giorni in `/var/backups/defigents`. Li scarichi dalla pagina **Admin**
(riquadro "Database backups", con la passkey), anche sul telefono: sono già cifrati, quindi puoi tenerli ovunque.
Se il backup della notte non c'è, arriva un avviso Telegram all'operatore. ([ADR 0013](adr/0013-deploy-vps-e-backup.md))

### Chiave, sul PC (una volta)
```bat
winget install FiloSottile.age
rem poi apri un nuovo terminale (Prompt dei comandi; in Git Bash il percorso è ~/defigents-backup.key)
age-keygen -o %USERPROFILE%\defigents-backup.key
rem stampa "Public key: age1..."
```
**Salva `~/defigents-backup.key` nel password manager**: senza, i backup sono illeggibili. Sul server va solo la
chiave pubblica (`age1...`).

### Sul VPS (una volta)
```bash
# age dalla release ufficiale: le chiavi post-quantum (age1pq1..., le crea age-keygen dalla 1.4) richiedono
# age 1.3 o successivo, mentre il pacchetto di Ubuntu 22.04 è la 1.0
d=$(mktemp -d) && cd "$d" && \
  curl -fsSL -o age.tar.gz https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz && \
  tar -xzf age.tar.gz && install -m 755 age/age age/age-keygen /usr/local/bin/ && cd / && rm -rf "$d"
echo 'age1...LA-TUA-CHIAVE-PUBBLICA' > /opt/defigents/backup-recipient.txt
bash /opt/defigents/app/deploy/backup/backup.sh     # primo backup, subito
```
La chiave pubblica si ricava dal file della chiave senza mostrare la privata: `age-keygen -y
%USERPROFILE%\defigents-backup.key`. Fatto il 2026-12-17 (age 1.4.0 in `/usr/local/bin`, chiave post-quantum).
Dal deploy successivo il cron (`/etc/cron.d/defigents-backup`) lo installa il deploy stesso, se trova `age` e il
file della chiave; altrimenti il deploy stampa un avviso. Per averlo subito senza aspettare un deploy:
```bash
echo '15 3 * * * root bash /opt/defigents/app/deploy/backup/backup.sh >> /var/log/defigents-backup.log 2>&1' \
  > /etc/cron.d/defigents-backup
```

### Prova di ripristino (PC)
Scarica dalla pagina Admin i due file della stessa notte (Database e Roles), poi:
```bash
bash deploy/backup/restore-test.sh ~/Downloads/defigents-<data>-roles.sql.age \
  ~/Downloads/defigents-<data>-db.dump.age ~/defigents-backup.key
```
`restore-test.sh` richiede Docker Desktop acceso e alla fine stampa i conteggi delle righe ripristinate.

### Facoltativo: copia automatica sul PC
Se un giorno vuoi la copia quotidiana senza scaricarla a mano: un account `defibackup` sul VPS con sola lettura
SFTP e un'attività pianificata sul PC.
```bash
# PC
ssh-keygen -t ed25519 -f ~/.ssh/defigents_backup -N "" -C defigents-backup
cat ~/.ssh/defigents_backup.pub                     # da incollare sul VPS
# VPS
useradd --system --create-home --shell /bin/sh defibackup
install -d -m 700 -o defibackup -g defibackup /home/defibackup/.ssh
echo 'restrict,command="/usr/lib/openssh/sftp-server -R" ssh-ed25519 AAAA...LA-CHIAVE-DEL-PC defigents-backup' \
  > /home/defibackup/.ssh/authorized_keys
chown defibackup:defibackup /home/defibackup/.ssh/authorized_keys && chmod 600 /home/defibackup/.ssh/authorized_keys
# PC: prima volta a mano (accetta la chiave del server), poi la copia
sftp -i ~/.ssh/defigents_backup defibackup@<IP-VPS>
powershell -ExecutionPolicy Bypass -File deploy/backup/pull-backups.ps1 -Server defibackup@<IP-VPS>
```
Copia ogni giorno (PowerShell sul PC):
```powershell
$script = "$env:USERPROFILE\Desktop\DeFiGents\deploy\backup\pull-backups.ps1"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Server defibackup@<IP-VPS>"
$trigger = New-ScheduledTaskTrigger -Daily -At 10am
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName 'DeFiGents backup' -Action $action -Trigger $trigger -Settings $settings
```
`-StartWhenAvailable` recupera la copia appena il PC si accende, se alle 10 era spento.

## 4. Comandi utili (VPS)
```bash
cd /opt/defigents/app
c() { docker compose -p defigents -f compose.prod.yaml --env-file /opt/defigents/.env "$@"; }
c ps                         # stato
c logs -f --tail 50 worker   # log del worker (anche api, web, signer)
c restart worker
docker stats --no-stream     # consumo di CPU e RAM, altri servizi compresi
tail /var/log/defigents-backup.log
```
