# 0055 — Avvisi Telegram su tutto quello che succede

- **Stato:** Accettato il 2026-12-26 (richiesta dell'utente: "bisogna avvisare sempre quando succede qualcosa").
- **Data:** 2026-12-26
- **Base:** estende l'[ADR 0043](0043-avvisi-telegram.md) (coda degli avvisi, bot, categorie) ·
  [ADR 0042](0042-esecuzione-di-agents.md) (motore) · [ADR 0051](0051-ordini-su-pacifica.md) e
  [0053](0053-ordini-in-attesa-a-un-altro-prezzo.md) (ordini) · [ADR 0052](0052-wallet-di-agents-dal-vivo.md) (versamenti e prelievi) ·
  [ADR 0044](0044-strategie-e-bot.md) (bot) · [ADR 0045](0045-funding-fra-piattaforme.md), [0047](0047-piano-punti.md) e
  [0048](0048-funding-fra-monete.md) (prove del Lab)

## Contesto
Finora un ordine si annunciava quando veniva inserito, e poi più nulla: né la posizione aperta, né lo stop che la chiudeva, né un
prelievo arrivato. Dei bot simulati e delle prove del Lab non si sapeva niente senza aprire l'app. Chi usa Agents deve poter sapere dal
telefono cosa hanno fatto i suoi wallet, anche con l'app chiusa.

## Decisione
**Si avvisa quando il fatto è salvato, e lo fa chi lo salva**, nella stessa transazione (regola dell'ADR 0043). Nessun controllo nuovo e
nessuna chiamata in più ai fornitori.

| Cosa | Quando arriva | Chi lo dice |
|---|---|---|
| Ordine inserito o spostato, con prezzo, leva, stop e take profit; stop e take profit messi, spostati o tolti | subito | API |
| Posizione aperta, aumentata, ridotta, chiusa (con il risultato, commissioni e funding compresi) o girata, a mano o da un bot live | quando gli scambi sono letti | motore |
| Ordine finito senza riempirsi: rifiutato, annullato, scaduto; uno swap annullato | subito | motore |
| Versamento accreditato dal DEX, prelievo arrivato nel wallet, o in ritardo | quando si vede dall'altra parte | worker |
| Fondi ricevuti da fuori, o usciti con una transazione che l'app non ha mandato | quando lo storico li legge, di solito entro un'ora | worker |
| Bot simulato: posizione aperta o chiusa, bloccato, fermato, in errore, strategia ritirata | alla chiusura della candela | motore |
| Prove del Lab: un messaggio per ogni passo in cui hanno operato | ogni ora, se è successo qualcosa | worker |

**Un messaggio per fatto, non per scambio.** Un ordine riempito in venti pezzi dà un messaggio solo, quando è finito; se resta in attesa
riempito a metà, si dice al primo pezzo. Più avvisi della stessa transazione partono nell'ordine in cui le cose sono successe.

**Il risultato è quello della pagina delle posizioni chiuse**: stesso calcolo, in `core`. Due numeri diversi per lo stesso trade
farebbero dubitare di entrambi.

**Categoria nuova `paper`** ("Simulated bots and trials"), che si spegne da sola: lì non si muovono soldi, e chi vuole solo i fatti veri
deve poterlo dire. Le prove del Lab arrivano solo all'account della piattaforma, che è l'unico a vederle.

**Un avviso che non si riesce a scrivere non annulla mai il fatto.** Nel motore e nello storico dei wallet si scrive in un punto di
salvataggio: se fallisce, lo scambio resta salvato e l'errore va nei log.

**Fondi entrati e usciti: solo quelli che contano.** Token con un prezzo, non segnati come spam, da 50 centesimi in su, delle ultime 24
ore e successivi alla creazione del wallet. I truffatori mandano spesso token finti con il nome di USDC: provata sui dati di produzione,
la regola li lascia fuori e annuncia solo i versamenti veri.

**Cosa non si dice**, perché è rumore o è già detto da un altro messaggio:
- gli stop che spariscono perché la posizione è già chiusa;
- avvio e stop di un bot simulato fatti dall'utente, e gli ingressi che non hanno trovato il loro prezzo (restano nel registro del bot);
- gli ingressi in attesa che un bot live toglie da solo per rimetterli altrove;
- gli spostamenti di margine simulati delle prove; un passo in cui una prova non ha potuto operare si dice al massimo una volta al giorno.

## Alternative
- **Un servizio che controlla posizioni e saldi e avvisa delle differenze.** Un pezzo in più, più chiamate ai fornitori, e saprebbe solo
  che qualcosa è cambiato, non perché.
- **Un avviso per ogni scambio.** Venti messaggi per un ordine solo: l'utente spegnerebbe tutto.
- **Un interruttore per ogni tipo di avviso.** Tante scelte per una pagina che oggi ne ha due. Si aggiunge se qualcuno lo chiede.
- **Tenere i bot simulati fuori da Telegram**, come fino a ieri. L'utente ha chiesto il contrario, e le prove servono a decidere su soldi veri.

## Conseguenze
- Due migrazioni: la categoria nuova nei controlli delle tabelle e nelle funzioni (0154, 0155). Il signer non cambia.
- I messaggi sono di più. Dai registri del 23-26 dicembre, gli otto bot simulati e le prove di oggi ne darebbero da uno a una decina al
  giorno; si aggiungono quelli delle operazioni a mano, circa due per ogni posizione aperta e chiusa oltre all'ordine.
- I fatti restano nomi e importi, mai indirizzi, chiavi o numeri di transazione (ADR 0043).
- I wallet seguiti solo in lettura non avvisano: i loro movimenti si vedono nell'app.
- Gli avvisi scritti dalla versione di prima e ancora in coda si leggono lo stesso.

## Quando rivederla
- Se i messaggi diventano troppi: un riassunto al giorno per bot simulati e prove, o un interruttore per tipo.
- Quando un altro utente usa Agents con più bot: rivedere la frequenza con lui.
- Se serve sapere entro pochi secondi dei fondi ricevuti: oggi li vede lo storico, che si legge dopo un cambio di saldo.
