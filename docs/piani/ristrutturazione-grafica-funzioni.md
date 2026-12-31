# Ristrutturazione grafica — elenco delle funzioni da conservare

- **A cosa serve:** alla fine di ogni passo del [piano](ristrutturazione-grafica.md) si spunta la parte che riguarda le pagine toccate. Se manca una riga, il passo non è finito.
- **Da dove viene:** da tutti i testi, i pulsanti e i comandi scritti nel codice del web al 2026-12-29, file per file. Chi aggiunge una funzione nel frattempo aggiunge qui la riga.
- **Controllo automatico:** prima e dopo ogni passo si estraggono dal codice tutti i testi e i comandi delle pagine toccate e si confrontano. Ogni riga sparita va spiegata.
- **(op)** = lo vede solo l'operatore.

## Vale in tutte le pagine
- [ ] **Totale cliccabile:** dollari, euro, bitcoin. Cambia tutti i valori della pagina, si ricorda, e i punti passati usano il cambio di allora.
- [ ] **Percentuali cliccabili:** variazione del periodo e variazione di ogni coin passano da % a importo e viceversa. La scelta si ricorda e vale per tutte le righe.
- [ ] **Grafici:** periodo ricordato pagina per pagina; valore sotto il dito, il mouse o le frecce della tastiera; tabella per chi usa un lettore di schermo.
- [ ] **Tornando indietro** la pagina è come la si era lasciata: elenchi aperti, filtri, ordinamento.
- [ ] **Wallet scelto in alto a destra:** resta scelto passando da una sezione all'altra.
- [ ] **Telefono:** schede che si scorrono col dito e restano in alto; pannelli che salgono dal basso; niente scorrimento laterale a 390 px.
- [ ] Passkey chiesta dove è chiesta oggi, né più né meno. Pulsanti spenti che dicono perché.
- [ ] **Errori:** ciò che è già letto resta, con *Could not refresh* (o *Could not load*) e *Try again*, che riprova tutto quello che manca nella pagina.
- [ ] Stati di attesa, vuoto ed errore di ogni riquadro; link agli explorer; pulsanti *Copy* con la conferma.

## Passo 2 — Cornice
- [x] Cinque voci: Portfolio, Agents, Swap, Earn, Smart Money (*Market* quando cambia la pagina).
- [x] Sul computer le schede della sezione aperta stanno nel menu a sinistra; sul telefono restano in alto e si scorrono col dito.
- [x] Selettore dei wallet: *All wallets*, i seguiti con il valore, quelli gestiti in Agents ("not in the total"), *+ Add or manage wallets*.
- [x] Rotella di aggiornamento **(op)**: ambra mentre legge, con cosa sta leggendo; riga di avanzamento che sparisce da sola.
- [x] Menu dell'account: Wallets, Telegram alerts, Security, Invite people, Admin **(op)**, Sign out.

## Passo 3 — Portfolio
**Overview**
- [x] Totale, variazione del periodo, grafico 1D / 7D / 30D / 90D / 1Y / All.
- [x] *Updated…* e *About this chart*, con il punto ambra quando c'è qualcosa da sapere; riga degli avvisi airdrop.
- [x] Riga gialla con le reti che hanno fondi e non si leggono da oltre 3 ore, e da quando. Nessuna data se ci sono solo saldi a mano.
- [x] Elenco coin: ricerca (trova anche le piccole), scelta **24h / P&L**, *Hide under $0.10 (n)*, prime 10 e *Show all*, token nascosti (spam, senza prezzo), coin senza prezzo ancora.
- [x] Clic sulla riga: pagina della coin. *Networks* (prime 6, poi tutte). *Wallets* (clic: solo quel wallet).
- [x] *Recent activity* con *See all*; ingresso ad *Analytics* dal pulsante a torta accanto al totale.
- [x] Vista di un solo wallet: rete, etichette, indirizzo con *Copy*, ultimo controllo, *Show all wallets*.
- [x] Primo uso: *No wallets yet*, *Add a wallet*, primo controllo in corso.

**Analytics**
- [x] *Profit and loss*: valore, costo, realizzato; barre per coin, dentro la tabella; tabella di tutte le coin ordinabile (valore, P&L, realizzato), con prezzo medio e costo.
- [x] *Composition*: coin più grande, prime cinque, diversificazione, stablecoin, tipi di coin, dove sono, quanto lavora in Earn.
- [x] *Network fees*: totale, 30 giorni, per transazione, fallite, per rete, per mese.

