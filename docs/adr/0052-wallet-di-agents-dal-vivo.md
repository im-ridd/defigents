# 0052 — Wallet di Agents dal vivo: un controllo leggero mentre la pagina è aperta

- **Stato:** Proposto. Sviluppato il 2026-12-25; diventa accettato con il via dell'utente al deploy.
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
- **La pagina lo dice:** "Live" se il controllo risponde, "Updated hourly" se non risponde da tre volte. Quello che arriva è annunciato
  per 2 minuti ("Arrived in this wallet: +25 USDC on Base"), anche dentro "Receive".
- **La freccia ↻ è solo dell'operatore**, nel sito e nell'API (`FORBIDDEN` per gli altri). Le letture che l'app chiede da sola dopo un
  invio, uno swap o un saldo inserito a mano restano per tutti.

## Quanto consuma
Con 5 reti in uso sono circa 9 chiamate a controllo, 3.200 all'ora per pagina aperta. Il piano gratuito di dRPC dà 50 milioni di unità
ogni 30 giorni, a 20 unità per chiamata: circa 83.000 chiamate al giorno. Il worker si ferma a 40.000, cioè circa 12 ore al giorno di
pagine aperte sommando tutti gli utenti. Oltre, le pagine dicono "Updated hourly". Più pagine sullo stesso wallet condividono lo stesso
controllo, e una pagina non in vista non chiede niente.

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
