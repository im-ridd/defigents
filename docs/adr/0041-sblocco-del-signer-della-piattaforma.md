# 0041 — Sblocco del signer da parte della piattaforma

- **Stato:** Accettato (2026-12-11, scelta dell'utente)
- **Data:** 2026-12-11
- **Base:** [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (custodia delle chiavi) ·
  [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (Agents per tutti) ·
  [ADR 0031](0031-pagina-operatore.md) (pagina operatore) · [ADR 0006](0006-autenticazione-passkey.md) (passkey)
- **Sostituisce:** nell'ADR 0039 la passphrase dell'utente e lo sblocco da parte dell'utente (sezione "Cifratura e
  sblocco") e la passphrase nell'esportazione; nell'ADR 0040 la passphrase per utente, il passo della passphrase
  nel primo accesso, lo sblocco nell'Overview e la passphrase in Security. Il resto dei due ADR resta valido.

## Contesto
Con l'ADR 0040 i wallet gestiti sono per tutti gli utenti e i bot girano giorno e notte. Con una passphrase per
utente, dopo ogni riavvio del signer (riavvio del VPS, codice nuovo del signer, crash) **ogni utente** deve tornare
a sbloccare, e fino ad allora i suoi bot restano fermi: con molti utenti vuol dire bot fermi per ore.

La passphrase per utente proteggeva le chiavi dall'operatore solo a riposo: mentre il signer è sbloccato (quasi
sempre, ADR 0039) chi ha l'accesso root al VPS le legge comunque. Il servizio è di fatto custodito dall'operatore.

## Decisione
- **Una passphrase della piattaforma**, scelta dall'operatore, al posto di quelle degli utenti:
  - da questa passphrase si ricava con Argon2id (parametri robusti, salt della piattaforma) la chiave della
    piattaforma (KEK);
  - la KEK cifra la chiave dati (DEK) di ogni wallet; il resto dell'envelope dell'ADR 0039 non cambia
    (XChaCha20-Poly1305, AAD `tenant:wallet`);
  - salt, parametri e un testo di controllo (per riconoscere una passphrase sbagliata) stanno in una tabella globale
    che legge solo il ruolo `defigents_signer`;
  - la passphrase non si salva mai; l'operatore la tiene nel suo password manager.
- **Lo sblocca solo l'operatore,** dalla pagina operatore, con passkey (`requireRecentReauth`) e passphrase. Uno
  sblocco apre i wallet di tutti gli utenti. Il signer resta sbloccato finché l'operatore non lo blocca o il signer
  non riparte (ADR 0039).
- **Primo avvio:** la pagina operatore chiede di scegliere la passphrase della piattaforma prima che chiunque possa
  creare un wallet gestito.
- **Dopo un riavvio** il signer è bloccato: i bot di tutti si fermano, l'Overview di Agents lo dice a ogni utente
  ("Paused by the platform"), la pagina operatore mostra il pulsante di sblocco e l'operatore riceve un avviso
  (Telegram, quando ci saranno gli avvisi).
- **Riavvii rari:** il deploy ricrea il container del signer solo quando cambia la sua immagine (codice del signer o
  sue dipendenze), non a ogni push.
- **Gli utenti** non hanno passphrase:
  - creare, importare ed esportare chiede la loro **passkey** (ri-autenticazione) e il signer sbloccato;
  - al posto dello sblocco hanno **"Pause all"**: ferma i loro bot e le firme dei loro wallet; non chiede la passkey
    perché riduce il rischio, riprendere sì (ADR 0039, kill switch);
  - la creazione obbliga ancora a salvare e confermare la frase: resta il loro unico backup indipendente.
- **Blocco globale:** l'operatore può bloccare il signer per tutti (kill switch della piattaforma) senza passkey.
- **Cambio della passphrase della piattaforma:** con il signer sbloccato, passkey e passphrase vecchia; ricifra
  tutte le DEK con la KEK nuova.

## Alternative scartate
- **Passphrase per utente** (ADR 0039): sblocco di ogni utente dopo ogni riavvio, bot fermi; la protezione
  dall'operatore valeva solo a riposo.
- **Sblocco automatico con una chiave salvata sul server** (come le chiavi degli exchange, ADR 0027): nessun
  intervento dopo un riavvio, ma chi ruba disco o database avrebbe tutte le chiavi.
- **Entrambe le cose a scelta dell'utente** (passphrase propria o sblocco della piattaforma): due percorsi da
  costruire e testare per un vantaggio che vale solo a riposo.
- **Chiave pubblica della piattaforma per cifrare anche a signer bloccato:** permetterebbe di creare wallet mentre
  il signer è bloccato, ma il signer è sbloccato quasi sempre; complessità in più senza un bisogno.

## Conseguenze
- Dopo un riavvio basta uno sblocco, dell'operatore, per far ripartire tutti i bot.
- Primo accesso degli utenti più semplice: niente passphrase da scegliere e da ricordare.
- **La custodia è dichiaratamente dell'operatore:** l'avviso del primo accesso lo dice chiaro. Le condizioni legali
  dell'ADR 0040 (gratis, parere legale prima di aprire fuori dalla cerchia o di far pagare) restano.
- **Persa la passphrase della piattaforma**, nessun wallet gestito si apre più nell'app: ogni utente recupera i fondi
  importando la sua frase in MetaMask o Phantom. La passphrase va tenuta nel password manager dell'operatore.
- L'operatore diventa un punto unico: se è irraggiungibile dopo un riavvio, i bot restano fermi finché non sblocca.

## Quando rivederla
- Se l'operatore non riesce a sbloccare abbastanza in fretta dopo i riavvii (si valuta un secondo operatore con la
  sua passphrase che apre la stessa KEK).
- Prima di aprire Agents fuori dalla cerchia dell'operatore o di farlo pagare, insieme al parere legale.
- Con il signer su una macchina dedicata o su hardware (HSM, enclave), che può tenere la KEK in modo diverso.
