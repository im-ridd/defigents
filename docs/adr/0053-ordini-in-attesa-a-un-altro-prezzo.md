# 0053 — Ordini in attesa a un altro prezzo, stop e take profit in parti

- **Stato:** Proposto il 2026-12-25; accettato con il via dell'utente al deploy della 8-4d.
- **Data:** 2026-12-25
- **Base:** [ADR 0042](0042-esecuzione-di-agents.md) (motore, un ordine è scritto prima di partire) ·
  [ADR 0051](0051-ordini-su-pacifica.md) (Pacifica) · [piano Agents 8](../piani/fase-agents-8.md), blocco 8-4d

## Contesto
Dopo i primi ordini veri l'utente ha chiesto di aprire e gestire le posizioni come sui DEX: scegliere quanta parte della posizione chiude
uno stop o un take profit, e spostare un ordine che aspetta. Fino a qui lo stop era uno solo e chiudeva tutto; per spostare un ordine si
doveva cancellarlo e rifarlo a mano. Fra le due mosse la posizione restava senza stop.

I DEX hanno un comando per modificare un ordine, diverso per ognuno, e il signer oggi non lo firma.

## Decisione
**Spostare vuol dire sostituire.** Un ordine nuovo prende il posto del vecchio, e il database lo ricorda (`trade_orders.replaces`). Il
signer non cambia: firma un ordine e una cancellazione, come già fa.

- **Uno stop va messo prima di togliere il vecchio.** Il motore manda il nuovo e, quando lo vede sul DEX, cancella quello di prima. Se il
  nuovo è rifiutato, il vecchio resta. Per un momento ci sono tutti e due: chiudono soltanto, quindi non possono aprire niente.
- **Tutto il resto aspetta che il vecchio sia finito** (limiti di ingresso, take profit, chiusure a un prezzo): con due ordini insieme si
  comprerebbe o venderebbe due volte. La cancellazione è chiesta nella stessa scrittura che crea il nuovo.
- **Se il vecchio si esegue nel frattempo, anche in parte, il nuovo non parte** ("the order it replaces filled first").
- **Un limite di ingresso apre una posizione:** chiede la passkey e un'autorizzazione nuova, usa e getta, e conta di nuovo nel tetto
  giornaliero di 2.000 USDC. I suoi stop e take profit vanno con lui. Se una parte si è già eseguita non si sposta: si cancella il resto.
- **Uno stop, un take profit o una chiusura riducono soltanto:** nessuna passkey, anche con il wallet in pausa. Il nuovo ordine chiude ciò
  che restava al vecchio, mai più della posizione di quel momento.
- **Non si spostano a mano:** gli ordini dei bot e della protezione, le uscite che il motore tiene da solo (trailing, pareggio, orario),
  gli stop di un ingresso non ancora eseguito (seguono l'ingresso).

**Stop e take profit in parti.** Fino a quattro per tipo, ognuno con prezzo e percentuale intera; insieme al massimo il 100%.

- Se gli stop di un ordine nuovo chiudono tutto, **quello che scatta per ultimo parte insieme all'ingresso e vale per tutta la
  posizione**. Gli altri partono appena l'ingresso si esegue. Così la posizione non è mai senza stop, e l'ultimo chiude ciò che gli altri
  hanno lasciato.
- Se insieme chiudono meno del 100%, partono dopo l'esecuzione e l'app avvisa che il resto non ha stop.
- Ogni parte vale almeno il minimo del DEX (10 USDC). Uno stop per tutta la posizione è sempre accettato.

**Corpi delle richieste chiusi.** L'API rifiuta i campi che non conosce. Una pagina rimasta aperta con la versione di prima manderebbe
`stopLoss`, che non esiste più: senza questa regola l'ordine partirebbe senza stop e senza dirlo.

## Alternative
- **Usare il comando di modifica dei DEX.** Richiede un signer nuovo, quindi uno sblocco, e un percorso diverso per ogni DEX.
- **Cancellare e rifare anche per gli stop.** Più semplice, ma lascia un momento senza stop.
- **Modificare la riga dell'ordine nel database.** Si perderebbe la storia, e un invio senza risposta non si saprebbe più a quale prezzo
  si riferisce.
- **Mandare tutti gli stop in parti insieme all'ingresso.** Pacifica ne accetta uno solo.

## Conseguenze
- Nell'elenco un ordine spostato è una riga sola, quella nuova; mentre passa da un prezzo all'altro si legge *Moving*.
- Spostare un ordine costa due messaggi al DEX (contano nei 20 al minuto) e nessuna commissione.
- Dopo una chiusura parziale gli stop tengono la loro misura: il primo può chiudere tutto ciò che resta.
- Serve la migrazione 0151 (colonna `replaces`), prima del nuovo motore.

## Quando rivederla
- Se gli spostamenti diventano frequenti (bot che inseguono il prezzo): allora il comando di modifica dei DEX vale la modifica al signer.
- Se un DEX nuovo non accetta due ordini che riducono la stessa posizione.
