# 0057 — Imperial: un accesso breve nella memoria del motore, denaro mosso solo dal signer

- **Stato:** Proposto il 2026-12-26, in attesa dell'utente.
- **Data:** 2026-12-26
- **Base:** [ADR 0042](0042-esecuzione-di-agents.md) (mandati e tetti) · [ADR 0049](0049-motore-e-api-per-piu-dex.md) (più DEX) ·
  [ADR 0050](0050-conto-pacifica-nel-signer.md) (Pacifica nel signer) · [ADR 0051](0051-ordini-su-pacifica.md) (ordini senza risposta) ·
  [ricerca 12](../research/12-trading-sui-dex-con-airdrop.md#imperial)

## Contesto
Su Hyperliquid e Pacifica ogni ordine è firmato, e il signer li controlla uno per uno. Su Imperial no: si firma un accesso, Imperial
risponde con un codice, e **chi ha il codice può mandare qualsiasi ordine**. Gli ordini li scrive poi Imperial sulla rete, non il wallet.

Il codice non permette di prelevare: depositi e prelievi restano transazioni Solana firmate dal wallet, e il programma di Imperial rifiuta un
prelievo verso un altro wallet (provato in simulazione).

Le prove del 2026-12-26 hanno cambiato due cose che credevamo:
- **l'accesso firmato dal wallet dura 30 giorni**, non 24 ore. Le 24 ore valgono per una seconda chiave, detta delegata, registrata dal wallet;
- **un ordine limite o uno stop si può ritrovare.** Prende il numero successivo di un contatore scritto sulla rete, e da quel numero si
  calcola il suo indirizzo. Riscontrato su 78 ordini su 78 di sei conti pubblici.

## Decisione
### 1. Solo la chiave delegata, mai l'accesso da 30 giorni
- *Enable* crea la chiave delegata nel signer e la registra con una transazione firmata dal wallet. Diventa attiva solo dopo averla riletta
  sulla rete. Serve prima un deposito, che crea il conto su Imperial.
- Il signer firma solo il testo d'accesso della chiave delegata, con l'ora corrente scritta da lui. **Quello del wallet non lo firma mai:**
  così un codice da 30 giorni non può esistere.

### 2. Il codice sta solo nella memoria del motore
- Mai nel database, nei log, in Valkey o nelle risposte dell'API. Le pagine usano le letture pubbliche di Imperial e della rete.
- Si chiede quando serve, si rinnova ogni 12 ore revocando quello vecchio, e si revoca dopo 15 minuti senza posizioni né ordini, con
  *Disable* e allo spegnimento del motore.

### 3. Il signer dà il permesso, ma non può imporlo
Prima di ogni ordine il motore chiede il permesso al signer, che applica mandati, tetti e pausa e lo registra, come sugli altri DEX. Questo
ferma gli errori del motore. **Non ferma chi avesse rubato il codice.**

### 4. Depositi e prelievi li costruiamo noi
- Il nostro adapter scrive le transazioni, senza chiederle al server di Imperial. Il worker le prova sulla rete, il signer le rilegge.
- **Deposito:** un trasferimento di USDC all'indirizzo su Imperial che il signer calcola dal wallet, più la creazione del conto la prima volta.
- **Prelievo:** solo verso il conto USDC dello stesso wallet.
- **Chiave delegata:** solo quella creata dal signer, oppure la sua cancellazione.
- Il wallet paga le commissioni e firma da solo. Tutto il resto è rifiutato.

### 5. Ordini
- Un solo profilo, margine isolato, mercati da un elenco scritto a mano come su Pacifica.
- **Senza risposta non si rimanda mai.**
  - *Limite e stop:* il motore legge il contatore prima dell'invio e poi cerca l'ordine all'indirizzo calcolato.
  - *A mercato:* non usano il contatore. Imperial li esegue entro circa un minuto o li annulla, uno per volta per profilo. Il motore aspetta 90
    secondi e guarda posizioni e scambi. Se resta un dubbio mette in pausa il wallet e avvisa su Telegram.
- **Stop scattato ma non eseguito:** Imperial lo toglie e la posizione resta scoperta. Il motore ascolta l'avviso, chiude a mercato
  e lo dice su Telegram; se non riesce, riprova e avvisa ancora.
- Gli ordini che aprono restano entro 20 USDC finché un ordine vero non è stato ritrovato, come fatto con Pacifica. Il minimo di Imperial è 15.
- Nessun limite al denaro sul conto (scelta dell'utente, che tiene circa 100 dollari per DEX). Restano i tetti del signer.

### 6. In caso di emergenza
Si chiudono le posizioni, si prelevano gli USDC nel wallet e si cancella la chiave delegata. Cancellarla ferma i nuovi accessi. Un codice già
rubato vale ancora fino a 24 ore, ma sul conto non trova più niente.

## Che cosa può fare chi ruba il codice
Per al massimo 24 ore può aprire e chiudere posizioni in perdita, anche fino a consumare il conto, e togliere gli stop. Non può prelevare, né
toccare il resto del wallet o gli altri DEX. **Il danno massimo è il denaro che sta su Imperial.**

Per rubarlo deve entrare nel motore mentre gira. Sugli altri DEX lo stesso ladro resterebbe dentro mandati e tetti del signer: **qui la
protezione è più debole, e si accetta perché la somma è piccola.**

## Alternative
- **Accesso firmato dal wallet.** Niente chiave da registrare, ma un codice rubato varrebbe 30 giorni.
- **Un servizio a parte che tiene il codice e inoltra solo ordini approvati dal signer.** Darebbe la protezione degli altri DEX, ma è un
  servizio esposto a internet in più da costruire e tenere vivo. Per 100 dollari è troppo; è il passo giusto se le somme crescono.
- **Il signer che parla con Imperial.** Avrebbe bisogno di internet: oggi sta su una rete chiusa, e vale di più.
- **Far pagare le commissioni a Imperial.** Il wallet firmerebbe transazioni pagate da altri, con un limite che non conosciamo.

## Conseguenze
- Il deploy del blocco 9-4 riavvia il signer: va sbloccato a mano.
- Se il motore si blocca senza revocare, il codice sparisce con la sua memoria e scade da sé entro 24 ore.
- Con il signer bloccato, un codice già in memoria permette ancora di chiudere.
- Serve un po' di SOL nel wallet per depositare, attivare e prelevare.
- Un guadagno che Imperial non riesce a verificare può restare fermo fino a 8 ore prima del prelievo.
- Limiti e stop: al massimo 50 nuovi all'ora per wallet.

## Verifica
Script in `spikes/execution/src/perp/`: `imperial-account.mjs` (transazioni non firmate, solo simulate) e `imperial-session.mjs` (chiave usa
e getta senza fondi).
- Deposito e prelievo hanno esattamente la forma attesa e passano la simulazione.
- La chiave delegata si registra e si cancella con una transazione nostra, pagata dal wallet, e si rilegge sulla rete.
- La stessa firma d'accesso non vale due volte. Un codice revocato smette di funzionare entro circa un secondo.

**Non verificato:** la durata vera del codice della chiave delegata (24 ore secondo la documentazione); un ordine vero; quanto ci mette a
comparire un ordine a mercato; l'accesso dal VPS; il primo deposito fino in fondo (la creazione del conto passa la simulazione, il
trasferimento è provato su un conto già esistente).

## Quando rivederla
- Se il codice della chiave delegata dura più di 24 ore.
- Se su Imperial si tengono somme molto più alte di qualche centinaio di dollari: prima serve il servizio a parte.
- Se Imperial aggiunge ordini firmati, un limite sull'indirizzo del server o codici con permessi ridotti.
