# 0052 — Wallet di Agents dal vivo: un controllo leggero mentre la pagina è aperta

- **Stato:** Accettato il 2026-12-25, con il via dell'utente al deploy. Aggiornato lo stesso giorno: versamenti e prelievi dai DEX.
- **Data:** 2026-12-25
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) (capacità) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)
  (snapshot, reti dormienti) · [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (wallet gestiti)

## Contesto
Un deposito in un wallet di Agents si vedeva con lo snapshot dell'ora, o dopo aver chiuso "Receive". L'utente vuole vederlo subito, e
vuole che i dati di quei wallet siano sempre aggiornati mentre li guarda.

Rifare lo snapshot intero ogni pochi secondi non si può: passa da Alchemy, che ha un tetto di 20.000 chiamate al giorno e serve già a
tutti gli snapshot, allo storico e agli invii.

La freccia ↻ dell'intestazione legge tutto il workspace e consuma le quote di tutti: l'utente la vuole solo per l'operatore.

## Decisione
- **Una capacità nuova, `LiveHoldingsReader`:** quanto tiene adesso un wallet, su una rete, delle coin chieste. Costa una chiamata per
  ogni rete EVM (Multicall3) e poche per Solana. Risponde zero per una coin guardata e non posseduta; una coin che non riesce a leggere
  manca dalla risposta, così non sembra mai venduta.
- **Fornitori:** dRPC per le reti EVM, RPC pubblica di Solana e poi Helius. Alchemy entra solo se manca la chiave di dRPC.
- **Il controllo confronta, non salva.** Mentre la pagina di un wallet è in vista, il sito lo chiede ogni 10 secondi. Il worker legge le
  reti in uso ogni volta e le altre a turno (tutte entro tre controlli, circa 30 secondi). Se il nodo dice la stessa cosa del database,
  finisce lì. Se è diverso, parte lo snapshot vero di quella sola rete, con prezzi e storico.
- **Prezzi delle coin del wallet** riletti una volta al minuto, e subito quando arriva una coin nuova.
- **Lettura completa** di tutte le reti quando la pagina si apre e quando si chiude "Receive", al massimo una ogni 2 minuti per wallet:
  trova anche i token che la piattaforma non conosce ancora.
- **Differenze che non sono depositi:** sotto un centomillesimo del saldo è interesse (i token di Aave crescono a ogni blocco). Se dopo 4
  snapshot il nodo e il database restano diversi (SOL in staking, che conta solo lo snapshot), quel valore si accetta e non si insiste.
- **Una rete che non risponde 3 volte** riposa per 30 minuti e resta agli snapshot dell'ora.
- **La pagina lo dice:** "Live" se il controllo risponde, "Updated hourly" se non risponde da tre volte. Quello che arriva è detto
  in una riga ("25 USDC seen on Base: being confirmed"), che al controllo dopo diventa "arrived" e dopo 20 secondi sparisce; anche dentro
  "Receive".
- **La freccia ↻ è solo dell'operatore**, nel sito e nell'API (`FORBIDDEN` per gli altri). Le letture che l'app chiede da sola dopo un
  invio, uno swap o un saldo inserito a mano restano per tutti.

## Quanto consuma
Con 5 reti in uso sono circa 9 chiamate a controllo, 3.200 all'ora per pagina aperta. Il piano gratuito di dRPC dà 50 milioni di unità
ogni 30 giorni, a 20 unità per chiamata: circa 83.000 chiamate al giorno. Il worker si ferma a 40.000, cioè circa 12 ore al giorno di
pagine aperte sommando tutti gli utenti. Oltre, le pagine dicono "Updated hourly". Più pagine sullo stesso wallet condividono lo stesso
controllo, e una pagina non in vista non chiede niente.

## Aggiornamento 2026-12-25 — versamenti e prelievi dai DEX
Tra un wallet e il suo conto su Hyperliquid o Pacifica i soldi restano in viaggio per un po', e la pagina non lo diceva. Un versamento
risultava "Confirmed" quando lo confermava la rete, prima che il DEX lo accreditasse. Un prelievo risultava "Confirmed" appena il DEX lo
accettava, minuti prima che arrivasse.

- **La pagina lo dice in una riga sola**, sotto il riquadro del wallet, sia su Spot sia su Perp (dal 2026-12-26, al posto dell'elenco dei
  passaggi: scelta dell'utente). La riga cambia testo: in conferma sulla rete, in accredito, arrivato. A cose fatte sparisce dopo 30 secondi,
  un errore dopo 5 minuti; dopo 10 minuti senza arrivo dice che ci sta mettendo più del solito.
- **L'arrivo si guarda, non si suppone.** `agent_operations.arrived_at` lo scrive il worker quando vede i soldi dall'altra parte: per un
  versamento l'accredito nel conto del DEX (`VenueAccounts.deposits`), per un prelievo il pagamento nello storico del wallet, trovato con
  il controllo leggero di questo ADR.
- **Come si riconosce:** il primo arrivo dopo la partenza che vale quanto il movimento, o fino a 2 USDC in meno (i DEX trattengono 1 USDC
  sui prelievi). Un arrivo già usato per un altro movimento dello stesso wallet non conta due volte.
- **Un prelievo senza risposta dal DEX** si segue lo stesso: se i soldi arrivano diventa "Arrived", con la transazione che li ha pagati.
- **Ogni quanto si guarda:** dopo 2 e 10 secondi, poi ogni 20 secondi per 20 minuti, poi ogni 5 minuti fino a circa 4 ore. Funziona anche a pagina chiusa. Su 59
  prelievi veri da Hyperliquid (settembre-dicembre 2026) metà sono arrivati entro 4 minuti e mezzo, nove su dieci entro 6 e mezzo, il più
  lento in 17. Pacifica non dichiara i suoi tempi e la pagina lo dice.
- **Quanto consuma:** un versamento su Pacifica costa 10 dei 100 crediti al minuto per ogni controllo; un prelievo circa 9 chiamate a dRPC
  per controllo, di solito una quindicina di controlli.
- **All'arrivo** wallet e conto sul DEX si rileggono interi, così il totale conta quei soldi una volta sola.

Limiti: due movimenti uguali partiti insieme possono scambiarsi l'arrivo, ma il conto torna. Se durante un prelievo arrivano nel wallet
altri USDC di pari importo sulla stessa rete, possono essere presi per il prelievo: cambia solo quello che la pagina dice, non i saldi. I
movimenti di prima di questo aggiornamento restano "Confirmed".

## Alternative
- **Avvisi push dai fornitori** (webhook di Alchemy e Helius). Arrivano senza chiedere, ma servono un indirizzo pubblico in ascolto, la
  verifica delle firme, l'iscrizione di ogni wallet e un sistema diverso per ogni fornitore, che non copre tutte le reti. Hanno senso per
  avvisare anche a pagina chiusa.
- **Connessione aperta con il sito** (WebSocket o eventi dal server). Toglierebbe solo la domanda del sito: il worker dovrebbe comunque
  interrogare le reti.
- **Snapshot intero ogni 10 secondi.** Finirebbe la quota di Alchemy in poche ore.
- **Solo una rotella nella pagina del wallet.** Costa meno, ma tocca all'utente premerla.

## Conseguenze
- Un deposito di una coin conosciuta si vede di solito entro mezzo minuto, su qualunque rete coperta.
- **Un token EVM mai visto dalla piattaforma** si vede solo con la lettura completa. Su Solana si vedono tutti.
- **Blast** non è nel piano gratuito di dRPC: resta allo snapshot dell'ora.
- A pagina chiusa non cambia niente: snapshot ogni ora.
- La pagina di un wallet lasciata in vista tiene viva la sessione, come fa già la sezione Perp; resta la durata massima.
- Lo stato dei controlli sta nella memoria del worker: dopo un riavvio riparte da zero, senza perdere dati.

## Quando rivederla
- Se le pagine mostrano spesso "Updated hourly" perché la quota finisce: piano a pagamento di dRPC o avvisi push.
- Se si vogliono avvisi Telegram sui depositi a pagina chiusa: servono gli avvisi push.
- Se Agents si apre a molti utenti: il tetto è in comune.

## Aggiornamento 2026-12-27 — la riga che restava in attesa
Un versamento su Imperial è rimasto "being credited" per ore con il saldo già aggiornato: Imperial dice i tempi in secondi interi e
l'accredito delle 22:57:09 risultava prima della partenza, le 22:57:09,776. Un prelievo si chiudeva più di un minuto dopo il saldo.

- **Dove i soldi li sposta la transazione del wallet** (Imperial, `accountMoves: 'transaction'`), l'arrivo è la transazione stessa: quando è
  definitiva non c'è altro da cercare.
- **Sugli altri DEX** gli accrediti si chiedono da 10 secondi prima della partenza, perché gli orologi non coincidono mai del tutto.
- **Un prelievo** si riconosce dallo storico del wallet, che si rilegge un minuto dopo un cambio di saldo per dare tempo agli indicizzatori.
  Se un prelievo è atteso si legge anche subito; la lettura dopo un minuto resta, per quello che la prima non trova ancora.
