# 0004 — Multi-tenancy con Row Level Security

- **Stato:** Accettato (implementato e verificato nella Fase 0b, 2026-11-29)
- **Data:** 2026-11-29

## Contesto
L'app nasce personale ma deve poter diventare un SaaS: i dati di un utente non devono mai essere visibili a un altro, anche in caso di bug nel codice dell'API.

## Decisione
- **Tre tipi di tabelle:**
  - *globali* (`chains`, poi `assets`, `prices`, metadati): uguali per tutti, senza `tenant_id`. Il ruolo applicativo può solo leggerle.
  - *del tenant* (tabelle normali): `tenant_id` obbligatorio, **Row Level Security forzata** (`ENABLE` + `FORCE`) e policy.
  - *hypertable del tenant* (serie storiche TimescaleDB, es. `balance_snapshots`): **schema "vista protetta"**, vedi sotto.
- **Ruoli database:**
  - `defigents_owner` possiede le tabelle ed esegue le migrazioni;
  - `defigents_app` è usato da API e worker: niente superuser, `NOBYPASSRLS`, solo i permessi necessari. È creato senza login dalla migrazione; il login con password si abilita con `pnpm db:setup-app-role`, così nessun segreto finisce nelle migrazioni.
- **Contesto per transazione:** `withTenant(db, { tenantId, userId }, fn)` apre una transazione ed esegue `set_config('app.tenant_id', …, true)` (e `app.user_id`). Il valore vale solo dentro quella transazione: le connessioni riusate dal pool non se lo portano dietro (verificato da un test). Senza contesto le policy non mostrano nessuna riga.
- **Contesto utente senza tenant:** `withUser` serve subito dopo il login per elencare i tenant di cui l'utente fa parte (policy su `memberships` e `tenants`).
- I **ruoli applicativi** (owner, admin, viewer) si controllano nell'API (Fase 0c), non nelle policy: le policy garantiscono l'isolamento, l'API i permessi dentro il tenant.

## Hypertable: la vista protetta (scoperta del 2026-11-29)
Verificato su TimescaleDB 2.32:
1. la RLS su una hypertable funziona se interrogata direttamente, **ma i chunk interni (`_timescaledb_internal._hyper_*`) non la ereditano**: interrogandoli direttamente, il ruolo applicativo leggeva i dati di tutti i tenant, anche senza contesto;
2. togliere l'accesso allo schema interno **non è possibile**: TimescaleDB lo usa per qualsiasi query, anche sulle tabelle normali;
3. la **compressione** (columnstore) è rifiutata sulle tabelle con RLS.

Soluzione adottata:
- l'hypertable **non ha RLS** e il ruolo applicativo **non ha alcun permesso** su di essa. I chunk ereditano i permessi dell'hypertable, quindi sono irraggiungibili (`permission denied for table _hyper_…`);
- l'accesso avviene solo da una vista `tenant_<nome>` con `security_barrier` filtrata su `app.current_tenant()` e `WITH CASCADED CHECK OPTION`: si leggono e si scrivono solo le righe del tenant corrente;
- la compressione torna possibile ed è configurata (`segmentby tenant_id, wallet_id, asset_id`). Un test verifica che l'isolamento regga anche sui chunk compressi.

## Audit log
- Append-only su tre livelli: il ruolo applicativo ha solo `SELECT` e `INSERT`; un trigger rifiuta `UPDATE`, `DELETE` e `TRUNCATE` anche al proprietario; una **catena di hash per tenant** (`seq` senza buchi, `prev_hash`, `hash` SHA-256) rende evidente qualsiasi modifica fatta disattivando le protezioni. `app.audit_verify(tenant)` restituisce il primo anello rotto.
- Scritture concorrenti dello stesso tenant serializzate con un advisory lock (verificato con 10 scritture in parallelo).
- Limite noto: la cancellazione delle *ultime* righe non si vede dalla catena. Rimedio futuro: ancorare periodicamente l'ultimo hash fuori dal database (es. nel backup o in un messaggio firmato).

## Test che proteggono la decisione
`packages/db/test/` gira su un Postgres + TimescaleDB vero (Testcontainers):
- isolamento in lettura, scrittura, aggiornamento e cancellazione; nessuna fuga di contesto tra connessioni del pool;
- **guardie strutturali**: falliscono se una nuova tabella con `tenant_id` nasce senza RLS forzata, o se una nuova hypertable è accessibile direttamente o senza vista protetta;
- catena di audit, concorrenza e rilevamento delle manomissioni.

## Alternative scartate
- **Filtro `WHERE tenant_id = …` solo nel codice**: basta un errore per esporre dati di altri.
- **Database o schema per tenant**: isolamento forte ma migrazioni e operazioni molto più pesanti.
- **RLS anche sulle hypertable, togliendo l'accesso allo schema interno**: non funziona (punto 2).

## Quando rivederla
- Se un cliente SaaS richiede isolamento fisico (database dedicato).
- Se TimescaleDB rende la RLS ereditata dai chunk e compatibile con la compressione: si può valutare di tornare alla RLS anche sulle hypertable.
