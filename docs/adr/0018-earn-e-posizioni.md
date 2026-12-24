# 0018 — Earn e posizioni

- **Stato:** Accettato
- **Data:** 2026-12-01
- **Base:** [piano della Fase 3](../piani/fase-3.md) · [ADR 0017](0017-storico-transazioni.md) · [ADR 0004](0004-multi-tenancy-rls.md) · [brief §5 e §8.4](../PROJECT_BRIEF.md)

## Contesto
L'utente vuole vedere ricompense e staking in una sezione a parte, non nell'Activity. Le ricompense sono già nello
storico (ADR 0017, tipo `reward`); servono una vista che le sommi e un modo per mostrare le posizioni (per ora Steem
e Hive Power con le deleghe; poi Aave e la DeFi su EVM, blocco 3c).

## Decisione
- **Guadagnato = storico:** la pagina Earn somma le righe `reward` dello storico, ognuna al prezzo del suo giorno
  (l'ultimo prezzo prima della fine del giorno; il primo noto se non ce n'è uno prima). Totale, per giorno (per mese
  oltre 120 giorni) e per fonte (rete e tipo). API `GET /tenants/:id/earn`.
- **Posizioni come capacità:** `PositionProvider` in `core` (come i saldi: ogni rete richiesta finisce in `covered`
  o `failed`). Una posizione ha righe con un ruolo (`staked`, `delegated-out`, `delegated-in`, `unclaimed`,
  `unstaking`), un elenco di controparti (gli account a cui è delegato) e la prossima variazione prevista (il
  prossimo pagamento del power down). Importi esatti in unità base.
- **Ultima lettura, salvata con lo snapshot:** il worker legge le posizioni delle reti appena lette dello snapshot
  e le sostituisce nella tabella `positions` del tenant (RLS forzata, dati in `jsonb` con importi come stringhe).
  Un errore non fa fallire lo snapshot: restano le posizioni precedenti. API `GET /tenants/:id/positions`.
- **Steem/Hive Power (`GraphenePositions`):** VESTS propri, delegati (con `get_vesting_delegations`, a pagine da
  1.000), ricevuti, ricompense da riscuotere, power down in corso. Mostrati in SP/HP al rapporto di oggi.

- **Posizioni DeFi su EVM (blocco 3c):** `ZerionPositions` legge le posizioni complesse del wallet su tutte le reti
  in una chiamata, al massimo ogni 6 ore per wallet anche se il worker riparte (quota gratuita di circa 75 letture al
  giorno, [ADR 0005](0005-fornitori-dati-v1.md)), con le quantità esatte. Le righe di Zerion della stessa posizione
  diventano una posizione con un ruolo per riga (`supplied`, `borrowed`, `staked`, `unclaimed`). Per Aave v3
  `AaveHealth` aggiunge la salute letta sulla chain (`Pool.getUserAccountData`: health factor, garanzie e debito in
  USD), con gli indirizzi del Pool di 12 reti verificati uno per uno. Gli adapter on-chain completi per protocollo
  (importi dalla chain) arriveranno quando l'utente avrà posizioni da confrontare: oggi ne ha solo due da pochi
  centesimi.

- **Cosa è un guadagno (blocco 3d, richiesta dell'utente del 2026-12-02):** in Earn contano staking, deleghe pagate,
  interessi e produzione di blocchi. Le ricompense di contenuto di Steem/Hive (autore, curatore, beneficiario)
  restano nei saldi e nello storico, che ne hanno bisogno per tornare, ma non in Earn.
- **Deleghe pagate:** i servizi a cui si delega (oggi cur8, su Steem e Hive) pagano con trasferimenti normali, e lo
  stesso account manda anche trasferimenti che non sono rendita. Lo storico li distingue da mittente e memo
  (catalogo `DELEGATION_PAYERS` in `graphene`: cur8 con il memo "Daily Share from Cur8 Project") e li salva come
  ricompensa `delegation` del giorno, con il pagatore come controparte.
  *Aggiornamento 2026-12-03:* l'utente vuole tutte le transazioni nell'Activity, anche quelle che conta Earn; ricompense
  (totali del giorno per tipo), power up/down e mercato interno ora sono elencati lì, con la loro etichetta.
  Gli altri trasferimenti dello stesso account (e di `cur8.fund`, `cur8.witness`) restano trasferimenti.
- **Rendimento di una delega:** per ogni delega a un pagatore, l'APR effettivo = quanto ha pagato negli ultimi 30
  giorni (ai prezzi di oggi) diviso per il valore delegato oggi, su base annua; serve almeno una settimana di
  pagamenti. È approssimato se la delega è cambiata nel periodo.
- **Pagina Earn per meccanismo (scelta dell'utente del 2026-12-02):** schede Overview, Staking, Delegations, Lending,
  Liquidity & farming; dentro ogni scheda i gruppi per ecosistema (EVM, Solana, Steem & Hive…). Ogni fonte di
  guadagno ha il suo meccanismo (`delegation` → Delegations, produzione di blocchi → Staking, interessi → Lending) e
  l'API dà anche il totale per meccanismo. Le deleghe sono una lista a parte (account, quantità, APR, pagato nel
  periodo), presa dalle controparti delle posizioni di Power; nella scheda Staking la card del Power non le ripete.
  Le posizioni sotto 0,10 dollari sono nascoste dietro un interruttore. I suggerimenti di rendimento andranno
  dentro ogni scheda.

## Alternative scartate
- **Riconoscere i pagamenti di cur8 dal solo mittente:** contava anche i trasferimenti settimanali da 50 HIVE e 200
  STEEM, che non sono rendita della delega (APR di oltre il 100%).
- **Salvare i memo nello storico:** dati in più da custodire per un solo uso; il catalogo basta.
- **Leggere le posizioni a richiesta dal worker (come i nomi, ADR 0016):** la pagina aspetterebbe i nodi a ogni
  apertura; le posizioni cambiano lentamente, una lettura all'ora basta.
- **Storico delle posizioni (hypertable):** non serve ancora; il valore nel tempo viene dagli snapshot e dallo storico.

## Conseguenze
- La tabella `positions` servirà anche ad Aave e alle altre posizioni DeFi (3c), con lo stesso contratto.
- Le posizioni si aggiornano con lo snapshot (ogni ora) o col pulsante di aggiornamento.

- Un nuovo servizio di delega pagato va aggiunto al catalogo, e lo storico di quella rete va riletto.

## Quando rivederla
- Se servisse lo storico delle posizioni (rendimento nel tempo, health factor nel tempo): una hypertable dedicata.
