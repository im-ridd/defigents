# Fase 3 (anticipata) — Earn e staking

- **Stato:** approvata il 2026-12-01: ordine 3a → 3b → 3c, ricompense come un totale al giorno per tipo.
- **Riferimenti:** [brief §8.4 e §9](../PROJECT_BRIEF.md) · [ADR 0017](../adr/0017-storico-transazioni.md) (storico e controllo dei saldi) · [ADR 0009](../adr/0009-solana-steem-hive.md)
- **Perché adesso:** l'utente vuole vedere ricompense e staking, oggi tolti dall'Activity di Steem/Hive. Senza le ricompense,
  il valore ricostruito di Steem/Hive resta approssimato.

## Cosa c'è nei wallet (controllo del 2026-12-01)
- **Steem:** quasi tutto lo Steem Power è delegato ad altri. Ricompense da autore, curatore e beneficiario,
  riscosse ogni tanto.
- **Hive:** Hive Power in parte delegato, molte ricompense da curatore (circa 17 al giorno), riscosse spesso; un po'
  di HBD nei risparmi (rendono interessi).
- **Solana:** nessuno stake nativo. **EVM:** token che crescono da soli (aToken di Aave) visti nei controlli; altre
  posizioni DeFi da scoprire. **Tron, TON:** nessun wallet.

## Blocchi

### 3a — Steem e Hive
**Dati fatti il 2026-12-01** (ADR 0017): Power in VESTS come asset (mostrato in SP/HP), ricompense non riscosse nei saldi, storico completo (ricompense come totale al giorno per tipo). Hive torna esatta; Steem a meno di circa 0,2% del Power. Posizione Power e deleghe fatta lo stesso giorno ([ADR 0018](../adr/0018-earn-e-posizioni.md)).

- **Ricompense nello storico** come tipo `reward`, con un totale al giorno per tipo (autore, curatore,
  beneficiario, produzione di blocchi da witness, interessi dei risparmi) e le riscossioni. Restano fuori
  dall'Activity normale, che mostra solo i trasferimenti come deciso.
- **Power e deleghe come posizione:** Power proprio, delegato ad altri (a chi), ricevuto, power down in corso,
  ricompense da riscuotere.
- **Il Power si conta in VESTS esatti:** il suo valore in STEEM/HIVE cresce da solo col tempo, quindi lo storico
  segue i VESTS e il controllo dei saldi torna esatto anche su Steem/Hive.

### 3b — Pagina "Earn"
**Prima parte fatta il 2026-12-01:** pagina Earn con il guadagnato nel periodo (al prezzo del giorno), per giorno o per mese, e per fonte (rete e tipo); API `GET /tenants/:id/earn`. Posizioni (Power e deleghe) e sezione in home (guadagnato in 30 giorni) aggiunte lo stesso giorno.

- Una pagina per tutte le reti: posizioni (staking, deleghe, depositi che rendono) con valore e rendimento stimato.
- Guadagni nel tempo (per giorno e per mese, in token e in dollari) e l'elenco delle ricompense.
- Sezione in home con il totale guadagnato nel periodo scelto.

### 3c — Posizioni DeFi su EVM
**Fatto il 2026-12-01** (ADR 0018, scelta dell'utente: blocco completo con Aave v3): posizioni da Zerion ogni 6 ore, health factor di Aave v3 letto sulla chain, card nella pagina Earn.

- Capacità `PositionProvider` (brief §5) e tabella `positions` del tenant.
- Scoperta con Zerion (quota gratuita di circa 300 chiamate al giorno, una per wallet ogni tanto), poi lettura
  on-chain dei protocolli trovati, a partire da Aave v3 (depositi, debiti, health factor) e dai token di liquid
  staking.
- Gli interessi degli aToken (saldo che cresce senza transazioni) diventano rendimento della posizione, non buchi
  dello storico.

### 3d — Earn per sezioni e suggerimenti
Richiesta dell'utente del 2026-12-02, piano approvato lo stesso giorno.

- **Prima parte, fatta il 2026-12-02** ([ADR 0018](../adr/0018-earn-e-posizioni.md)):
  - ricompense di contenuto di Steem/Hive fuori da Earn;
  - pagamenti di cur8 (riconosciuti da mittente e memo) come rendita della delega, con l'APR effettivo;
  - pagina divisa per meccanismo (Staking, Delegations, Lending, Liquidity & farming), con i gruppi per ecosistema
    dentro ogni scheda (scelta dell'utente dello stesso giorno); posizioni sotto 0,10 dollari nascoste.
  - Pagine più veloci (prezzi più recenti in una tabella a parte, somme esatte senza stringhe, cache in memoria nel
    browser) e grafico senza salti quando si aggiunge un wallet.
- **APR di tutte le posizioni, fatto il 2026-12-02** ([ADR 0019](../adr/0019-rendimenti-dei-pool.md)): rendimenti
  dei pool da DefiLlama Yields, APR per riga e per posizione, e in Overview il valore totale in Earn con l'APR
  medio.
- **Home, fatta il 2026-12-02:** asset raggruppati per coin (BTC con WBTC e cbBTC, STEEM con lo Steem Power, USDC
  di ogni rete), pagina della coin con il grafico del prezzo e dove la si tiene; grafico rifatto; su telefono prima
  grafico e asset.
- **Correzioni del 2026-12-02 (sera):** grafico ricostruito dall'ultimo saldo già spiegato dallo storico (niente
  più salti da una lettura iniziale sbagliata, ADR 0017); il Power mostra solo l'APR base della chain (Steem 2,46%,
  Hive 3,08%), cur8 resta nelle Deleghe; il filtro reti di Activity elenca tutte le reti; la pagina coin mostra le
  ultime transazioni della coin.
- **Seconda parte, fatta il 2026-12-02** ([ADR 0019](../adr/0019-rendimenti-dei-pool.md)): suggerimenti di
  rendimento per le coin che si hanno, dentro la scheda del loro meccanismo (solo protocolli noti, TVL sopra 10
  milioni di dollari, niente perdita impermanente), come informazione e non come consiglio.
- **Grafici, fatti il 2026-12-02:** periodo 1D su tutti i grafici (punti orari) e candele sul prezzo della coin.
  Le candele vecchie vengono da un prezzo al giorno (niente massimi e minimi): diventano piene man mano che i
  prezzi orari si accumulano.

## Fuori da questa fase
- Hyperliquid e i perp DEX (sessione dedicata, come da brief), alert sull'health factor (con gli alert), azioni
  firmate come delegare o riscuotere (Fase 2/6).

## Criteri di completamento
- Steem e Hive non più "approssimate" nel grafico.
- Ricompense di Steem/Hive degli ultimi 30 giorni uguali a quelle mostrate da SteemWorld e hivehub.
- Le posizioni Aave v3 di un wallet reale coincidono con l'interfaccia di Aave.
