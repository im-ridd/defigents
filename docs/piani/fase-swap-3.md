# Swap S-3, l'indirizzo nostro — piano breve

- **Stato:** confermato dall'utente il 2026-12-29. S-3a in produzione dal 2026-12-29, S-3b e S-3c dal 2026-12-30 (11:15 UTC). S-3e-1, i referral, pubblicato il 2026-12-30. S-3e-2 pubblicato lo stesso giorno. S-3e-2b in produzione dal 2026-12-30 (18:39 UTC). Mancano le prove vere dell'utente.
- **Base:** [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [ricerca 24](../research/24-swap-e-aggregatori-onchain.md) ·
  [piano S-2](fase-swap-2.md).
- **Bitcoin, Litecoin e Tron:** nessun indirizzo nostro, si va dal servizio. Nella ricerca 24 firmare noi non vince mai: ci sarebbero una transazione in
  più da pagare e altre conferme da aspettare. Gli indirizzi nostri sono solo su Ethereum, Arbitrum e Solana.
- **Obiettivo:** l'utente deposita a un indirizzo nostro, noi firmiamo, e la piattaforma scambia al prezzo migliore di quel momento. Se il
  migliore è un servizio che dà un suo indirizzo, usa quello.
- **Solo operatore, con fondi suoi**, fino al 2027-01-02: da allora Swap è per tutti i conti, utenti interni (S-3k). La commissione era zero; dal 2027-01-01 l'utente ha deciso di farla pagare a se stesso per provarla (S-3j).

## Prima di iniziare
S-2b e S-2c online, e almeno due scambi veri dell'utente arrivati: S-3 usa lo stesso elenco, gli stessi stati e gli stessi avvisi.

**Prima ancora, Chainflip (S-2d):** aprirlo abbassa il costo medio di 0,078 punti; firmare noi ne toglie altri 0,016 (ricerca 24). Serve il
conto broker con circa 10 FLIP, che apre l'utente. Secondo la documentazione, da Ethereum e Arbitrum si può usare anche
[senza conto](https://docs.chainflip.io/integration/swapping-and-aggregation/evm-integration/vault-swaps), se la transazione la firmiamo noi: da
provare in S-3d. Per Bitcoin il conto serve.

## Blocchi
### S-3a — I fornitori nuovi, solo prezzi (nessuna chiave, nessun fondo)
**Prima parte, sviluppata il 2026-12-29:**
- Adapter per Mayan e Across, oltre a KyberSwap, Velora e Jupiter che c'erano già. Ognuno è una strada a sé, anche quando si vende un token.
- Il prezzo conta tutto: gas dello scambio, gas mandato all'indirizzo, approvazione, invio della commissione, costo fisso del ponte. Il gas ha
  un margine del 50%.
- *All routes* mostra anche queste strade, segnate *Price only*. I servizi che non hanno quelle coin stanno in una riga sola.
- Uniswap letto dalla catena non serve: nella ricerca 24 gli aggregatori lo battono quasi sempre.
- **Non contato:** aprire il conto USDC su Solana di chi riceve, se non ce l'ha (circa 0,002 SOL). Va visto all'apertura, in S-3c.

**Seconda parte, in produzione dal 2026-12-29 (13:25 UTC):**
- *All routes* → *Choose providers*: l'operatore accende e spegne ogni fornitore, e vale dal preventivo dopo. Spegnere non chiede la passkey,
  riaccendere sì. Un fornitore spento non si può usare per aprire uno scambio; quelli già aperti vanno avanti.
- Chi non risponde tre volte di fila resta fuori cinque minuti, poi si riprova. L'operatore riceve un avviso su Telegram, al massimo uno ogni sei
  ore per fornitore. Un rifiuto, per esempio "importo troppo piccolo", non conta. Conta a parte chi dà il prezzo ma non riesce ad aprire.
- Il confronto nel Lab chiede anche le cinque strade nuove. Fino al 2 gennaio un giro ogni ora, poi uno ogni sei ore senza data di fine. Interroga
  anche i fornitori spenti, così si vede se migliorano. La pagina mostra gli ultimi sette giorni.
- **Relay, corretto il 2026-12-29** dopo la prima prova dell'utente. Il preventivo non contava quanto Relay spende per raccogliere il deposito
  dal suo indirizzo: circa 0,03 $ su Arbitrum e 1,20 $ su Ethereum. Su 5 $ l'apertura dava lo 0,6% in meno, oltre la nostra soglia dello 0,5%, e veniva
  sempre rifiutata con *The price moved*. Ora il preventivo chiede il prezzo con l'indirizzo compreso, senza crearlo (`indicativeQuote`).
- Chi all'apertura offre troppo poco per tre volte di fila esce dalla scelta come chi non risponde, e all'utente si propone il secondo migliore.
- Relay accetta circa 5 richieste al minuto dagli stessi indirizzi, e il preventivo indicativo pesa come uno normale (misurato il 2026-12-29). Se
  chiediamo troppo in fretta manca il suo prezzo per un minuto, ma non conta come guasto e non arrivano avvisi.
- **Per S-1c:** nei giri prima di questa correzione Relay sembra più economico di quanto è, soprattutto da Ethereum e su importi piccoli. Vale anche
  per la ricerca 24.
- **Da togliere dopo S-1c:** la voce `direct`, cioè la migliore delle nostre strade su una rete. Resta solo per non cambiare la settimana in corso.
- **Finito quando** la pagina sceglie tra tutte le strade e una raccolta di qualche giorno conferma la ricerca 24.

### S-3b — Il signer
**Confermato dall'utente e sviluppato il 2026-12-29, in produzione dal 2026-12-30.** Nessun fondo vero in questo blocco: si costruisce chi firma e si prova a ingannarlo.

**Cosa può firmare.** Il signer rilegge da solo ogni transazione e la confronta con la riga dello scambio, scritta all'apertura con la passkey e
poi non più modificabile:

| Da dove | Cosa | Verso chi |
| --- | --- | --- |
| Indirizzo di deposito | lo scambio, con KyberSwap, Velora o Jupiter, e l'approvazione che serve | chi riceve, con almeno il minimo promesso |
| Indirizzo di deposito | la consegna in due passi, dove l'aggregatore non sa pagare un altro (SOL) | chi riceve, solo la coin comprata |
| Indirizzo di deposito | il rimborso | l'indirizzo di rimborso, solo la coin depositata |
| Indirizzo di deposito | la commissione, entro la percentuale salvata (oggi zero) | il wallet dell'operatore |
| Wallet del gas | un po' di ETH o SOL | un indirizzo di deposito con uno scambio aperto in un token |


- **Reti:** Ethereum, Arbitrum e Solana, scambi sulla stessa rete. I ponti arrivano con S-3d.
- **Tetti, controllati dal signer:** 500 $ per scambio e 2.000 $ al giorno (già decisi), 20 $ al giorno di gas.
- **Le chiavi:** una sola frase di 24 parole per Swap, diversa da quelle dei wallet di Agents. Da lì nascono il wallet del gas e un indirizzo nuovo per ogni
  scambio. L'operatore la salva una volta: se il server si rompe, con quella si recupera tutto, anche un deposito arrivato in ritardo.
  - *Alternativa:* una chiave a caso per ogni scambio. Non c'è niente da salvare, ma ciò che arriva dopo l'ultimo backup si può perdere.
  - *Il rischio della frase unica:* chi la ruba prende tutti gli indirizzi. Dentro però restano solo i depositi in corso e il gas.
- **Pausa con un clic** per tutti gli scambi firmati da noi. I rimborsi restano possibili.
- **Prove:** per ogni riga della tabella, transazioni costruite per rubare (altro destinatario, altra coin, minimo più basso, contratto sconosciuto,
  commissione gonfiata, firma ripetuta, scambio scaduto). Devono essere rifiutate tutte. Qui serve `pnpm check` completo, perché muove soldi.
- **Online insieme a S-3c:** da solo non mostra niente, e ogni versione nuova del signer va sbloccata a mano. Fino allo sblocco i bot stanno fermi.
- **Non c'è ancora:** il giro automatico, le pagine e il rimborso a chi ha inviato. Sono S-3c.

**Com'è fatto:**
- L'accordo (*ticket*) lo scrive il signer in una tabella sua: l'app non la vede, e nemmeno il signer può cambiarla dopo.
- La frase si vede una volta sola, si conferma scrivendo due parole, e poi non si può più chiedere: chi entrasse nell'API non la otterrebbe. Con
  MetaMask e Phantom si ritrovano gli stessi indirizzi: il primo account è il gas, dal secondo in poi gli scambi.
- I token su Solana arrivano direttamente a chi riceve; solo SOL passa per la consegna in due passi.
- Il gas conta anche quanto costa mandarlo. Con la pausa si fermano indirizzi nuovi, scambi e commissioni; rimborsi, gas e consegne no.

**Da sapere per S-3c:**
- **Prezzi:** il signer valuta uno scambio con i prezzi del database, e rifiuta una coppia di cui non conosce nessuna delle due coin. Il
  worker deve quindi tenere aggiornati i prezzi delle coin che si scambiano da noi.
- **Una coin sbagliata** mandata all'indirizzo non si rimborsa da sola: il signer rende solo la coin attesa. Si recupera con la frase.
- **Il gas avanzato** resta sull'indirizzo di deposito. Dal blocco S-3g torna al wallet del gas.
- **Il gas di un deposito in ETH o SOL** esce dal deposito stesso: l'importo da scambiare va calcolato togliendolo.

### S-3c — Il giro completo, stessa rete
**Confermato dall'utente il 2026-12-30.** Giro e pagine in produzione dal 2026-12-30 (11:15 UTC). Vale per Ethereum, Arbitrum e Solana, con le due coin sulla stessa rete. Solo operatore, commissione zero.

**Cosa succede a uno scambio:**
1. **Apertura, con la passkey.** Se la strada migliore è una delle nostre, la pagina mostra un indirizzo nostro, nuovo per ogni scambio. Il minimo
   garantito è l'1% sotto il prezzo mostrato, come per NEAR Intents e Relay.
2. **Deposito.** Lo leggiamo dalla rete e aspettiamo qualche secondo (vedi sotto, "Cambiato mentre si sviluppava").
3. **Scambio.** Chiediamo di nuovo il prezzo a KyberSwap, Velora o Jupiter e usiamo il migliore. Se serve gas, arriva prima dal nostro wallet.
4. **Consegna** a chi riceve, con gli stessi stati e gli stessi avvisi Telegram di oggi.

**Quando qualcosa non torna:**

| Caso | Cosa facciamo |
| --- | --- |
| Il prezzo scende sotto il minimo | si riprova per 10 minuti, poi rimborso |
| Arriva meno del dovuto | rimborso di quello che è arrivato |
| Arriva di più | si scambia l'importo deciso, il resto torna indietro se vale più del costo di rete |
| Arriva tardi, a scambio scaduto | rimborso; l'indirizzo resta controllato per 30 giorni |
| Arriva una coin sbagliata | avviso all'operatore: si recupera con la frase |
| Il gas è finito, o il signer è bloccato o in pausa | lo scambio aspetta e parte un avviso; se intanto scade, rimborso appena si può |

**Rimborso a chi ha inviato.** Una spunta al posto dell'indirizzo di rimborso, con scritto di non usarla se si invia da un exchange.
- L'indirizzo lo legge dalla rete il signer, non chi glielo chiede. Rende a un indirizzo al massimo quanto quell'indirizzo ha mandato: così nessuno
  può farsi rimborsare i soldi di un altro.
- Riconoscere sempre un exchange non è possibile. Se chi invia è un contratto o ha un numero di invii da exchange, il rimborso si ferma e la pagina
  chiede un indirizzo, con la passkey.

**Pannello dell'operatore**, nella pagina Swap: creare e confermare la frase, indirizzi e saldo del wallet del gas, quanto si è usato dei tetti, pausa.
Avviso su Telegram quando il gas sta per finire.

**Come si costruisce**, in tre parti sullo stesso ramo:
1. **Il giro**, nel motore che già porta avanti gli swap di Agents. Il worker legge la rete, chiede i prezzi e tiene aggiornati quelli che servono al
   signer. Ogni firma si salva prima di inviare: dopo un riavvio si rimanda la stessa transazione, mai una seconda.
2. **Le pagine:** apertura, stato, pannello dell'operatore.
3. ~~Il rimborso a chi ha inviato~~: tolto, vedi sotto.

**Prove:** riavvio simulato in ogni punto del giro, tutti i casi della tabella, e il controllo completo perché muove soldi.

**Online** in una volta sola insieme a S-3b, con l'ok dell'utente. Il signer va sbloccato a mano e fino allo sblocco i bot stanno fermi. Poi
l'utente crea la frase, mette un po' di ETH e SOL nel wallet del gas e prova con 20–30 $: un token su Arbitrum, SOL, un rimborso, un
rimborso con la spunta.

**Non in questo blocco:** ponti tra reti diverse (S-3d), commissione e referral (S-3e), il gas avanzato che torna al wallet del gas.

**Cambiato mentre si sviluppava:**
- **L'attesa del deposito** è di 30 secondi su Ethereum e 8 su Arbitrum e Solana, non fino a quando è definitivo (circa un quarto d'ora su Ethereum).
  Lo scambio spende proprio le coin del deposito: se la rete lo annullasse, cadrebbe anche lo scambio. Si rischia solo il gas.
- **Su Solana la consegna è sempre in due passi**, anche per i token: la coin comprata arriva prima sul nostro indirizzo, dove il signer può
  verificare che ci sia davvero, e poi va a chi riceve.
- **Se arriva meno del dovuto** si aspetta il resto per 10 minuti, poi si rimborsa.
- **Una coin sbagliata** si nota solo se è una di quelle che leggiamo: la coin comprata, oppure ETH o SOL. Le altre restano sull'indirizzo e si
  recuperano con la frase.
- **Se il signer è bloccato, in pausa o senza frase**, o se lo scambio supera i tetti, le nostre strade mostrano solo il prezzo e la pagina propone il
  servizio migliore.

**Quanto gas serve.** Solo per i depositi in un token: con ETH o SOL l'indirizzo paga da solo.
- Mandiamo una stima prudente: pochi centesimi su Arbitrum, qualche decina su Ethereum ai prezzi di oggi. L'avanzo resta sull'indirizzo.
- Su Solana circa 0,0036 SOL per scambio, e circa 0,003 restano sull'indirizzo. Con tanti scambi conviene farli tornare al wallet del gas: è una
  firma in più da ammettere, da decidere dopo le prime prove.

**Il gas è nel preventivo** (chiesto dall'utente il 2026-12-30). Quanto si riceve è già al netto di quello che spendiamo per la rete:
- Con ETH o SOL esce dal deposito stesso.
- Con un token, su Ethereum e Arbitrum si contano tre transazioni al prezzo dello scambio. Su Solana si conta tutto il SOL che mandiamo all'indirizzo:
  prima era circa un ventesimo del vero, perché mancavano i conti da aprire. Cambiato dopo il quarto swap vero (in fondo).
- **Finché la commissione è spenta** il gas di un token lo anticipiamo noi, e la differenza va a chi riceve: arriva un po' più del previsto. Trattenerlo
  vuol dire mandarci una parte dello scambio, cioè lo stesso meccanismo della commissione: arriva con S-3e.
- **Non contato:** il conto del token di chi riceve su Solana, se non ce l'ha (circa 0,0027 SOL).

**Rimborso a chi ha inviato: fuori** (deciso con l'utente il 2026-12-30). L'indirizzo dovrebbe leggerlo dalla rete il signer, che però non ha nessuna uscita
su internet (`compose.prod.yaml`, rete `signer`), ed è una delle sue difese. Sulle nostre strade le due coin sono sempre sulla stessa rete, quindi la
spunta che c'è già rimborsa all'indirizzo di chi riceve. Se un giorno servisse: un piccolo servizio che lascia al signer solo la lettura delle tre reti.

**Jupiter, una sola strada** (2026-12-30, vale anche per gli swap di Agents):
- Il signer firma solo `shared_accounts_route_v2`, dove è il programma di Jupiter a incassare dalle pool e a pagare chi deve ricevere. Con `route_v2` paga
  l'ultima pool, e può pagare un conto diverso da quello dichiarato: lo abbiamo visto in simulazione. Serve un server compromesso per approfittarne.
- La stessa manomissione sulla strada condivisa viene rifiutata, su quattro tipi di pool provati. Il prezzo cambia al massimo dello 0,012% su dieci coppie.
- Chiediamo sempre `transactionVersion=0`: dal 1° febbraio 2027 Jupiter risponde in un altro formato a chi non lo dice, e gli swap su Solana si
  sarebbero fermati.

**Rimborso sulle strade dei servizi:** a chi ha inviato non si può. NEAR Intents vuole un indirizzo scelto prima; Relay lo sa fare, ma pretende
comunque un secondo indirizzo di riserva (provato il 2026-12-29), e non da Tron.

### S-3d — Tra Ethereum, Arbitrum e Solana
- Mayan, Across e Chainflip chiamato direttamente, con lo stato del ponte e i suoi rimborsi.

### S-3e — Commissione e referral, pronti ma spenti
Chiesto dall'utente il 2026-12-28 e di nuovo il 2026-12-29: chi porta qualcuno a usare Swap riceve una fetta della nostra commissione.
- **Un link personale** che apre Swap. Ogni scambio salva chi ha portato l'utente e la fetta valida in quel momento: cambiarla dopo non
  tocca gli scambi già fatti.
- **La fetta esce dalla nostra commissione**, mai dal prezzo: chi arriva dal link paga come tutti, e vede che chi lo ha invitato guadagna.
- **Un solo livello**, e nessuno guadagna dai propri scambi.
- **La fee arriva tutta a noi e i referral si pagano a mano** (scelto dall'utente il 2026-12-29, al posto del pagamento automatico a ogni scambio).
  Vale su tutte le strade. L'app tiene il conto, non manda soldi.
- **Pagina dell'operatore:** per ogni persona che invita, quanto le spetta, quanto è già stato pagato, il suo indirizzo e gli scambi da cui viene. Dopo il
  pagamento l'operatore lo segna, con la transazione. Chi invita vede solo il suo conto.
- **La fetta si calcola su quanto ci arriva davvero**, in dollari al momento dello scambio: dove NEAR Intents tiene metà della fee, è il 25% dell'altra
  metà. Un rimborso non dà niente a nessuno.
- **Dove finisce la commissione sulle strade dei servizi** (documentazione letta il 2026-12-29, mai provato con soldi): NEAR Intents la toglie dalla coin
  depositata, ne tiene metà e accredita il resto su un conto dentro NEAR Intents; Relay accredita USDC a un indirizzo EVM, che li ritira con una
  firma pagando il costo di rete, e sulla stessa rete non prende niente sotto 0,025 $; Chainflip accredita sul conto broker.
- Una pagina per chi invita: link, scambi arrivati (senza indirizzi né nomi), quanto gli spetta e quanto ha ricevuto.
- **Finito quando** su scambi di prova il conto di ogni persona torna con le fee ricevute, e tutto resta spento.
- **Si accende insieme alla commissione**, dopo il parere legale: va chiesto anche se si possono pagare persone che portano clienti, e con
  quali documenti fiscali.

Partenza, confermata dall'utente il 2026-12-29:

| Scelta | Valore | Perché |
| --- | --- | --- |
| Quanto prende chi invita | 25% della nostra commissione, modificabile dall'operatore | su 1.000 $ con l'1% sono 2,50 $ a chi invita e 7,50 $ a noi; con lo 0,3% sono 0,75 $ e 2,25 $ |
| Per quanto tempo | 12 mesi dal primo scambio | abbastanza per interessare chi invita, senza un costo per sempre |
| Quale link | uno a parte, diverso dall'invito che apre un conto nell'app | serve anche se Swap si potrà usare senza conto |
| Quando si paga | a mano, quando decide l'operatore | un solo modo per tutte le strade |

**Piano breve, confermato dall'utente il 2026-12-30.** Due blocchi, i referral per primi (chiesto dall'utente).

*S-3e-1 — I referral.* Sviluppato e pubblicato il 2026-12-30. Nessun soldo si muove e il signer non cambia.
**Cambiato lo stesso giorno da [S-5c](fase-swap-5.md):** conta il link e non la persona, senza i 12 mesi, e solo se l'operatore lo ha approvato. Il punto 2 e la consegna del codice qui sotto descrivono la prima versione.

1. **Chi invita ha un conto nell'app.** Attiva il suo link da una pagina *Referrals* e scrive l'indirizzo dove vuole essere pagato; per cambiarlo serve la passkey.
2. **Il link** porta a Swap con un codice. Chi arriva resta legato al primo che lo ha invitato, per 12 mesi dal suo primo scambio. Chi ha già fatto uno
   scambio non si può più legare a nessuno, e nessuno può invitare sé stesso.
3. **A ogni scambio consegnato** l'app scrive quanto ci è rimasto in dollari, la percentuale valida in quel momento e quanto spetta a chi ha invitato.
   Un rimborso vale zero. Una riga scritta non cambia più.
4. **Pagina dell'operatore:** persone, scambi, quanto spetta, quanto è stato pagato, indirizzo. *Mark as paid* salva importo, data e transazione.
5. **Pagina di chi invita** (la percentuale non c'è: dal 2026-12-30 la vede solo l'operatore)**:** link, numero di scambi, quanto gli spetta, quanto ha ricevuto. Mai nomi né indirizzi di chi ha invitato.

Finito quando i conti tornano su scambi di prova nei test e le pagine sono state guardate su telefono e PC. Con la commissione a zero tutti i conti veri
segnano zero, e finché Swap è solo dell'operatore il link non apre la pagina a nessun altro: con persone vere si potrà provare solo dopo il parere legale.

Com'è fatto:
- **La pagina** è *Swap → Invite and earn* (`/swap/referrals`): il proprio link e i propri conti. *Who to pay* sta nella pagina dell'operatore (`/swap/operator`).
- **Il link** è `/r/codice`, con otto caratteri a caso che non dicono di chi è. La pagina dice che chi ha invitato prende una parte della nostra commissione e che
  il prezzo non cambia. Il codice resta nel browser finché la persona entra nell'app e apre Swap, poi si consegna una volta sola.
- **Il conto lo scrive il worker**, ogni minuto, per gli scambi consegnati di chi è arrivato da un link: i dollari rimasti a noi al prezzo di quel
  momento. Se manca il prezzo riprova al giro dopo. Con la commissione a zero scrive zero, senza chiedere prezzi.
- **Mark as paid** non accetta più di quanto resta da pagare, né due volte la stessa transazione. Percentuale, indirizzo e pagamenti chiedono la passkey
  e finiscono nel registro.
- **Chi vede cosa lo decide il database:** chi invita legge solo le sue righe, senza lo scambio né chi lo ha fatto; il libro completo esce solo per l'operatore.
- **L'indirizzo di pagamento** è uno solo, EVM o Solana. La coin e la rete del pagamento le sceglie l'operatore quando paga.
- **Da fare quando Swap apre a tutti:** togliere il blocco "solo operatore" da link e pagina, e la frase sui conti a zero.

*S-3e-2 — La commissione sul nostro indirizzo.* **Piano breve, confermato dall'utente il 2026-12-30 e pubblicato lo stesso giorno.** Riguarda solo gli scambi firmati da noi.

**Il signer non cambia**, al contrario di quanto scritto prima: da S-3b sa già firmare l'invio della commissione, solo dopo lo scambio, una volta sola ed entro la
percentuale fissata all'apertura (al massimo 10%). Oggi lo ferma solo un vincolo del database. Quindi niente riavvio e niente sblocco.

1. **Dove arriva.** Nel **wallet del gas**, quello che ha anticipato la spesa (cambiato dall'utente il 2026-12-30: prima erano due indirizzi dell'operatore da
   salvare). Quando un giorno ci sarà una commissione, quella andrà invece a un wallet dell'operatore.
2. **Due parti tenute separate.** Il **gas** che abbiamo anticipato, e la **commissione**. Nel conto dei referral entra solo la commissione.
3. **Come si trattiene.** All'arrivo del deposito si scambia l'importo meno la nostra parte. Quando lo scambio è confermato, la nostra parte va al wallet
   del gas, nella coin depositata. Prima riceve l'utente, poi noi. Se il nostro invio si perde prima di arrivare in rete si riprova; se il signer o la rete
   lo rifiutano, quei centesimi tornano a chi ha mandato il deposito: mai fermi, mai due volte. Su Solana si prova una volta sola.
4. **Il prezzo mostrato non cambia:** toglie già il gas, e quando la commissione sarà accesa toglierà anche quella. Finisce solo il "di più" che oggi arriva
   a chi riceve quando deposita un token.
5. **Un rimborso rende tutto quello che è arrivato**, senza commissione.
6. **Se la nostra parte vale meno di due volte il costo di mandarla** non si trattiene niente e si scambia tutto. Succede con importi piccoli su Ethereum.
7. **Quello che arriva in più del dovuto** torna indietro come oggi, dopo aver tolto solo la nostra parte.
8. **Pannello dell'operatore:** quanto gas è tornato, coin per coin.

**Cosa resta spento.** Il recupero del gas parte subito, sugli scambi dell'operatore. La commissione resta a zero: la blocca ancora il vincolo su
`deposit_swaps`, che si toglie solo dopo il parere legale.

**Com'è fatto:**
- Quanto si trattiene lo decide il worker all'apertura (`ownSwapKeep`), insieme al prezzo, e resta scritto con lo scambio: `gas_kept`, `fee_kept`, `kept_to`.
- Il signer riceve all'apertura la percentuale più piccola che copre la nostra parte, e l'indirizzo. Oltre non firma.
- Il motore aggiunge un passo, `fee`, dopo lo scambio confermato. Lo stato per l'utente è già *delivered*.
- Un deposito in ETH o SOL si paga il gas da sé: lì di gas non si trattiene niente.
- Migrazioni 0190 e 0191. Pannello: *Swap* → parte dell'operatore → *Gas paid back by the swaps*.

**Da sapere:**
- Quello che recuperiamo arriva in token (per esempio USDC) nel wallet del gas. Finché non c'è S-3e-2b resta lì fermo, e ETH e SOL si ricaricano a mano.
- La nostra parte, gas compreso, non può superare il 10%, che è il limite del signer. Su importi molto piccoli su Ethereum una parte del gas resta a nostro carico.
- Su Solana la prima volta che arriva un certo token si apre il conto di chi riceve: circa 0,002 SOL, una volta sola per token.

**Non in questo blocco:**
- La commissione sulle strade dei servizi (NEAR Intents e Relay): si raccoglie in conti da cui poi va ritirata. È il blocco dopo, **S-3e-3**, e va fatto prima
  di accendere la commissione, perché deve valere uguale su tutte le strade.
- Il gas avanzato sugli indirizzi, che torna al wallet del gas: blocco S-3g.

**Prove:** riavvio simulato in ogni punto, prezzo che cambia, rimborsi, deposito in eccesso, invio della commissione che fallisce, tentativi di farsi mandare più del
dovuto. Controllo completo, perché muove soldi. Poi uno scambio vero da 20–30 $ in USDC su Arbitrum: al wallet del gas devono arrivare pochi centesimi.

*S-3e-2b — I centesimi del wallet del gas diventano gas.* **Chiesto e confermato dall'utente il 2026-12-30, con il cambio fatto partire a mano.**

I centesimi si accumulano nel wallet del gas. Quando una coin arriva a qualche dollaro, l'operatore preme un pulsante e il wallet la cambia in ETH o SOL sulla stessa rete.

**Com'è fatto (sviluppato il 2026-12-30): è uno scambio nostro come gli altri**, con una sola differenza: il deposito lo manda il wallet del gas, e tutto torna lì.
Così usa la stessa strada già provata: ripresa dopo un riavvio, rimborso se il prezzo cambia, tetti, avvisi.

1. **Quando.** Solo quando lo decide l'operatore: in *Swaps signed by us*, accanto a ogni coin, quanto ne tiene il wallet e *Turn into ETH* (o SOL). Prima di
   confermare si vede quanto vale, quanto torna e quanto costa; sopra il 5% di costi la pagina consiglia di aspettare. Serve la passkey. Il trasferimento
   aspetta il suo turno se il wallet sta mandando gas a uno scambio.
2. **Il signer impara una cosa sola:** mandare un token del wallet del gas all'indirizzo di uno scambio che **ripaga solo quel wallet**. Mai ETH o SOL, una volta
   sola per scambio, solo per comprare la coin del gas, con un minimo di almeno il 95% del valore di mercato e al massimo 50 $ al giorno.
3. **Ogni passo si scrive prima di mandarlo**, come per gli scambi: dopo un riavvio si riprende da lì.
4. **L'esito** si legge in *Your swaps*, segnato *Gas wallet*. Se il trasferimento non parte, lo scambio scade e i token restano nel wallet: si preme di nuovo.

**Cambiato rispetto al piano:**
- Il signer **non** impara adesso a dividere gas e commissione tra due indirizzi: non serve finché la commissione è zero. Si farà quando la si accende, e quel
  giorno ci sarà un altro sblocco.
- Il minimo è il 95% del valore, non il 97%: su pochi dollari il costo fisso della rete pesa di più.

**Da sapere:**
- Il signer si riavvia: va sbloccato una volta, dopo la pubblicazione.
- Il cambio costa un trasferimento in più di uno scambio diretto: pochi centesimi su Arbitrum, circa mezzo dollaro su Solana, di più su Ethereum.
- Resta sempre un po' del token: è il gas di quel cambio, lasciato fuori come in ogni scambio. Non conta tra il gas ridato dagli utenti.
- La ricarica a mano diventa rara ma non sparisce: rimborsi e scambi falliti costano gas che nessuno ci ridà.
- Le coin senza un prezzo o senza nessuno che le compri restano nel wallet, recuperabili con la frase.
- Oltre i 50 $ al giorno la pagina non lascia confermare. Il controllo che conta resta quello del signer.

**Prove:** tentativi di vendere ETH, di mandare altrove, di accettare un prezzo cattivo o di superare il tetto; riavvio in ogni punto; gas e cambio nello stesso
momento. Controllo completo, perché muove soldi. Resta la prova vera, quando il wallet avrà qualche dollaro in token.

## I nostri wallet (deciso con l'utente il 2026-12-29)
**L'unico da ricaricare è il wallet del gas.** Il resto non chiede manutenzione:

| Cosa | Chi ha la chiave | Cosa ci passa |
| --- | --- | --- |
| Wallet del gas, uno per Ethereum e Arbitrum e uno per Solana | il signer | un po' di ETH e SOL messi da noi, con un tetto al giorno, e il gas che gli scambi restituiscono |
| Indirizzi di deposito, uno nuovo per ogni scambio | il signer | il deposito, per pochi minuti |
| Wallet dell'utente che riceve la commissione | solo l'utente | la nostra parte: l'app conosce l'indirizzo e non può spendere |
| Wallet di chi invita | chi invita | la sua fetta, mandata a mano dall'utente |

- **Un indirizzo per scambio e non uno solo per tutti:** si sa sempre di chi è un deposito, un rimborso torna alla persona giusta, e una chiave
  rubata tocca un solo scambio.
- **Il gas serve solo per i depositi in token**, come USDC. Con ETH o SOL l'indirizzo ha già di che pagare.
- **Gli indirizzi che ricevono** si salvano con lo scambio, e il signer manda solo lì. Quello dell'utente si cambia solo con la passkey.
- **Avviso** su Telegram quando il wallet del gas sta per finire: senza gas gli scambi in token si fermano.

## Dopo, solo se i numeri lo chiedono
- **Lo scambio in due passi** (chiesto dall'utente il 2027-01-02, da fare più avanti). Quando un servizio rifiuta l'importo, o costa troppo, proporre noi
  il passaggio da una terza coin invece di dire solo il minimo. L'esempio è TRX → LTC sotto i 100 $: TRX → SOL con Relay, poi SOL → LTC con NEAR Intents.
  Prezzi di prova su 10 $, senza la nostra commissione: 9,94 $ dopo il primo passo, e su altri 10 $ ne restano 9,97 dopo il secondo.
  Serve un confronto onesto: costi e attese di tutti e due i passi, la commissione presa una volta sola, e si sceglie la coin di mezzo che fa arrivare di più.
  Da decidere: se la coin di mezzo passa da un indirizzo nostro (l'utente manda una volta sola, ma se il secondo passo fallisce il rimborso è in quella coin) o dall'utente.
- **Chi altro scambia TRX, LTC e XMR sotto i 100 $** (chiesto dall'utente il 2027-01-02; prezzi pubblici dello stesso giorno, senza la nostra commissione):
  - **THORChain** fa TRX ↔ LTC da circa 1,20 $: su 10 $ ne arrivano 9,69, su 50 49,43, su 100 circa 99,10. È un protocollo, non un cambio che tiene i fondi.
    Chiede un messaggio dentro il versamento, oppure una registrazione prima (*memoless*), dove il riferimento sta nelle ultime cifre dell'importo: l'importo va
    mandato esatto, e per registrare serve un nostro wallet con pochi RUNE. Non provato su Tron con soldi veri. Nel 2026 è rimasto fermo cinque settimane dopo un
    furto di 10,7 milioni, e il 26 dicembre rispondeva "scambi sospesi". Monero è approvato dai nodi ma spento (`HALTXMRCHAIN` = 1).
  - **Exolix**, minimo 49 $: TRX → LTC 99,60 su 100, TRX → XMR 99,11, LTC → XMR 98,67. **FixedFloat**: TRX → LTC da 21 TRX, oggi niente Monero.
  - **ChangeNOW**: TRX → LTC senza un vero minimo (1%); TRX → XMR da circa 8 $, ma con circa 3,40 $ fissi: su 20 $ ne arrivano 16,33, su 100 95,66.
    Come Exolix tiene i fondi e può bloccarli per un controllo (ADR 0056, sezione 6).
  - **Wagyu** ha Monero (da 20 $, 3% circa) ma non accetta TRX e non ha LTC; diverse segnalazioni di fondi persi: escluso.
- **Altri protocolli per gli scambi firmati da noi** (chiesto dall'utente il 2026-12-30: più scelta e costi più bassi, per esempio Uniswap e PancakeSwap).
  KyberSwap e Velora passano già dalle loro pool. Nella ricerca 24 Uniswap diretto perdeva quasi sempre contro gli aggregatori; mancano le misure su PancakeSwap
  diretto, sulle cifre piccole dove pesa il gas, e su 1inch, 0x e l'API di Uniswap, che chiedono una chiave.
- Altre reti EVM: gli adapter le hanno già, va esteso l'elenco delle coin.
- Firmare su Bitcoin, Litecoin e Tron: oggi non farebbe trovare un prezzo migliore (ricerca 24).

## Deciso con l'utente il 2026-12-29
1. **L'indirizzo del servizio si usa** quando è la strada più conveniente, per esempio per Bitcoin.
2. **Tetti di partenza:** 500 $ per scambio e 2.000 $ al giorno.
3. **La commissione si sceglie dalla pagina, da 0 a 10%.** Parte dall'1% e resta spenta fino al parere legale.

**Cosa comporta la commissione** (prove senza fondi del 2026-12-29, e ricerca 24):
- **Sopra il 2,5% per noi NEAR Intents esce dalla scelta.** Accetta al massimo il 5% e ne tiene metà. La pagina lo scrive accanto al suo nome.
  Con LTC, dove c'è solo lui, non resta nessuna strada.
- Relay ha accettato fino al 20%. Sulle strade firmate da noi non c'è un limite del fornitore.
- **Più teniamo, meno siamo convenienti:** con lo 0,3% costiamo meno di FixedFloat in 193 casi su 228, con lo 0,5% in 80, con l'1% in nessuno.

## S-3f — Quanto spendiamo e cosa si blocca (2026-12-30)
Chiesto dall'utente: segnare bene tutte le transazioni del nostro wallet, per vedere se spendiamo troppo o se qualcosa si blocca. Il signer non cambia.

- **C'era già:** ogni transazione scritta prima di mandarla, con tipo, importo, codice, esito e orari. Il costo però era solo la previsione.
- **Costo vero:** ogni minuto il worker legge dalla rete quanto è costata ogni transazione finita, anche quelle annullate dalla rete, e lo scrive in dollari al
  prezzo di quel momento. Se la rete o il prezzo non rispondono riprova, per 30 giorni. Nessuno scambio aspetta questa lettura.
- **Attese:** quando un passo non riesce il motore scrive perché (prezzo cambiato, signer bloccato, wallet del gas occupato o vuoto, rifiuto della rete), quante
  volte e da quando a quando. Se la nota non si riesce a scrivere, lo scambio va avanti lo stesso.
- **Pagina:** *Swap* → *Operator* → *What the swaps cost* (`/swap/operator`). In alto i totali degli ultimi 100 scambi, sotto ogni scambio con
  le sue transazioni, i tempi e i costi. In giallo quello che ha impiegato più di un minuto o è andato male.
- **Gas wallet** è quanto è tornato meno quanto ha speso: se resta sotto zero, chiediamo troppo poco gas nel preventivo o ne mandiamo troppo agli indirizzi.
- **Non contato:** il deposito dell'utente, che paga da sé, e su Solana l'apertura dei conti (circa 0,002 SOL), che finisce in *Gas sent and not used*.
- Solo operatore. Migrazioni 0195 e 0196.

### Prima prova con soldi veri (2026-12-30, 20 USDC → ETH su Arbitrum): non completata, soldi restituiti

- **Fermo prima dell'approvazione**: l'indirizzo di deposito arriva dal signer con maiuscole e minuscole, mentre la lettura di
  quanto un router può prendere lo vuole minuscolo. I test usavano indirizzi di sole cifre. Corretto e in produzione (74f4e099).
- **Gas mandato quattro volte, poi fermo**: si pretendeva che il gas restasse al livello pieno, ma l'approvazione ne consuma e il
  prezzo si muove. Corretto in 9346adb9: altro gas solo quando manca davvero (sotto la metà, o se la simulazione dice che non basta).
- **Rimborso** riuscito da solo alle 22:16 UTC, 20 USDC interi. Lo swap vive un'ora: il deposito si può mandare per 30 minuti, il
  rimborso di uno swap non riuscito parte alla scadenza dell'ora.
- **Costo**: 6 transazioni, 0,0058 $ di rete. Il gas avanzato sull'indirizzo (circa 0,04 $) resta lì.

### Seconda prova (2026-12-31, 20 USDC → ETH su Arbitrum): riuscita

- Dal deposito visto all'ETH arrivato: **40 secondi**; arrivati 0,012143 ETH, poco più del previsto (0,012136). Nessuna attesa segnata.
- 4 transazioni (gas, approvazione, swap con Velora, restituzione), **0,0134 $** di rete in tutto.
- Wallet del gas: usciti 0,0467 $, rientrati 0,0346 $, quindi **-0,012 $**. Sull'indirizzo sono rimasti circa **0,033 $** di gas non usato:
  è la perdita più grande, più delle commissioni. Da decidere dopo 3-4 swap (mandare meno gas, o recuperarlo).

## S-3g — Il gas avanzato torna indietro (2026-12-31)

Chiesto e confermato dall'utente dopo il primo scambio riuscito. Mandiamo gas con un margine, perché la rete lo pretende prima di accettare la
transazione: quello che avanza (0,033 $ su 0,046) restava sull'indirizzo, più di tutte le commissioni insieme. Riportarlo costa 0,0007 $ su Arbitrum e
circa 0,004 $ su Ethereum.

- **Quando:** come ultimo passo, dopo uno scambio o un rimborso, se il gas l'abbiamo mandato noi. Chi riceve è già stato pagato: la pagina e i messaggi non cambiano.
- **Quanto:** quello che abbiamo mandato meno quello che è stato speso. Se sull'indirizzo c'è di più, il resto non è nostro e resta lì.
- **Solo se conviene:** almeno tre volte il costo dell'invio. Si prova per tre giorni dalla scadenza dello scambio, quindi rientrano anche i due già fatti.
- **Il signer** impara una firma, `sweep`: la coin della rete, dall'indirizzo di uno scambio al wallet del gas e a nessun altro, mai più del gas firmato per quello
  scambio, una volta sola, dopo lo scambio o il rimborso. Se si comprano SOL, solo dopo la consegna: fino ad allora stanno sullo stesso indirizzo. Mai mentre è in pausa.
- **Nel registro dei costi** compare come *Gas left, back to the gas wallet* e conta tra ciò che è tornato.
- **Resta fuori:** l'affitto dei conti dei token aperti su Solana. E se il motore si ferma proprio tra la firma e il salvataggio, su Solana quell'avanzo resta lì.
- **In produzione** dal 2026-12-31 (11:53 UTC). Un minuto dopo lo sblocco del signer sono rientrati i due avanzi già fermi: 0,0421 $ e 0,0315 $, 0,0007 $ di
  commissione ciascuno. Il secondo scambio, tutto compreso, è costato 0,0141 $ contro i 0,0346 $ chiesti all'utente. Su Solana non è ancora provato.
- **Dopo 3-4 scambi:** con l'avanzo che torna, la parte di gas chiesta all'utente (circa 0,035 $) può scendere verso il costo vero (circa 0,014 $).

## Dopo il terzo swap vero (2026-12-31, 0,01 ETH → 16,2309 USDC su Arbitrum)

Riuscito al primo tentativo. Il deposito è stato visto alle 15:34:57 UTC, lo scambio è partito dopo 15 secondi e la conferma è arrivata dopo altri 7. La pagina però ha
detto "consegnato" solo alle 15:35:48: il motore si era riavviato per una pubblicazione, e comunque aspettava 8 secondi prima di dirlo. Costo: 0,0116 $.

- **La consegna si dice subito**, appena la rete la conferma e il saldo di chi riceve la mostra. I passi nostri (rimborso dell'avanzo, gas) vengono dopo, come prima.
- **Una transazione sola:** su Ethereum e Arbitrum lo scambio paga direttamente chi riceve. La transazione sta quindi sotto lo scambio, e la consegna porta all'indirizzo
  di chi riceve, dove si vede l'arrivo. Su Solana la consegna è una transazione a parte e resta com'era.
- **Chi fa lo scambio lo vede solo l'operatore**, in *Operator*: nei costi, in *Compare the routes* (spostato lì) e in *Swaps of other services*, con il riferimento.
  La pagina Swap e Telegram dicono di scrivere a noi. Se le monete le tiene un servizio esterno, si dice sempre che non le teniamo noi.
- **Quando la pagina sarà pubblica** (S-5) anche le risposte dell'API dovranno smettere di portare il nome del servizio: oggi c'è, ma la vede solo l'operatore.
- **Sul telefono** l'indirizzo sta a tutta larghezza, al centro, fuori dalla linea dei passi.

## Valutato e messo da parte: tutto in una transazione (2026-12-30)
L'utente ha chiesto se servono davvero 5 transazioni per uno scambio da un token (deposito, gas all'indirizzo, permesso, scambio, centesimi che tornano), e se non basta
ricevere direttamente sul wallet del gas. Ricevere lì no: depositi uguali non si distinguono, e un errore toccherebbe i soldi di tutti.

Si può invece far pagare al wallet del gas **una sola transazione** firmata anche dall'indirizzo dello scambio (EIP-7702 con il contratto Calibur di Uniswap su Ethereum e
Arbitrum, un altro *fee payer* su Solana). Provato solo in simulazione sulle reti vere, con chiavi usa e getta e senza mandare niente:

| Rete | Oggi, le 4 nostre | Una sola | Differenza |
|---|---|---|---|
| Arbitrum, USDC → ETH | 580.000 – 786.000 gas | 564.000 – 765.000 | circa −3% |
| Ethereum, USDC → ETH | 818.000 gas | 799.000 | circa −2% |
| Solana, USDC → SOL | non misurato | funziona, 13.000 lamport | l'indirizzo non ha bisogno di SOL |

- **Funziona**, e rifiuta sia chi non è il wallet del gas sia istruzioni cambiate. **Ma non fa risparmiare:** quasi tutto il costo è lo scambio.
- In cambio il signer dovrebbe firmare un tipo nuovo di autorizzazione, i soldi passerebbero da un contratto di altri, e su ogni rete tutti gli scambi farebbero la fila
  dietro al wallet del gas. Su Solana, in quattro prove su conti altrui, una è riuscita, una strada era troppo lunga per una transazione e due si sono fermate per il conto scelto (uno era bloccato) o per un errore di Jupiter non approfondito.
- **Consiglio:** restare come oggi. Da riguardare se le prove vere mostrano passaggi che si bloccano o attese lunghe, o per il SOL che avanza sugli indirizzi di Solana.

## Dopo il quarto swap vero (2027-01-01, 15 USDT → 0,243441646 SOL su Solana)

Il primo su Solana con un indirizzo nostro: riuscito al primo tentativo, 36 secondi dal deposito visto alla consegna, e anche lì l'avanzo di gas è tornato
al wallet del gas. Controllato sulla rete.

- **Il gas trattenuto era troppo:** 0,216 $ su 15, contro 0,002 $ di commissioni vere. Si contava tutto il SOL mandato all'indirizzo, da prima che l'avanzo
  tornasse. **Corretto, da pubblicare:** si contano cinque transazioni con un margine (0,00025 SOL, circa 0,015 $) e, se si compra un token, il conto che si
  apre per riceverlo (0,0008 SOL, circa 0,05 $). Quanto SOL mandiamo e il signer non cambiano.
- **Resta a nostro carico:** il conto del wallet del gas la prima volta che arriva un certo token, e quello di chi riceve se non ce l'ha (circa 0,046 $ l'uno).
- **Il conto del token depositato** lo apre chi manda, a ogni scambio perché l'indirizzo è sempre nuovo: 0,000754 SOL (circa 0,046 $) che restano lì. Si
  possono recuperare chiudendo il conto vuoto. Serve una firma in più del signer, quindi uno sblocco: da decidere con l'utente, anche a chi vanno.

### S-3h — Niente briciole sugli indirizzi usa e getta di Solana (in produzione dal 2027-01-01, 20:49 UTC; provato: i due indirizzi degli scambi dell'utente sono a zero)
Chiesto dall'utente il 2027-01-01: gli indirizzi sono usa e getta, quindi non ci deve restare niente; il preventivo ha già dentro ogni costo; quello che
si recupera non si fa pagare, perché un costo fisso pesa molto su uno scambio da 5 $.

1. **Il conto del token depositato lo apriamo noi**, dal wallet del gas, appena l'indirizzo è pronto. Prima lo pagava chi manda (0,000754 SOL, circa 0,046 $),
   fuori dal nostro preventivo: con il conto già aperto paga solo la commissione della rete.
2. **Alla fine si chiude tutto in una transazione sola**, quella che oggi riporta l'avanzo di gas: chiude il conto del token depositato e quello del token
   comprato, e manda tutto il SOL al wallet del gas. L'indirizzo resta a zero.
3. **Se si manda SOL** quei costi escono dal deposito, quindi ciò che si recupera torna a chi ha mandato, insieme al resto che già gli torna oggi.
   Il SOL messo da parte prima dello scambio scende da circa 0,50 $ a circa 0,15 $: i depositi dei conti si leggono dalla rete invece di usare cifre vecchie.
4. **Se il deposito non arriva**, alla scadenza il conto si chiude e il SOL torna: lo scambio mancato ci costa circa 0,001 $.
5. **Il preventivo** conta solo le commissioni di rete (circa 0,01 $ con un margine). Se chi riceve non ha il conto del token comprato si aggiunge quello
   (circa 0,046 $), scritto nel dettaglio: resta suo, quindi non si può recuperare.

**Signer** (uno sblocco). Due aggiunte strette: dal wallet del gas aprire il conto del token di uno scambio, solo per il suo indirizzo, dentro il tetto di 20 $ al
giorno; nell'ultimo invio, chiudere i conti dell'indirizzo con il SOL che resta all'indirizzo stesso e poi va al wallet del gas (o, se si è mandato SOL, a chi
ha mandato). La rete non lascia chiudere un conto che contiene ancora token.

**Provato** in simulazione sulla rete il 2027-01-01, senza firmare né mandare: apertura 0,000754 SOL; chiusura del conto rimasto dal quarto swap, riuscita.

**Limiti:** prima di aprire Swap a tutti serve un tetto agli indirizzi chiesti e mai usati, perché ognuno tiene fermi 0,046 $ fino alla scadenza. Su Ethereum e
Arbitrum non ci sono conti da aprire; lì può restare meno di quanto costa mandarlo (circa 0,001 $ nel terzo swap).

**Come è stato scritto, e dove cambia dal piano**
- L'indirizzo si mostra subito e il motore apre il conto nei secondi dopo. Se chi manda è più veloce paga lui l'apertura, come prima; se l'apertura non riesce,
  lo scambio va avanti lo stesso. Il motore ci prova solo nei primi cinque minuti.
- Il signer conta ogni apertura per il massimo possibile (0,0021 SOL) dentro i 20 $ al giorno, perché la transazione non dice quanto chiede la rete.
- Su Solana l'ultimo invio si può rifare fino a tre volte, perché lì una transazione persa non blocca le altre. Ogni invio porta al massimo il gas mandato e i
  depositi dei conti che chiude. Su Ethereum e Arbitrum resta uno.
- Un indirizzo con un conto vuoto e senza SOL riceve prima quel poco che serve a chiuderlo, e torna indietro anche quello.
- L'indirizzo di chi riceve serve al preventivo solo per leggere sulla rete se ha già il conto: a nessun servizio viene detto.
- Migrazione 0200 (un nome in più tra i tipi di transazione). Lettura, apertura e chiusura provate anche sulla rete vera con indirizzi pubblici, in simulazione:
  le risposte sono registrate nei test.

**Resta fuori:** il conto del wallet del gas per un token nuovo (0,046 $ una volta sola, resta nostro); i token mandati per sbaglio o troppo pochi per valere
l'invio, che tengono aperto il loro conto.

**Aggiunto il 2027-01-01, chiesto dall'utente:** anche quando si manda SOL il preventivo scrive quanto costa aprire il conto di chi riceve. La cifra che arriva non
cambia, perché quel costo esce dal SOL messo da parte; quindi ne torna indietro di meno.

**Prove:** test di motore, signer e prezzo; poi 5 $ USDT → SOL e 5 $ SOL → USDC, con l'indirizzo a zero alla fine. Lo stesso passo svuota anche l'indirizzo del quarto swap.

### S-3i — Le coin sbagliate tornano da sole (messa da parte dall'utente il 2027-01-01: per ora chi sbaglia ci scrive)
Oggi chi manda troppo, troppo poco o troppo tardi riceve indietro le sue coin da solo. Chi manda **un'altra coin** no: la notiamo solo se è quella comprata, ETH o
SOL, solo a scambio scaduto, e per renderla serve la frase, a mano.

1. **Si vede ogni token** arrivato all'indirizzo, anche prima della scadenza. Su Solana basta una lettura che facciamo già; su Ethereum e Arbitrum serve chiedere
   l'elenco dei token dell'indirizzo a un fornitore.
2. **Torna da sola** all'indirizzo di rimborso fissato all'apertura, se vale più del costo di rete. Sotto quella cifra resta lì, e la pagina lo dice.
3. **La pagina e Telegram** dicono quale coin è arrivata e che sta tornando.
4. **Token sconosciuti o di spam** non si toccano: si rende solo ciò che ha un prezzo; il resto lo decide l'operatore.
5. **Signer** (uno sblocco): il rimborso vale per qualunque token, sempre e solo verso quell'indirizzo. La coin comprata si può rendere così solo se
   nessuno scambio è stato firmato, altrimenti spetta a chi riceve.

**Resta a mano, con la frase:** le coin mandate su una rete che non serviamo (per esempio USDC su Base allo stesso indirizzo). Le chiavi sono nostre, quindi non sono perse.

### S-3j — La commissione vera (chiesta dall'utente il 2027-01-01, in produzione dal 2027-01-02, 00:01 UTC)
Swap era ancora aperto solo all'operatore: la commissione la pagava lui a se stesso, per vedere se i conti tornano.

1. **Parte quando l'operatore salva il suo wallet** in *Operator* → *Our fee*, con la passkey. Prima di allora nessuno paga niente, su nessuna strada. Per spegnerla
   si mette la percentuale a zero. Vale dal prezzo successivo: uno scambio già aperto paga quello con cui è stato aperto.
2. **Dove arriva.**
   - Scambi con il nostro indirizzo: nel **wallet del gas**, nella coin mandata, insieme al gas anticipato. I due importi restano scritti separati.
   - NEAR Intents e Relay: su un conto presso di loro intestato al **wallet Ethereum dell'operatore**. NEAR la tiene nella coin mandata, Relay in USDC.
     Da Relay si ritira su relay.link/claim-app-fees firmando con quel wallet. Il ritiro da NEAR è da provare: la sua documentazione non lo spiega.
3. **NEAR Intents tiene metà** di quello che chiediamo: per lasciarci l'1% ne chiede il 2%. Oltre il 2,5% per noi esce dalla scelta, perché il suo massimo è 5%.
4. **La pagina lo dice:** riga *Our fee* con la percentuale e l'importo, già compreso nel prezzo mostrato. Dal 2027-01-02, su richiesta
   dell'utente, non c'è più né nel preventivo né nel riepilogo: si vede quello che arriva, già al netto.
5. **I nostri conti:** in *What the swaps cost* la commissione ha una voce sua, così non nasconde se il wallet del gas ci rimette.
6. **Niente commissione** sui centesimi del wallet del gas trasformati in gas, e su un rimborso.

**Il signer non cambia:** niente riavvio e niente sblocco. Migrazioni 0201 e 0202: cadono i due vincoli che tenevano la commissione a zero.

**Da sapere:** la quota dei referral si calcola anche se il nostro invio non riesce e la commissione torna a chi ha scambiato. È raro, e si paga a mano: si vede nei costi.
Relay, per scambi sulla stessa rete, prende la commissione solo se supera 0,025 $.

### S-3k — Quello che torna conta nel confronto, e Swap per tutti (in produzione dal 2027-01-02, 00:45 UTC)
1. **Il difetto:** chi manda SOL o ETH a un nostro indirizzo ne lascia una parte da parte per il gas, e quella non usata gli torna. Il confronto la contava come persa,
   quindi le nostre strade sembravano più care. Su 0,1 SOL erano circa 0,0023 SOL (0,14 $), il 2,4%. Ora si ordina per quello che arriva **più** quello che torna.
   La stima sta bassa: conta più transazioni di quelle vere. La pagina lo dice nella riga *Comes back to you*, e *You receive* resta quello che arriva davvero.
2. **Swap per tutti i conti**, come chiesto dall'utente ([ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md), sezione 6). Restano all'operatore: commissione, servizi, wallet
   del gas, frase, costi e registro dei referral. Il link *Invite and earn* lo può chiedere chiunque, e vale solo se l'operatore lo approva.
3. **Protezioni:** 20 indirizzi al giorno chiesti e mai usati per spazio, e 60 richieste al minuto per indirizzo di rete ai servizi.
4. **Iscrizione senza invito**, con un interruttore che nasce spento ([ADR 0014](../adr/0014-inviti.md)). Migrazioni 0203 e 0204. Il signer non cambia.

### S-3l — Il minimo vero nel messaggio (2027-01-02)
Chiesto dall'utente: TRX → LTC sotto i 100 $ rispondeva solo "troppo piccolo". Il minimo lo mette NEAR Intents, l'unico che consegna LTC: lo chiama
"limite temporaneo", ma c'era già il 2026-12-26 ([S-1](fase-swap.md)): 100 $ su TRX e USDT che partono da Tron, verso qualunque coin. Le altre 12 reti con un prezzo di prova riuscito non lo hanno. Ora la
pagina scrive il minimo nella coin da mandare e in dollari, per esempio *about 354 TRX ($100.00)*, arrotondato per eccesso. Lo dicono NEAR Intents (in dollari, o
in unità della coin mandata) e Chainflip; gli altri servizi no, e lì resta la frase di prima. Con più minimi si mostra il più basso.