**Activity**
- [x] Filtro per rete e per coin, micro-transazioni, spam; giorni con il totale; *Load older*.
- [x] Clic su uno scambio: quanto vale oggi rispetto a non averlo fatto. Link *view*, commissione, importi non verificati.

**Pagina di una coin**
- [x] Linea o candele, periodi, *Live*, fonte, livelli dei propri prezzi, prezzo sotto il dito.
- [x] P&L (prezzo medio, costo, realizzato, parte senza storia), *Where you hold it*, attività (con *See all*: Activity già filtrata su quella coin), suggerimento Earn, *Smart money* sulla coin.

**Wallets** (fino al 2026-12-31 *Wallets and exchanges*; il totale in alto tolto su richiesta dell'utente, restano i totali dei gruppi)
- [x] Copia dell'indirizzo accanto a ogni wallet, e nel selettore dei wallet in alto.
- [x] *Add* con Wallet / Exchange / Manual: riconosce indirizzo, xpub, nome ENS o account, dice se c'è già, nome ed etichette.
- [x] Wallet seguiti: ricerca, *Edit*, *Delete*. Exchange con chiave di sola lettura e stato della chiave. Voci a mano con quantità e data.
- [x] Wallet gestiti con il rimando ad Agents.

**Spariti di proposito** (dal confronto dei testi prima e dopo): le barre che affiancavano valore e costo, perché
le due cifre sono scritte; il riquadro che compariva toccando una barra, perché quelle cifre ora sono nella riga. Il 2026-12-30, su richiesta
dell'utente: sul telefono, le schede *Overview / Analytics / Activity*, sostituite dal pulsante a torta e da *See all* (e *← Portfolio* per tornare); nel menu del computer restano, e *Manage wallets* in "Where it is" (resta nel
selettore dei wallet e nel menu dell'account).

## Passo 4 — Agents
**Overview**
- [x] Prima volta: *Before you start*, accettazione dei rischi, *Turn on Agents*.
- [x] Valore, *Open PnL*, *Free to trade*, *Live bots, today*.
- [x] Posizioni aperte (prezzo, distanza dalla liquidazione, *No stop loss*) e ordini limite in attesa; DEX che non si leggono.
- [x] Bot attivi (una riga ciascuno: posizione e prezzi sono nella scheda *Bots* e nella pagina del bot), elenco dei wallet, ultimi movimenti: *Transfers* / *Closed positions*.
- [x] Avvisi: signer bloccato, tutto in pausa.

**Wallets**
- [x] **Elenco di tutti i wallet**, una scheda ciascuno: nome, scopo, in pausa, bot, valore, variazione, reti. Si entra nel wallet, non in un grafico.
- [x] *Import*, *Create wallet* (24 parole, scaricabili, due parole da confermare). Wallet da confermare: *Confirm words*, *Discard*.
- [x] *Withdrawal addresses*: rete, indirizzo, nome, attesa di 24 ore, *Remove*, wallet seguiti già presenti.
- [x] *Stop everything* in fondo: *Pause all*, *Resume all*, *Flatten all* con conferma.

**Pagina di un wallet**
- [x] Nome, scopo, *Imported*, *Running* o *Paused*, *Live*; totale, variazione, profitto; soldi in viaggio.
- [x] Menu: *Pause / Resume*, *Edit*, *Export*, *Delete*, indirizzi EVM e Solana, date.
- [x] **Spot | Perp** con il valore di ognuno; la scelta si ricorda.
- [x] Bot su quel wallet; grafico del valore con i periodi.

**Spot**
- [x] *Send* (coin, destinazione fra i propri wallet e gli indirizzi pronti, *Max*, commissione), *Receive* (rete, QR, copia), *Swap*.
- [x] *Swap*: *Now* / *Limit* / *Stop loss*, inverti, *Max slippage*, prezzo minimo, attesa massima, percorso, commissione, aggiornamento del prezzo.
- [x] Schede *Holdings* e *Activity*. Dal 2026-12-31 *Activity* contiene anche ciò che stava in *Sends* e *Swaps*: in alto *Under way* con ciò che non è finito e gli ordini in attesa (con *Cancel*), sotto tutto il resto in ordine di data, con destinatario, prezzo atteso e minimo, exchange usato e motivo di un errore. Sul telefono se ne vedono 5, il resto con *Show more*.

**Perp**
- [x] Scelta del DEX con il valore su ognuno; si ricorda. Su Arch: *Open account*, deposito da cinque reti, prelievo e i suoi avvisi; l'indirizzo del wallet su Arch sta in *Deposit* e nel menu ⋯.
- [x] *Trade* / *Enable trading*, *Deposit*, *Withdraw*, *Spot ↔ Perp* (Hyperliquid). Valore o *Spot USDC*, libero, margine usato, *Testnet*.
- [x] *Positions (n)*: dimensione, ingresso, prezzo ora, PnL in USDC e %, liquidazione, uscite, *TP / SL*, *Close* (tutto o una parte, a mercato o limite).
- [x] *TP / SL*: aggiungere, spostare, togliere; quota di posizione per ognuno; trailing stop, pareggio, orario di chiusura.
- [x] *Orders (n)*: *Edit*, *Cancel*, ordini passati. *History*: realizzato, commissioni, funding, % sul margine, durata.
- [x] *Liquidation guard* (etichetta accanto a *Trading on*, si apre con un tocco): avviso, riduzione, quanto chiudere. *Flatten* con conferma.

**Ordine**
- [x] Tutti i mercati del DEX, prezzo dal vivo, grafico con i periodi e le linee di ingresso, uscite e liquidazione: tutto dentro *Trade*, con la ricerca fra i mercati.
- [x] *Long / Short*, *Market / Limit*, *Post only*, dimensione in USDC o in coin, 25 / 50 / 75 / *Max*, leva.
- [x] Più obiettivi e più stop, a prezzo o in %, ognuno per una parte; trailing stop in % o USD con partenza; pareggio; orario di chiusura.
- [x] Rischio e guadagno, margine, liquidazione, prezzo peggiore, avvisi, posizione già aperta sommata al nuovo ordine.

**Bots**
- [x] *Your bots* attivi e fermati; catalogo con risultati e *Start a bot*; tre fasi *Backtest / Paper / Live*; ingresso al Lab **(op)**.
- [x] Avvio: DEX, wallet, mercato, budget, rischio, direzione, cosa permette la passkey, simulato o vero.
- [x] Pagina del bot: risultato, oggi, posizione, cosa aspetta, grafico, capitale, operazioni, ordini, diario.
- [x] *Pause*, *Resume*, *Stop* (chiudere o lasciare la posizione), *Renew mandate*, *Switch to version*.
- [x] Pagina della strategia: risultati per mercato, come opera, *You can lose money*.

**Lab (op)**
- [x] Risultato finora, prove attive, *For you*, *Next step*; gruppi Trading, Funding, Airdrop points, Swaps; *Finished*; *New trial*; bot in pausa con *Resume all*.
- [x] Ogni prova: che cosa si vuole sapere, esempio, quanto manca, *Stop this trial*. Pagine di funding, coin basket, points plan, Ichimoku, limit orders, swap comparison.
- [x] Strategia: fasi, backtest (avvio e dettagli), *Update results*, *Retire*, bot in corso e fermati.
- [x] *Trade ideas*: in attesa, aperte, finite, "Does your choice help?"; dettaglio con pro e contro, *I'd take it* / *Pass*, ordine vero già compilato.
- [x] *Eye test*: mazzi, domanda, linee sul grafico, *Long / Short / Pass*, motivo, esito, risultati.

## Passo 5 — Earn e airdrop
- [x] *Overview*: in Earn ora, guadagnato, idea migliore, per tipo, guadagno al giorno, idee migliori.
- [x] *Positions*: filtro per tipo, piccole nascoste, entrate del periodo, rendimento, *Health factor*, premi da ritirare, power down.
- [x] *Ideas*: per coin, *Your networks* / *Other networks* / *Similar coins*, importo, *Trust*, *Hide*, *Manage*; *Find a pool* con tutti i filtri e l'ordinamento; campagne.
- [x] *Airdrops*: i miei, opportunità, finiti, avvisi con *Dismiss*, premi su Merkl.
- [x] Scheda di un airdrop: giudizio, rischi, compiti, link con referral, *My farming* (punti, costo per punto, storico), *My trading*, *My activity*, *My setup*, dati del progetto, scadenze, cronologia, piano punti.
- [x] **(op)** *Radar*, candidato, revisione dei post, unione dei doppioni, *Add from text*, *New card*, modifica, logo, *Publish*, *Back to draft*.

Sul telefono (2026-12-31) *Overview* e *Positions* sono una pagina sola. Il filtro per tipo è il tipo che si apre; *Top ideas* è la riga di *Ideas*; "Since …" e la cifra del prestito
più a rischio non ci sono, ma *Lending* dice quanti prestiti sono da guardare e la cifra è nella posizione.

## Passo 5 — Smart Money, poi Market
Le schede cambiano con il blocco 4 delle [sistemazioni](fase-sistemazioni.md). Qui c'è quello che oggi esiste: ciò che si toglie lo decide quel piano, non la grafica.
- [x] **News channels (op)**, in *Admin* (all'inizio *Sources*, da *News*; spostata su richiesta dell'utente il 2026-12-31): canali con interruttore, tenute e scartate in 7 giorni, ultimo post, togliere; aggiungere con l'anteprima degli ultimi post.
- [x] **News (op)**, prima scheda: notizie in apertura (sul telefono si scorrono col dito, sul PC una grande e le altre accanto); filtri per argomento e *My coins* **tolti su richiesta dell'utente il 2026-12-31**, con la *i*; elenco per giorno;
      pannello di una notizia con i link ai post; *Left out* con il motivo; riga dei post in attesa; pulsante delle informazioni.
- [x] Umore: Fear & Greed, dominanza, volatilità, liquidazioni, stablecoin, domanda USA, Fed, opzioni, con la spiegazione di ognuno.
- [x] Segnali ora e "Do the signals work?".
- [x] Trader contro folla (spostato in *Coins*).
- [x] **Tolto su richiesta dell'utente (2026-12-31).** *Following*: *Follow a wallet*, elenco, mosse con filtri (importanza, fonte, tipo, dimensione), *Load older*.
- [x] **Tolto su richiesta dell'utente (2026-12-31).** *Discover*: stile, direzione, dimensione, solo Nansen, solo vault, bot, ordinamento.
- [x] *Coins* e pannello della coin: funding, open interest, chi è long, liquidazioni, scommessa dei migliori trader (l'elenco di chi la tiene è tolto).
- [x] **Tolta su richiesta dell'utente (2026-12-31).** Pagina del trader: PnL e conto nel tempo, posizioni, storie, statistiche, vault, nome e nota, *Follow* / *Stop following*.

## Passo 5 — Swap (per ultima)
- [x] Scelta della coin con ricerca anche per contratto, reti, inverti, quantità; tasso, minimo, differenza dal mercato, tempo.
- [x] Indirizzo di arrivo e di rimborso con controllo (*Paste* **tolto su richiesta dell'utente il 2026-12-31**: il browser gli nega la lettura degli appunti); *Review the swap*; *Get the deposit address*.
- [x] Swap aperto: QR, indirizzo con *Copy*, importo esatto, scadenza, stato, riferimento; elenco dei propri swap.
- [x] *My wallets* nei due campi (**nuovo**); swap a passi con le transazioni, che dalla riga passano nel pannello.
- [x] *Compare the routes* **(op)**: tutte le strade, quanto resta a noi, con o senza la nostra commissione. Dal 2026-12-31 in */swap/operator*.
- [x] Pagina *Operator* **(op)**: frase, *Pause* / *Resume*, gas per rete e dove mandarlo, limiti, gas restituito e *Turn into*, *Our fee*, fornitori accesi e spenti, *Who to pay* (approva, ferma, segna pagato, quota), costi di ogni swap con transazioni e intoppi.
- [x] *Invite and earn*: chiedi il link, copia, cambia indirizzo, da ricevere, ricevuto, pagamenti. Pagina dell'invito.

## Passo 5 — Account
- [x] *Security*: passkey, *Add a device* con QR, codici di recupero, sessioni, attività, registro del workspace con la verifica.
- [x] *Telegram alerts*: collega, scollega, un interruttore per categoria. *Invite people*: crea, copia, revoca, stato.
- [x] *Admin* **(op)**: signer (imposta, sblocca, blocca, cambia frase), sistema (lavori, code, servizi esterni), scansioni, backup, workspace.
- [x] Ingresso con passkey o codice di recupero, primo accesso, aggiunta di un dispositivo.
