# 0027 — Custodia delle chiavi API degli exchange

- **Stato:** Accettato
- **Data:** 2026-12-03
- **Base:** [piano della Fase 8a](../piani/fase-8a-exchange.md) · [brief §7](../PROJECT_BRIEF.md) ·
  [ADR 0004](0004-multi-tenancy-rls.md) · [ADR 0006](0006-autenticazione-passkey.md)

## Contesto
Per leggere saldi ed Earn degli exchange (HTX, Binance, Bybit, OKX) servono le chiavi API dell'utente: chiave,
segreto e, per OKX, una passphrase. Sono le credenziali più delicate dell'app: una chiave con permesso di prelievo
basta per svuotare un conto. Il brief chiede envelope encryption con la chiave master fuori dal database, mai nei
log, ri-autenticazione per aggiungerle.

## Decisione
- **Cifratura asimmetrica ("sealed box"):** il worker ha una coppia di chiavi X25519. L'API conosce solo la chiave
  pubblica (`EXCHANGE_SEAL_PUBLIC_KEY`) e cifra le credenziali appena le riceve; solo il worker, con la chiave
  privata (`EXCHANGE_SEAL_PRIVATE_KEY`), le può decifrare quando chiama l'exchange. Un'API compromessa (o un dump
  del database) non legge le chiavi. Le variabili sono passate a ciascun servizio separatamente (compose).
- **Formato:** chiave effimera X25519 per ogni cifratura, HKDF-SHA256 sul segreto condiviso, AES-256-GCM. Il dato
  associato (AAD) è `tenant:account`: un testo cifrato spostato su un'altra riga o un altro workspace non si apre.
  Il testo salvato porta versione e identificativo della chiave del worker, per poterla ruotare.
- **Tabella `exchange_accounts`** del tenant con RLS forzata: exchange, etichetta, ultime 4 cifre della chiave (per
  riconoscerla), credenziali cifrate, permessi letti dall'exchange, stato della verifica.
- **Nell'API:** aggiungere un account richiede la ri-autenticazione con passkey; eliminarlo no (riduce il rischio).
  Le credenziali non tornano mai indietro: l'elenco mostra solo exchange, etichetta, ultime cifre e stato. Nel
  registro delle attività solo exchange ed etichetta. Pacchetto `secrets` con le sole funzioni di cifratura.
- **Permessi (blocco 8a-2):** il worker legge i permessi della chiave appena inserita: con il prelievo è rifiutata
  (e le credenziali cancellate), con il trading resta un avviso; la chiave consigliata è di sola lettura. Accettata,
  l'account riceve il suo wallet (famiglia `cex`, indirizzo `<exchange>-<id>`, rete `cex:<exchange>`, coin
  `cex:<exchange>/token:<SIMBOLO>` con 18 decimali) e il worker ne legge i saldi a ogni giro di snapshot. Togliere
  l'account toglie il wallet, e viceversa.
- **Chiavi del worker:** generate da uno script che le scrive in `.env` senza stamparle; in produzione nel `.env`
  del server. Persa la chiave privata, gli account vanno reinseriti.

## Alternative scartate
- **Una chiave master simmetrica condivisa da API e worker:** più semplice, ma l'API potrebbe decifrare tutto.
- **CCXT e salvataggio "così com'è":** il brief lo vietava già (mai credenziali in chiaro nel database).
- **Passphrase dell'utente per sbloccare (come il signer):** il worker deve leggere i saldi ogni ora anche quando
  l'utente non c'è; per chiavi di sola lettura il costo non vale il beneficio.

## Conseguenze
- Il worker diventa il servizio da proteggere di più (ha la chiave privata); l'API resta fuori.
- Una chiave con prelievo non si può usare in questa fase, nemmeno volendo.

## Quando rivederla
Con gli ordini (Fase 8 vera): allora servono whitelist di prelievo e conferme esplicite, e forse il signer.
