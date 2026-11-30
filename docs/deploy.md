# Deploy e backup — procedura

Decisioni e motivi: [ADR 0013](adr/0013-deploy-vps-e-backup.md). Sostituisci `<IP-VPS>` con l'indirizzo del server.
I comandi "sul PC" vanno in **Git Bash** nella cartella del progetto, salvo dove è indicato PowerShell.

## 1. Primo deploy

### Sul PC
```bash
pnpm check                                          # deve essere verde
node --env-file=.env deploy/make-prod-env.mjs       # crea deploy/.env.production (password nuove + chiavi)
git archive --format=tar.gz -o defigents.tar.gz HEAD
scp defigents.tar.gz deploy/.env.production root@<IP-VPS>:/root/
rm defigents.tar.gz deploy/.env.production          # i segreti restano solo sul server
```

### Sul VPS (root)
```bash
dig +short defigents.example.com                            # deve rispondere con l'IP del VPS
ss -ltnp | grep -E ':(3310|3311)\b' || echo "porte 3310 e 3311 libere"

mkdir -p /opt/defigents/app
tar -xzf /root/defigents.tar.gz -C /opt/defigents/app
install -m 600 /root/.env.production /opt/defigents/.env
rm /root/defigents.tar.gz /root/.env.production

cd /opt/defigents/app && bash deploy/deploy.sh      # build (qualche minuto), migrazioni, avvio
```
Alla fine `deploy.sh` mostra i servizi: `api`, `web`, `postgres` e `valkey` devono essere `healthy`, `worker` `Up`.

### HTTPS con nginx e certbot (VPS)
```bash
cp /opt/defigents/app/deploy/nginx/defigents.example.com.conf /etc/nginx/sites-available/defigents.example.com
ln -s /etc/nginx/sites-available/defigents.example.com /etc/nginx/sites-enabled/defigents.example.com
nginx -t && systemctl reload nginx
certbot --nginx -d defigents.example.com                    # scegli il redirect da HTTP a HTTPS se lo chiede
curl -s https://defigents.example.com/api/health            # {"status":"ok"}
```

### Primo accesso (VPS)
```bash
bash /opt/defigents/app/deploy/setup-link.sh
```
Apri il link entro 30 minuti, dal PC o dal telefono, e crea la passkey. Le passkey di `localhost` non valgono su `defigents.example.com`: l'account di produzione è nuovo, quindi i wallet vanno aggiunti di nuovo.

## 2. Aggiornamenti
Sul PC: `git archive` e `scp` come sopra, **senza** `make-prod-env` e senza `.env.production`. Poi sul VPS:
```bash
rm -rf /opt/defigents/app && mkdir -p /opt/defigents/app
tar -xzf /root/defigents.tar.gz -C /opt/defigents/app && rm /root/defigents.tar.gz
cd /opt/defigents/app && bash deploy/deploy.sh
```
I dati restano nei volumi Docker; `/opt/defigents/.env` non si tocca.

## 3. Backup sul PC

### Chiavi, sul PC (una volta)
```bash
winget install FiloSottile.age                      # poi apri un nuovo terminale
age-keygen -o ~/defigents-backup.key                # stampa "Public key: age1..."
ssh-keygen -t ed25519 -f ~/.ssh/defigents_backup -N "" -C defigents-backup
cat ~/.ssh/defigents_backup.pub                     # da incollare sul VPS
```
**Salva anche `~/defigents-backup.key` nel password manager**: senza, i backup sono illeggibili.

### Sul VPS (una volta)
```bash
apt-get install -y age
echo 'age1...LA-TUA-CHIAVE-PUBBLICA' > /opt/defigents/backup-recipient.txt

useradd --system --create-home --shell /bin/sh defibackup
install -d -m 700 -o defibackup -g defibackup /home/defibackup/.ssh
echo 'restrict,command="/usr/lib/openssh/sftp-server -R" ssh-ed25519 AAAA...LA-CHIAVE-DEL-PC defigents-backup' \
  > /home/defibackup/.ssh/authorized_keys
chown defibackup:defibackup /home/defibackup/.ssh/authorized_keys && chmod 600 /home/defibackup/.ssh/authorized_keys

bash /opt/defigents/app/deploy/backup/backup.sh     # primo backup, subito
echo '15 3 * * * root bash /opt/defigents/app/deploy/backup/backup.sh >> /var/log/defigents-backup.log 2>&1' \
  > /etc/cron.d/defigents-backup
```

### Prima copia e prova di ripristino (PC)
```bash
sftp -i ~/.ssh/defigents_backup defibackup@<IP-VPS>   # accetta la chiave del server con "yes", poi "bye"
powershell -ExecutionPolicy Bypass -File deploy/backup/pull-backups.ps1 -Server defibackup@<IP-VPS>
ls ~/DeFiGents-backups
bash deploy/backup/restore-test.sh ~/DeFiGents-backups/defigents-<data>-roles.sql.age \
  ~/DeFiGents-backups/defigents-<data>-db.dump.age ~/defigents-backup.key
```
`restore-test.sh` richiede Docker Desktop acceso e alla fine stampa i conteggi delle righe ripristinate.

### Copia automatica ogni giorno (PowerShell sul PC)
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
c logs -f --tail 50 worker   # log del worker (anche api, web)
c restart worker
docker stats --no-stream     # consumo di CPU e RAM, altri servizi compresi
tail /var/log/defigents-backup.log
```
