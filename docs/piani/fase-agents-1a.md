# Agents 1a — wallet gestiti senza invii — piano breve

- **Stato:** confermato dall'utente il 2026-12-11, senza i tetti della beta (ADR 0040 aggiornato); **completato il
  2026-12-11** (tutti i blocchi in produzione).
- **Base:** [ADR 0039](../adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md) (custodia),
  [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (sezione Agents, rilascio 1a),
  [ADR 0041](../adr/0041-sblocco-del-signer-della-piattaforma.md) (passphrase della piattaforma, sblocco
  dell'operatore).
- **Obiettivo:** un utente attiva Agents, crea o importa un wallet gestito (EVM + Solana), salva e conferma la frase,
  la riesporta con la passkey. L'operatore sceglie la passphrase della piattaforma, sblocca e blocca il signer. **Il
  signer non firma ancora niente.** Saldi, totale e gruppo nella home sono il rilascio 1b.

## Scelte tecniche
- **Crittografia senza dipendenze nuove nel lockfile:**
  - Argon2id da `node:crypto` (nativo in Node 24), parametri robusti (es. 256 MiB, 3 passate): circa un secondo,
    una volta sola allo sblocco;
  - XChaCha20-Poly1305 da `@noble/ciphers`; BIP-39 e BIP-32 da `@scure/bip39` e `@scure/bip32`; secp256k1,
    ed25519 e keccak da `@noble/curves` e `@noble/hashes`; base58 da `@scure/base`. Sono già nel lockfile (via
    viem e il pacchetto `solana`), della stessa famiglia, senza dipendenze proprie e oltre i 7 giorni.
- **Il codice delle chiavi sta solo in `apps/signer`** (cartelle `keys/` pure e testabili da sole, `vault/`, `http/`,
  `db/`): nessun altro servizio lo importa, così API e worker non possono derivare né aprire chiavi.
- **In memoria nel 1a c'è solo la KEK:** le DEK si aprono a ogni richiesta (creazione, conferma, esportazione). Le
  chiavi di firma pronte in memoria (sezione "Velocità" dell'ADR 0039) arrivano con gli invii.
- **Wallet in attesa:** dopo la creazione il wallet è `pending` finché l'utente non conferma due parole a caso.
  Gli indirizzi si mostrano **solo dopo la conferma**, così nessuno ci manda fondi prima che la frase sia salvata.
  Un wallet non confermato entro 30 minuti si scarta (chiavi cancellate).
- **Signer raggiungibile solo dall'API** (il worker si aggiunge con gli invii): rete Docker `internal` con signer,
  API e Postgres; nessuna porta; filesystem in sola lettura; token condiviso confrontato a tempo costante.

## Cosa prendiamo da CRYPTO MANAGER
Progetto precedente dell'utente (piattaforma custodial di depositi, NestJS + TypeORM, cartella sul desktop), letto
il 2026-12-11 senza aprire i file con segreti. **Non si importa niente:** si riscrive pulito con le regole di qui,
come per `spikes/`. Là alcuni swap on-chain sono stati eseguiti davvero, ma pochi e non a fondo (la roadmap di quel
progetto li dava ancora da fare): è una buona base, da collaudare di nuovo qui.
- **Per il 1a:**
  - derivazione EVM con le stesse librerie scelte qui (`@scure/bip32`, `@noble/curves`, keccak), con i vettori di
    prova della frase pubblica "abandon … about";
  - passphrase normalizzata NFKC, stesso errore per passphrase sbagliata e testo alterato, chiavi azzerate con
    `fill(0)` dopo l'uso, tentativi di sblocco limitati.
- **Per gli invii (passo 2):** richieste al signer **con uno scopo** (prelievo, approve, swap): il signer ricava da
  sé o verifica la destinazione, decodifica il calldata ERC-20 e rifiuta ogni chiamata che non sia `transfer`;
  `approve` solo verso router ammessi. È la forma concreta della policy dell'ADR 0039.
- **Per gli swap e i bridge (passo 3):**
  - la porta dei percorsi: preventivo con importo netto in arrivo, minimo garantito, commissioni separate, tempo
    stimato, scadenza, custodia (`onchain` / `custodial`); poi le transazioni da firmare;
  - scelta pura e deterministica (netto più alto, poi tempo, poi non custodial), con la classifica intera per
    ripiegare sul secondo quando il primo non è eseguibile;
  - lezioni: preventivo rifatto al momento dell'esecuzione con il minimo garantito; Uniswap chiede spesso una firma
    Permit2 (EIP-712); i fornitori indicano la coin nativa in modi diversi (indirizzo zero o `0xEeee…`); preventivi
    validi circa 60 secondi;
  - fornitori già studiati: Relay (swap e bridge, senza chiave, restituisce transazioni pronte), 1inch, Uniswap;
    FixedFloat è custodial e resta fuori. Su Solana non c'è niente: servirà Jupiter.
  - da non copiare: commissioni convertite con `Number` (qui vale l'ADR 0003).
- Fuori: contabilità a partita doppia, depositi, fiat, login OTP/SIWE, cicli mensili.

## Blocchi
1. **1a-1 — Chiavi (solo logica, `apps/signer/src/keys`).** *Fatto il 2026-12-11*: i vettori pubblici (BIP-39 "abandon … about",
   Hardhat, EIP-55, SLIP-0010) danno gli indirizzi attesi di MetaMask e Phantom; Argon2id da `node:crypto` costa circa
   0,7 s con i parametri di produzione sul PC.
   - Frase di 24 parole dal generatore crittografico; derivazione EVM `m/44'/60'/0'/0/0` (indirizzo EIP-55) e Solana
     `m/44'/501'/0'/0'` (SLIP-0010, come Phantom).
   - Import: frase BIP-39 (12 o 24 parole, checksum verificato) o chiave singola (EVM esadecimale; Solana base58 a
     64 byte come la esporta Phantom, o l'array JSON di `solana-keygen`). Una chiave singola dà una sola famiglia.
   - Envelope: DEK casuale per wallet, XChaCha20-Poly1305 con AAD `tenant:wallet`; KEK da Argon2id; testo di
     controllo per riconoscere una passphrase sbagliata; ricifratura delle DEK al cambio di passphrase.
   - Test: vettori noti (frasi di prova pubbliche con gli indirizzi che danno MetaMask e Phantom), AAD spostato,
     testo alterato, passphrase sbagliata.
2. **1a-2 — Database.** *Fatto il 2026-12-11* (migrazioni 0095–0096): `defigents_signer` ha permessi diretti
   solo sulle sue due tabelle (niente funzioni `SECURITY DEFINER`: il ruolo è già dedicato); la chiave segue il
   wallet con una chiave esterna `(tenant, wallet)`, così non può finire sotto un altro workspace e si cancella con
   il wallet; il cambio di passphrase ricifra tutte le DEK in una transazione con la tabella bloccata in scrittura.
   - `managed_wallets` (tenant, RLS forzata): nome, obiettivo (`trading`, `airdrops`, `arbitrage`, `funding`,
     `other`), origine (`created` / `imported`), stato (`pending`, `active`; `paused` e `retired` arrivano con gli
     invii), indirizzi pubblici per famiglia, ultima esportazione.
   - `managed_keys` (tenant, RLS forzata): DEK cifrata e segreto cifrato per wallet. `defigents_app` **nessun
     permesso**; legge e scrive solo il ruolo nuovo `defigents_signer` (login con password propria, policy per
     quel solo ruolo).
   - `signer_platform` (globale, una riga): salt, parametri Argon2id, testo di controllo. Solo `defigents_signer`.
   - Attivazione di Agents per workspace (data e versione dell'avviso accettato).
   - `pnpm db:setup-app-role` abilita anche il login di `defigents_signer`; test guardia aggiornati (l'app non
     legge `managed_keys` né `signer_platform`).
3. **1a-3 — Servizio signer.** *Fatto il 2026-12-11.* Rispetto al piano:
   - il signer **non importa nessun pacchetto del workspace** (né `core` né `db`: base d'errore e query SQL sue),
     così la sua immagine cambia solo con il suo codice; il deploy confronta l'hash del contenuto (riproducibile,
     provato con due build senza cache) e lascia girare il signer se è uguale;
   - i segreti nuovi (`SIGNER_DB_PASSWORD`, `SIGNER_API_TOKEN`) li genera `deploy/lib.sh` sul VPS se mancano;
   - `managed_keys` ha chiave primaria `(tenant, wallet)` e un wallet `pending` può esistere senza indirizzi
     (migrazione 0097): la riga serve prima che il signer derivi la chiave;
   - cinque passphrase sbagliate in 15 minuti sospendono lo sblocco; gli errori imprevisti finiscono nel log solo
     come classe e codice.
   - `node:http` + Zod, niente framework. Stato `uninitialized` / `locked` / `unlocked`.
   - Endpoint interni: stato; inizializza, sblocca, blocca, cambia passphrase; crea, conferma, scarta, importa,
     esporta un wallet. Ogni richiesta porta il tenant, verificato contro la riga della chiave e l'AAD.
   - Corpo delle richieste e risposte mai nei log (funzione di redazione); buffer delle chiavi azzerati dopo l'uso
     dove JavaScript lo permette.
   - Docker: target `signer` con le sole dipendenze del signer; immagine etichettata con l'ultimo commit che tocca
     i suoi file, così il deploy ricrea il container **solo quando cambia il signer** (ADR 0041). Compose con rete
     interna, `read_only`, limiti di CPU e memoria. Variabili nuove `SIGNER_DB_PASSWORD` e `SIGNER_API_TOKEN` in
     `make-prod-env.mjs`.
4. **1a-4 — API e contratto.** *Fatto il 2026-12-11.* Rispetto al piano:
   - i wallet in attesa scaduti si scartano quando si legge l'elenco o si tenta la conferma, senza un job del
     worker: la chiave di un wallet mai mostrato e mai finanziato resta cifrata finché qualcuno apre l'elenco;
   - la conferma delle parole e la rinomina non chiedono la passkey (scrivere 24 parole può durare più dei 5 minuti
     della ri-autenticazione); scartare un wallet in attesa nemmeno, perché riduce il rischio;
   - gli eventi del signer vanno nell'audit dei workspace di cui l'operatore è proprietario, con in più
     `signer.unlock_failed`; le rotte della passphrase hanno un limite di 10 richieste al minuto oltre a quello
     del signer;
   - migrazione 0098: `defigents_app` può aggiornare l'attivazione (accettazione di una versione nuova dell'avviso);
   - senza `SIGNER_URL` (sviluppo) Agents mostra il signer come non disponibile e il resto dell'API funziona;
   - il client è provato anche contro il vero server del signer (stati, errori tipizzati, vettore "abandon …
     about"), oltre che con un signer finto nei test d'integrazione.
   - `/agents`: stato (attivato? signer sbloccato?), attivazione con avviso; wallet: elenco, crea, conferma,
     scarta, importa, esporta, rinomina, cambia obiettivo. Crea, importa, esporta e cambia obiettivo chiedono
     `requireRecentReauth`. Nessun tetto al numero di wallet (scelta dell'utente: niente tetti della beta, ADR 0040
     aggiornato).
   - Operatore: inizializza, sblocca (passkey + passphrase), blocca (senza passkey), cambia passphrase.
   - Client del signer con timeout ed errori tipizzati (`signer_locked`, `signer_unavailable`, `invalid_secret`…).
     Frase e chiavi mai nei log, mai salvate, risposte con `Cache-Control: no-store`.
   - Audit: `agents.enabled`, `managed_wallet.created|imported|confirmed|discarded|exported|renamed|goal_changed`;
     per l'operatore `signer.initialized|unlocked|locked|passphrase_changed`.
5. **1a-5 — Web.** *Fatto il 2026-12-11.* Rispetto al piano:
   - Agents sta nella barra al secondo posto, dove c'era Activity; `/activity` evidenzia Portfolio;
   - un wallet in attesa si può confermare anche dopo aver chiuso la finestra (due posizioni nuove a caso), se la
     frase è stata scritta; chiudere a metà creazione chiede conferma, perché la frase non si rivede;
   - la frase esportata resta sfocata finché non la si tocca e sparisce alla chiusura; nessuna risposta con frasi o
     chiavi passa dalla cache delle pagine;
   - il riquadro del signer sta in cima alla pagina Admin;
   - screenshot a 390 px e su desktop con l'API simulata nel browser (avvio, panoramica, elenco, pausa, frase,
     conferma, esportazione, riquadro dell'operatore). Il percorso con un signer vero si prova dopo il deploy.
   - Navbar: **Agents** al posto di Activity; `/activity` resta aperta dalla home e dalla coin ed evidenzia
     Portfolio.
   - Agents, primo accesso: presentazione, avviso (custodia dell'operatore, frase come unico backup, beta
     gratuita), attivazione, primo wallet.
   - Schede **Overview** (stato della piattaforma, "Paused by the platform" se il signer è bloccato, numero di
     wallet per obiettivo) e **Wallets** (elenco; creazione con frase mostrata una volta e conferma di due parole;
     importazione; esportazione con rivelazione a tocco; rinomina e obiettivo). Security, Bots e Log non si
     mostrano finché non servono.
   - Pagina operatore: riquadro del signer (prima passphrase, sblocca, blocca, cambia passphrase).
   - Controllo a 390 px e su desktop con gli screenshot.
6. **1a-6 — Deploy e documenti.** *Fatto il 2026-12-11.* I log dei deploy confermano segreti generati sul VPS,
   login di `defigents_signer` abilitato e signer lasciato acceso nei due deploy successivi (hash uguale). Su
   richiesta dell'utente la frase si può anche copiare (in ordine su una riga, come la accettano MetaMask e Phantom;
   appunti svuotati dopo un minuto se la pagina ha ancora il focus) e scaricare in un file di testo numerato, con
   l'avvertenza che entrambi lasciano una copia fuori dall'app. Sempre su richiesta, un wallet attivo (creato o
   importato) si può **eliminare**: passkey e nome riscritto, perché la piattaforma ne dimentica la chiave e gli
   eventuali fondi restano raggiungibili solo con la frase o la chiave salvate altrove (audit
   `managed_wallet.deleted`). Resta all'utente la prima passphrase e la prova con
   un wallet vero. README, STATO, `docs/deploy.md` (variabili nuove, primo sblocco), deploy in
   produzione; la prima passphrase della piattaforma la sceglie l'utente dalla pagina operatore.

Un commit e un push per blocco, `pnpm check` verde a ogni blocco.

## Rimandato
- **"Pause all" per gli utenti** e pausa o ritiro dei wallet: nel 1a non c'è niente da fermare; arrivano con gli
  invii, dove bloccano davvero le firme.
- Saldi, totale nell'Overview e gruppo nella home: rilascio 1b.
- Avvisi Telegram del signer bloccato: fase degli avvisi.

## Cosa non si potrà verificare
- Che la frase esportata si apra davvero in MetaMask e Phantom lo provano i vettori noti; la prova a mano con le
  app vere la fa l'utente con un wallet di prova.
- Il comportamento del signer con un utente reale diverso dall'operatore, finché nessun altro lo usa.
