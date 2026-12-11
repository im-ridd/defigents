# 0039 — Wallet gestiti dall'app per obiettivo: custodia delle chiavi

- **Stato:** Accettato (2026-12-11, con le risposte dell'utente sullo sblocco, sui prelievi e sulla home).
  Aggiornato il 2026-12-11 con il piano [Agents 2](../piani/fase-agents-2.md): il signer non simula e non trasmette, e
  anche i wallet in sola lettura aggiunti da quel giorno aspettano 24 ore prima di ricevere prelievi.
- **Data:** 2026-12-11
- **Base:** [brief §7 e Fasi 6–7](../PROJECT_BRIEF.md) · [ADR 0007](0007-esecuzione-ibrida.md) (esecuzione ibrida) ·
  [ADR 0004](0004-multi-tenancy-rls.md) (RLS) · [ADR 0006](0006-autenticazione-passkey.md) (passkey e
  ri-autenticazione) · [ADR 0013](0013-deploy-vps-e-backup.md) (VPS e backup) ·
  [ADR 0027](0027-custodia-chiavi-exchange.md) (chiavi degli exchange)

## Contesto
Idea dell'utente (2026-12-11): wallet creati e gestiti dentro l'app, ognuno con un **obiettivo** (trading, farming
di airdrop, arbitraggio, funding…). L'utente ci deposita capitale e l'app muove i fondi secondo l'obiettivo. Un
wallet si **crea nell'app** (con le chiavi esportabili) oppure si **importa**, per esempio un burner che l'utente ha
già. I wallet in sola lettura di oggi **restano a parte**: non ricevono obiettivi e non diventano gestiti.

È il primo punto in cui l'app tiene chiavi capaci di spostare fondi. Il brief chiede un signer isolato, chiavi
cifrate con una passphrase dell'utente, policy, simulazione, kill switch e audit (Fase 6), poi le strategie
(Fase 7). L'[ADR 0007](0007-esecuzione-ibrida.md) ha già deciso che le operazioni manuali si firmano dal wallet
esterno: il signer interno serve solo alle automazioni, su hot wallet con pochi fondi.

Vincoli di oggi:
- il VPS è condiviso con altre app, con dischi in RAID0;
- i backup del database sono rimandati;
- gli utenti invitati sono di altre persone: custodire i loro fondi è un'altra cosa rispetto ai fondi
  dell'operatore.

## Decisione

### Wallet gestiti, separati da quelli in sola lettura
- **Entità a sé** (`managed_wallets`, tabella del tenant con RLS forzata):
  - nome, obiettivo, famiglie (EVM, Solana), indirizzi pubblici;
  - origine (`created` / `imported`), stato (`active`, `paused`, `retired`), data dell'ultima esportazione.
- **Obiettivo:** `trading`, `airdrops`, `arbitrage`, `funding`, `other`. Decide i limiti di partenza della policy e,
  più avanti, quali strategie possono usare il wallet. Si può cambiare (ri-autenticazione).
- **Lettura:** saldi, storico e posizioni passano dalla stessa pipeline dei wallet in sola lettura (nessun codice
  doppio), ma i wallet gestiti stanno in una sezione propria. Nella home sono un **gruppo a parte**, fuori dal
  totale del portafoglio (scelta dell'utente).
- **Reti:** prima EVM (le chain del catalogo) e Solana, dove avviene il farming delle schede di oggi. Le altre
  famiglie si aggiungono quando serve un'azione concreta.

### Chiavi: una frase di recupero per wallet
- Ogni wallet gestito ha la **sua** frase BIP-39 di 24 parole. Gli indirizzi derivano con i percorsi standard:
  - EVM: `m/44'/60'/0'/0/0`;
  - Solana: `m/44'/501'/0'/0'`, quello di Phantom.

  Così la frase esportata si importa in MetaMask o Phantom e ritrova gli stessi indirizzi. Esportare un wallet non
  espone gli altri: niente frase master unica.
- **Creazione:** la frase nasce nel signer, da un generatore casuale crittografico. È mostrata **una volta** e
  l'utente conferma due parole a caso prima che il wallet si attivi. La sua copia è il primo backup.
- **Import:** frase BIP-39 oppure chiave privata singola (un burner EVM o Solana). L'origine resta segnata: una
  chiave importata può esistere anche altrove, e la pagina lo ricorda.
- **Esportazione:**
  - richiede il signer sbloccato, la passkey (`requireRecentReauth`) e di nuovo la passphrase;
  - la frase compare una volta nel browser, mai nei log e mai nelle risposte salvate;
  - l'audit registra solo "esportata".

### Cifratura e sblocco
- **Envelope:**
  - ogni wallet ha una chiave dati casuale (DEK) che cifra la frase con XChaCha20-Poly1305;
  - la DEK è cifrata con una chiave (KEK) derivata dalla **passphrase dell'utente** con Argon2id (parametri robusti,
    salt per workspace);
  - il dato associato (AAD) è `tenant:wallet`, così un testo cifrato spostato su un'altra riga non si apre;
  - cambiare passphrase ricifra solo le DEK.
- **La passphrase non si salva mai.** Non c'è recupero: persa la passphrase, i fondi si recuperano solo dalla frase
  esportata. Lo si dice chiaro alla creazione.
- **Sblocco:**
  - la passphrase si digita nella pagina dei wallet gestiti e arriva al signer passando dall'API, solo in memoria e
    mai loggata (funzione di redazione);
  - il signer tiene le DEK in chiaro solo in memoria e **resta sbloccato** finché l'utente non lo blocca o il signer
    non riparte (scelta dell'utente: le automazioni devono girare anche di notte); nessun timeout di inattività;
  - dopo un riavvio il signer è **bloccato** e le automazioni si fermano: l'app lo segnala (Telegram con la fase
    degli avvisi).
- **Nel database:**
  - il testo cifrato sta in una tabella (`managed_keys`) che **il ruolo dell'app (`defigents_app`) non può leggere**;
  - la legge e la scrive solo `defigents_signer`, il ruolo con login proprio del signer, che ha permessi diretti
    solo su questa tabella e su quella della chiave della piattaforma, e nessuno altrove (deciso nel piano 1a: un
    ruolo dedicato rende superflue le funzioni `SECURITY DEFINER` dell'ADR 0008);
  - un'API o un worker compromessi non vedono nemmeno i testi cifrati.

### Signer isolato (`apps/signer`)
- **Container a sé**, immagine minima, nessuna porta pubblicata, filesystem in sola lettura. Raggiungibile solo da
  API e worker su una rete Docker interna dedicata, con un token condiviso per servizio.
- **Non costruisce transazioni** (brief): riceve byte già costruiti dal worker o dall'API e poi:
  1. li decodifica;
  2. applica la policy;
  3. firma e restituisce i byte firmati.

  Dipendenze solo per decodificare e firmare: una libreria EVM e una Solana.
- **Resta senza internet** (aggiornamento di Agents 2): la **simulazione** (cambi di saldo attesi) e la
  **trasmissione** le fa chi ha costruito la transazione, con gli RPC che usa già. Il signer non ha bisogno di uscire
  dalla rete interna. Ogni richiesta ha uno **scopo** (per gli invii `transfer`): il signer decodifica la
  transazione e rifiuta qualunque chiamata diversa da quella che lo scopo ammette.
  - *Come (Agents 2-3):* per gli invii decisi dall'utente costruisce, simula e trasmette il **worker**, che ha già
    le chiavi RPC (come per le ricerche dell'ADR 0016); l'API controlla, chiede la passkey, passa i byte al signer e
    li rimanda al worker. Il signer ha anche un **tetto di fee per rete** (gas limit × max fee per gas, nella coin
    della rete) e firma solo sulle reti di quella tabella: anche un worker compromesso non può bruciare i fondi in
    commissioni.
- L'audit di ogni richiesta lo registra l'API nella stessa operazione.
- **Policy per wallet,** con default per obiettivo, regolabili dall'utente con ri-autenticazione:
  - reti ammesse;
  - contratti e programmi ammessi; per un wallet `airdrops` partono da quelli delle schede che segue;
  - tetto per operazione e per giorno in dollari;
  - niente approval illimitati;
  - **prelievi solo verso indirizzi dell'utente**: i suoi wallet in sola lettura e gli altri wallet gestiti.
    Aggiungere un indirizzo di prelievo nuovo richiede la passkey e diventa attivo dopo **24 ore** (scelta
    dell'utente); toglierlo è immediato.
  - *Come (Agents 2):* una rubrica (`withdrawal_addresses`) in cui l'ora di attivazione la fissa un trigger del
    database, così un'API compromessa non può anticiparla. I wallet in sola lettura entrano nella rubrica da soli,
    con la stessa attesa (quelli che c'erano già prima, subito). Il signer legge la rubrica da sé, con un permesso di
    sola lettura, e riconosce gli altri wallet gestiti dalle chiavi che tiene, non da ciò che scrive l'API.
- **Kill switch** globale e per wallet, dall'app. Ridurre il rischio (bloccare, mettere in pausa, revocare) non
  chiede la passkey; aumentarlo sì.
- **Audit:** ogni richiesta, con intento, esito della policy, simulazione e hash, va nel registro esistente a
  catena (`audit_log`).

### Velocità di esecuzione
Il trading automatico deve essere da bot professionale (richiesta dell'utente). Dai passi con gli invii in poi:
- **percorso caldo senza code:** le operazioni urgenti vanno dal worker al signer con una chiamata interna
  diretta (connessione tenuta aperta); BullMQ resta per ciò che è pianificato;
- **chiavi pronte:** allo sblocco il signer deriva e tiene in memoria le chiavi di firma, così firmare costa
  microsecondi; anche la policy si valuta in memoria;
- **stato di rete già in mano:** connessioni RPC calde e nonce, blockhash recente e fee di priorità aggiornati in
  sottofondo, non letti a ogni operazione;
- **simulazione con un tempo massimo** e invio su canali veloci (es. bundle Jito su Solana, RPC dedicati), scelti
  con misure nel passo degli invii;
- **latenze misurate** per ogni operazione (dall'intento alla conferma), con obiettivi fissati nel piano di quel
  passo. Se il VPS condiviso si rivela il collo di bottiglia, il signer si sposta vicino agli RPC (il compose lo
  permette).

### Chi può averli
- Solo il workspace dell'**operatore** (l'account della piattaforma, ADR 0031), finché non si decide il SaaS. Per gli
  altri utenti l'[ADR 0007](0007-esecuzione-ibrida.md) prevede permessi delegati (session key, agent wallet dei perp
  DEX, Safe con ruoli), che non custodiscono fondi altrui.

### Il recupero non dipende dal database
- Ogni wallet ha la sua copia fuori dall'app **dal primo momento**: quelli creati non si attivano finché l'utente
  non conferma le parole della frase, quelli importati vengono da una frase o una chiave che l'utente ha già.
- Se il VPS o il database si perdono, i fondi si ritrovano importando la frase in MetaMask o Phantom (percorsi
  standard). Si perdono solo i dati dell'app: policy, indirizzi di prelievo, audit, che si ricreano.
- Per questo i backup del database (ADR 0013) **non sono una precondizione** dei wallet gestiti (scelta
  dell'utente). Restano utili per il resto dei dati e si decidono a parte.

### Ordine
1. **Wallet senza invii:** creazione, import, esportazione, sblocco e blocco, lettura dei saldi, pagina dei wallet
   gestiti. Il signer firma ancora niente.
2. **Invii e prelievi** verso gli indirizzi dell'utente, con policy, simulazione, kill switch e conferma con passkey.
3. **Interazioni con i contratti** per obiettivo (es. le azioni delle schede airdrop), costruite dal worker.
4. **Strategie** (Fase 7): prima su carta, poi live con limiti. Qui entra anche il delta neutral sul funding.

Ogni passo ha il suo piano breve da confermare.

## Alternative scartate
- **Dare obiettivi ai wallet in sola lettura:** l'utente li vuole separati; mescolerebbe ciò che l'app osserva con
  ciò che muove.
- **Chiavi cifrate come quelle degli exchange** (sealed box del worker, ADR 0027): basta il worker con la sua chiave
  per aprirle, senza passphrase. Va bene per chiavi di sola lettura, non per chiavi che spostano fondi.
- **Una frase master per tutti i wallet:** esportarne uno li esporrebbe tutti, e un errore di derivazione li
  colpirebbe tutti.
- **Wallet "embedded" di terzi** (MPC, Privy, Turnkey) o **KMS/HSM cloud:** custode esterno, costo, fornitore
  difficile da sostituire (già scartati nell'ADR 0007).
- **Sblocco con passkey** (estensione WebAuthn PRF) al posto della passphrase: elegante, ma non c'è su ogni
  browser e su ogni autenticatore, e legherebbe le chiavi a un solo dispositivo. Da rivalutare.
- **Smart account (Safe) con chiavi di sessione per l'operatore:** solo EVM, mentre il farming di oggi è anche su
  Solana. Resta la strada per il SaaS.
- **Signer in un'altra VPS da subito:** più sicuro, ma un costo in più quando i fondi sono pochi. Il compose lo
  permette cambiando solo la configurazione.

## Conseguenze
- Nuovo servizio (`apps/signer`), un ruolo del database, due tabelle (`managed_wallets`, `managed_keys`) e una rete
  Docker interna. Il signer va tenuto minimo: le dipendenze nuove passano dalla regola dei 7 giorni come le altre.
- Dopo ogni deploy o riavvio le automazioni restano ferme finché l'utente non sblocca. È voluto: chi ruba il disco
  o il database non ha la passphrase.
- La frase salvata dall'utente è l'unico backup delle chiavi: persa quella e perso il database (o la passphrase),
  i fondi sono persi. Per questo la creazione obbliga a salvarla e a confermarla.
- La sicurezza dipende anche dal VPS condiviso: un accesso root al VPS mentre il signer è sbloccato legge la
  memoria, e senza timeout il signer è sbloccato quasi sempre. Il rischio si limita tenendo pochi fondi sui wallet gestiti (brief §1).
- Custodire fondi di altri utenti resta escluso finché non si decide il SaaS.

## Quando rivederla
- Prima di aprire i wallet gestiti ad altri utenti (aspetti legali, permessi delegati, Safe).
- Se i fondi sui wallet gestiti crescono oltre la soglia che l'utente considera "pochi": signer su un'altra
  macchina, chiavi su hardware.
- Quando WebAuthn PRF o gli smart wallet con passkey sono diffusi sui dispositivi dell'utente.
- Se serve un'altra famiglia di chain (Bitcoin, Tron, TON) per un'azione concreta.
