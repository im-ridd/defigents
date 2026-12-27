# 0057 — Imperial: un accesso breve nella memoria del motore, denaro mosso solo dal signer

- **Stato:** Accettato dall'utente il 2026-12-26. Sviluppato lo stesso giorno (blocco 9-4), con le precisazioni qui sotto.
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
- Si chiede quando parte un ordine: il permesso del signer per quell'ordine contiene la firma d'accesso. Si revoca dopo 15 minuti senza
  ordini, anche con posizioni aperte, dopo 12 ore al massimo e allo spegnimento del motore. L'ordine seguente ne chiede uno nuovo.
- *Disable* cancella la chiave delegata con una transazione del wallet. Si può fare solo senza posizioni né ordini aperti. Dal 2026-12-27 il
  pulsante non c'è più nell'app (l'utente: come sugli altri DEX); resta la chiamata dell'API, per le emergenze.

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
- **Una posizione si apre con uno o più ordini e si chiude tutta o in parte** (dal 2026-12-27, vedi sotto "Aggiunte e chiusure in parte").
  Fino a quel giorno un solo ordine la apriva e uno solo la chiudeva. Restano fuori le chiusure a limite e il *post-only*, che Imperial non ha.
- **Senza risposta non si rimanda mai.**
  - *Limite e stop:* si cercano nello storico di Imperial per mercato, lato, prezzo e ora d'invio. Il contatore sulla rete non è servito.
  - *A mercato:* Imperial li esegue entro circa un minuto o li annulla. Il motore li cerca fra gli scambi, senza contare quelli di stop e limiti.
  - Due ordini possono essere uguali: si scartano quelli che si sanno già di un altro nostro ordine. E finché un'apertura non ha risposta,
    sullo stesso mercato non ne parte un'altra.
  - Se dopo un minuto e mezzo un ordine non si trova, il motore mette in pausa il wallet e avvisa su Telegram.
- **Quantità a mercato in dollari** (2026-12-26, dai primi ordini veri rifiutati): la documentazione dice che si può indicare la quantità in
  monete, ma Imperial risponde "not available yet". L'ordine parte in dollari al prezzo del momento e Imperial li trasforma in monete.
  Possono uscirne pochi lotti in più o in meno: fino al 10% di differenza l'ordine vale come eseguito e la posizione si può chiudere.
- **Chiusure e stop su una posizione aperta** (2026-12-26, dalla prima posizione vera): vogliono il valore della posizione all'apertura,
  accanto a "chiudi il 100%". La documentazione dice che basta la percentuale, ma senza il valore Imperial rifiuta. A mercato si manda
  anche il margine, come fa il suo sito. Stop e take profit mandati insieme all'entrata non ne hanno bisogno.
- **Stop scattato ma non eseguito:** Imperial lo toglie e la posizione resta scoperta. Se il prezzo ha passato lo stop e 45 secondi dopo la
  posizione è ancora aperta, il motore chiude a mercato e lo dice su Telegram; se non riesce, riprova e avvisa ancora.
- **Trailing stop:** lo tiene il motore, come sugli altri DEX. Si sposta al massimo ogni 90 secondi, per restare nei 50 ordini all'ora.
  Dall'[ADR 0058](0058-trailing-della-piattaforma.md) quello dell'utente è il trailing di Imperial.
- Gli ordini che aprono sono rimasti entro 20 USDC fino al 2026-12-27, quando tutti quelli veri erano stati ritrovati (5 eseguiti, 9
  cancellati, 9 rifiutati, nessuno perso). Ora vale il tetto della piattaforma, 500. Il minimo di Imperial è 15. Un invio rimasto senza
  risposta non è ancora capitato: in quel caso il wallet continua a fermarsi.
- Nessun limite al denaro sul conto (scelta dell'utente, che tiene circa 100 dollari per DEX). Restano i tetti del signer.

**Aggiunte e chiusure in parte** (2026-12-27, chieste dall'utente). La forma viene dalla documentazione e dagli ordini di conti pubblici:
- **Aggiungere:** l'ordine porta il suo margine e la sua leva, che si sommano a quelli della posizione (28 ordini letti su 28). Non esiste
  una leva sola per mercato come sugli altri DEX.
- **Un ordine contro la posizione** non la riduce: ne aprirebbe una seconda accanto. L'app e il motore lo rifiutano.
- **Chiudere una parte a mercato:** la quota della posizione (`closeBps`), con il valore e il margine di quella parte.
- **Stop, take profit e trailing per una parte:** solo i dollari contati al prezzo d'ingresso, che restano le stesse monete (5 casi letti su
  5). La quota no: Imperial la calcola quando l'ordine scatta, e dopo un primo take profit il secondo chiuderebbe meno del dovuto.
- **Per tutta la posizione** resta "chiudi il 100%", già provato: chiude anche quello che si aggiunge dopo (38 casi letti). L'app lo dice nel
  modulo d'ordine. Se poi lo si sposta a un altro prezzo, tiene la quantità di prima.
- **Uscite mandate con un ordine che aggiunge:** valgono solo per le monete di quell'ordine.
- La guardia della liquidazione riduce della quota scelta, come altrove. Il signer non cambia: giudicava già la quantità.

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
- Con il signer bloccato non parte niente, nemmeno le chiusure: ogni ordine chiede il suo permesso. Gli stop già su Imperial restano.
- Serve un po' di SOL nel wallet per depositare, attivare e prelevare.
- Un guadagno che Imperial non riesce a verificare può restare fermo fino a 8 ore prima del prelievo.
- Limiti e stop: al massimo 50 nuovi all'ora per wallet.
- Se il motore riparte proprio fra lo scatto di uno stop e la sua chiusura, e Imperial ha già tolto lo stop, la chiusura automatica non
  parte. Resta il messaggio Telegram che dice che lo stop è finito.
- Niente bot su Imperial per ora.

## Verifica
Script in `spikes/execution/src/perp/`: `imperial-account.mjs` (transazioni non firmate, solo simulate) e `imperial-session.mjs` (chiave usa
e getta senza fondi).
- Deposito e prelievo hanno esattamente la forma attesa e passano la simulazione.
- La chiave delegata si registra e si cancella con una transazione nostra, pagata dal wallet, e si rilegge sulla rete.
- **Primo deposito** (`imperial-first-deposit.mjs`): la creazione del conto vuole un numero che cambia da wallet a wallet. Il primo
  esemplare letto faceva sembrare fisso quel numero; corretto prima di usarlo con soldi veri. Le transazioni dell'app, rilette dal signer,
  passano la simulazione: primo deposito su quattro wallet pubblici senza conto, prelievo, chiave registrata e cancellata.
- La stessa firma d'accesso non vale due volte. Un codice revocato smette di funzionare entro circa un secondo.

**Non verificato (2026-12-27):** una nostra chiusura in parte, un'uscita per una parte e un ordine che aggiunge, con ordini veri.

**Non verificato:** la durata vera del codice della chiave delegata (24 ore secondo la documentazione); un ordine vero; quanto ci mette a
comparire un ordine a mercato; l'accesso dal VPS; se Imperial toglie da sé stop e take profit quando la posizione si chiude (se non lo fa,
li toglie il motore).

## Quando rivederla
- Se il codice della chiave delegata dura più di 24 ore.
- Se su Imperial si tengono somme molto più alte di qualche centinaio di dollari: prima serve il servizio a parte.
- Se Imperial aggiunge ordini firmati, un limite sull'indirizzo del server o codici con permessi ridotti.
