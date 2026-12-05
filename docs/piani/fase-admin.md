# Pagina admin — piano breve

- **Stato:** confermato dall'utente il 2026-12-05 (solo il suo account principale, nessun utente admin; dati degli
  invitati senza indirizzi). Decisioni in [ADR 0031](../adr/0031-pagina-operatore.md).

## Blocchi
1. **A1 — Accesso e scansioni (fatto il 2026-12-05).** Pagina `/admin` dal menu dell'account, solo per l'account
   della piattaforma: per ogni workspace e wallet le reti trovate, l'ultimo saldo letto, lo stato dello storico per
   rete con errori e tempi.
2. **A2 — Lavori del worker e aggiornamento dei dati (fatto il 2026-12-05).** Una tabella globale dove il worker scrive ogni esecuzione
   (lavoro, inizio, fine, quanti dati, errore): per ogni lavoro (saldi, prezzi, candele, rendimenti, protocolli,
   Merkl, prezzi passati) ultima esecuzione, durata, esito e prossima; le code (in attesa, in corso, in ritardo,
   fallite).
3. **A3 — Fornitori e sistema (fatto il 2026-12-05).** Chiamate usate rispetto ai limiti (Zerion, CoinGecko, BlockCypher…), fornitori in
   pausa per troppi errori, versione in produzione, migrazioni, dimensione del database.

Gli avvisi automatici (per esempio prezzi fermi da un'ora) arrivano con la fase degli alert.
