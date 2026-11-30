<#
  Copies the encrypted DeFiGents backups from the VPS to this PC (ADR 0013).
  Run by a daily Windows scheduled task; the files stay encrypted (only your age key opens them).

  .\pull-backups.ps1 -Server defibackup@<IP del VPS>

  Uses sftp (the server account only allows read-only SFTP). The first time, connect once by hand
  with `sftp -i ~/.ssh/defigents_backup defibackup@<IP>` to accept the server's host key.
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Destination = (Join-Path $env:USERPROFILE 'DeFiGents-backups'),
  [string]$Key = (Join-Path $env:USERPROFILE '.ssh\defigents_backup'),
  [int]$KeepDays = 60
)
$ErrorActionPreference = 'Stop'

New-Item -ItemType Directory -Force -Path $Destination | Out-Null
# -p keeps the server's timestamps, used below to drop old copies.
$batch = "get -p /var/backups/defigents/defigents-*.age `"$Destination`""
$batch | & sftp.exe -i $Key -o BatchMode=yes -b - $Server
if ($LASTEXITCODE -ne 0) { throw "sftp non riuscito (codice $LASTEXITCODE)" }

$limit = (Get-Date).AddDays(-$KeepDays)
Get-ChildItem -Path $Destination -Filter 'defigents-*.age' |
  Where-Object { $_.LastWriteTime -lt $limit } |
  Remove-Item -Force

$latest = Get-ChildItem -Path $Destination -Filter 'defigents-*-db.dump.age' | Sort-Object LastWriteTime | Select-Object -Last 1
Write-Output "Backup copiati in $Destination. Ultimo: $($latest.Name)"
