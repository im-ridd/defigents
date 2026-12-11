# Agents 1b — saldi dei wallet gestiti — piano breve

- **Stato:** confermato il 2026-12-11 con le due proposte; **completato il 2026-12-11** (tutti i blocchi in
  produzione: 1b-1 `e101dd9`, 1b-2 `008fd05`, 1b-3 `3e4d172`).
- **Base:** [ADR 0039](../adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md) (sezione "Lettura": saldi, storico e
  posizioni dalla **stessa pipeline** dei wallet in sola lettura; nella home un **gruppo a parte, fuori dal totale**),
  [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (rilascio 1b: saldi, totale nell'Overview,
  gruppo nella home).
- **Obiettivo:** i wallet gestiti hanno saldi, valore nel tempo, transazioni e posizioni come gli altri; il loro
  valore si vede in Agents e in un gruppo a parte nella home, senza entrare nel totale del portafoglio.

## Scelte tecniche
- **Nessuna pipeline nuova:** quando un wallet gestito diventa attivo, l'API crea nello stesso momento le sue righe in
  `wallets` (una per famiglia: `eip155` e `solana`) con `kind = 'execution'` e un collegamento `managed_wallet_id`.
  Da lì il worker le legge come tutte le altre: reti attive, saldi ogni ora, storico, posizioni, prezzi.
- **Un "ambito" al posto del solo `walletId`** nelle letture dell'API (portafoglio, valore nel tempo, Analytics,
  Earn, posizioni, Activity): `portfolio` (la home: tutti i wallet **tranne** quelli gestiti), `agents` (solo quelli
  gestiti) o un wallet preciso, come oggi. Un'unica funzione SQL per il filtro, al posto delle sette copie di
  `onlyWallet` nei repository.
- **Airdrops** legge già tutti i wallet del workspace: i wallet gestiti con obiettivo `airdrops` vi contano da soli
  (attività sui contratti, punti, costo per punto), che è lo scopo di quell'obiettivo.
- I wallet gestiti **non si modificano né si tolgono da "Manage wallets"**: lì si vedono solo per riferimento, si
  gestiscono da Agents.

## Blocchi
1. **1b-1 — Database.** Colonna `managed_wallet_id` in `wallets` con chiave esterna `(tenant, managed_wallet)`;
   righe create alla conferma o all'importazione e, con una migrazione, per i wallet gestiti già attivi (quelli di
   prova creati in produzione). Test guardia invariati (stessa RLS di `wallets`).
2. **1b-2 — API.**
   - Ambito `portfolio` / `agents` / wallet nelle letture; la home passa a `portfolio`, quindi il suo totale esclude
     i wallet gestiti.
   - L'elenco dei wallet dice quali sono gestiti (e da quale wallet di Agents vengono).
   - Agents: valore di ogni wallet gestito e totale, valore per obiettivo.
   - *Fatto così:* le letture accettano `group=portfolio|agents` oltre a `walletId` (senza nessuno dei due vale
     `portfolio`); il filtro è una sola funzione (`inScope`). I valori di Agents vengono dal portafoglio con
     `group=agents` (`byWallet`), ricondotti a ogni wallet gestito e al suo obiettivo con `managedWalletId`
     dell'elenco dei wallet: nessuna rotta nuova. Modificare o togliere da "Manage wallets" un wallet di Agents
     risponde `WALLET_STATE`.
3. **1b-3 — Web.**
   - Home: un riquadro "Agents" con il valore dei wallet gestiti e la variazione del giorno, separato dal totale,
     che porta ad Agents.
   - Selettore dei wallet: i wallet gestiti in un gruppo a sé; scegliendone uno si apre il suo portafoglio come per
     gli altri.
   - Agents: valore totale e per obiettivo nell'Overview; valore di ogni wallet nella scheda Wallets, con il
     collegamento al suo portafoglio.
   - "Manage wallets": i wallet gestiti in sola lettura, con il rimando ad Agents.
   - Screenshot a 390 px e su desktop.
4. **1b-4 — Documenti e deploy.** README, STATO, piano; verifica in produzione con i wallet di prova.

Un commit e un push per blocco, controlli verdi a ogni blocco.

## Due scelte (confermate)
1. **Indirizzo già seguito in sola lettura** (es. importi in Agents un wallet di MetaMask che segui già nella home).
   Proposta: il wallet in sola lettura **passa** nel gruppo di Agents con il suo storico, invece di comparire due
   volte (e di essere letto due volte).
2. **Eliminazione di un wallet gestito.** Proposta: i suoi indirizzi **tornano tra i wallet in sola lettura** della
   home, con lo storico, perché eventuali fondi rimasti si continuano a vedere; da "Manage wallets" si tolgono se non
   servono. L'alternativa è cancellarli con tutti i loro dati.

## Cosa non si potrà verificare
- I saldi di wallet gestiti con fondi veri li vede solo l'utente in produzione; in locale si prova con indirizzi
  pubblici noti.

## Verifica (2026-12-11)
- `pnpm check` verde a ogni blocco; test nuovi: collegamento, adozione, rilascio e rinomina dei wallet di lettura
  (database e API), separazione dei valori tra home e Agents con importi esatti, rifiuto delle modifiche da "Manage
  wallets", somme e valori per wallet e per obiettivo nel web.
- Screenshot a 390 px e su desktop con l'API simulata: home con il riquadro Agents, selettore, Manage wallets,
  Overview e Wallets di Agents, wallet di Agents aperto nella home.
- CI e deploy verdi per i tre blocchi. Resta all'utente la prova con fondi veri su un wallet di prova.
