# Prove da fare (aggiornato il 2026-12-29)

Le prove che può fare solo l'utente, dall'app e con importi piccoli. Le voci già riuscite non ci sono: sono state controllate negli
ordini e nelle operazioni di produzione il 2026-12-27. Fatta una prova, si spunta con la data. Se qualcosa viene rifiutato ci si ferma e
lo si dice in chat, senza riprovare più volte.

## 1. Imperial senza i limiti della prova: fatto il 2026-12-27
- [x] Posizione BTC aperta e aumentata, take profit su metà accettato, 50% chiuso e poi il resto, stop e take profit spariti da soli, un
      limite lontano annullato. Controllato negli ordini e nello storico di Imperial: quantità giuste al lotto e metà margine restituito.
- [ ] Vedere **scattare** un take profit o uno stop su una parte, quando capita.

## 2. Ordini sugli altri DEX
- [ ] **Trailing su una parte** della posizione, meglio su Hyperliquid: quando scatta, il resto deve restare aperto. È l'errore corretto il
      2026-12-27, mai rivisto con un ordine vero.
- [ ] **Pacifica: due stop da metà posizione** (servono almeno 25 $); spostarne uno e controllare che l'altro resti.
- [ ] **Pacifica: chiudere metà a un prezzo limite.**
- [ ] **Pacifica: un prelievo** verso il wallet. Non è mai stato fatto.
- [ ] Facoltativo: *stop a pareggio* e *chiusura a un'ora*, finora mai arrivati a scattare.

## 2b. Arch: entrare e uscire
Un wallet creato nell'app con la frase, pagina del wallet → *Perp* → *Arch*.
- [x] **Enable:** fatto il 2026-12-27. Conto salvato, e Arch ha mandato 0,001 ARCH da solo, più di quanto serve per prelevare.
- [x] **Versamento di 11 USDC da un'app esterna:** fatto il 2026-12-27, accreditato.
- [x] **Prelievo di 11 USDC** verso il wallet stesso, su Arbitrum: fatto il 2026-12-27, arrivati 10,90 in mezzo minuto. La riga *on its way* restava
      però accesa per una ventina di minuti: corretto lo stesso giorno, da rivedere al prossimo prelievo.
- [ ] Facoltativo, dal giorno dopo: un prelievo verso un indirizzo della rubrica.

## 2c. Arch: i primi ordini
Due giri fatti dall'utente, il 2026-12-27 (23:34–23:45 UTC) e il 2026-12-28 (01:21–01:25 UTC), senza errori. Un ordine che apre vale almeno 5 USDC;
il tetto di 20 è tolto con la 9-6c, e dopo il suo deploy vale quello di 500.
- [x] **Deposit**, poi **Enable** (con la passkey): in alto compare *Trading on*.
- [x] **Apri** BTC a mercato: eseguito in due secondi. Stop, take profit e trailing sono stati messi dopo.
- [x] **Apri** a mercato con lo stop già scritto nell'ordine: deve comparire sotto la posizione dopo pochi secondi.
- [x] **Sposta lo stop** (*TP / SL* → *Edit price*) e aggiungi un take profit.
- [x] **Ordine a limite lontano** dal prezzo, con uno stop: poi annullalo. Deve sparire anche lo stop.
- [x] **Chiudi** tutto: stop e trailing spariti da soli.
- [x] **Chiudi** metà. Lo stop resta grande come l'ordine di partenza, ma può solo chiudere quello che c'è.
- [x] **Uno stop che scatta:** il 2026-12-28 alle 02:27 UTC, a 48.577 contro i 48.587 chiesti. Posizione chiusa, trailing e altro stop spariti da soli.

## 3. Swap con un prezzo
- [ ] Un **limit buy** o **limit sell** vicino al prezzo, fino all'esecuzione.
- [ ] Uno **stop loss** su uno swap, fino all'esecuzione.

## 3b. Pagina Swap e Airdrops dentro Earn (online dal 2026-12-28)
Per queste tre non servono fondi.
- [ ] **Swap:** scrivi un importo e due coin. Dopo pochi secondi compare quanto arriva, e in *Operator* → *Compare the routes* si vede ogni strada.
- [ ] **Indirizzi:** incolla un indirizzo di una rete sbagliata. La pagina deve dirlo.
- [ ] **Earn → Airdrops:** ci sono tutte le schede di prima, e dal telefono si trovano facilmente.

## 3c. Il primo swap vero (online dal 2026-12-29)
Importi piccoli, circa 20–30 $, e un wallet tuo come indirizzo di rimborso. Uno alla volta: si parte dal secondo solo se il primo è arrivato.
Fatti dall'utente il 2026-12-29: due scambi, entrambi con NEAR Intents, arrivati in 3 minuti e in 1 minuto e mezzo con lo 0,07% in meno del
previsto. Nel secondo *The price moved* si ripeteva: era il preventivo di Relay, corretto lo stesso giorno (piano S-3, "Relay").
- [x] **Da una rete veloce**, per esempio USDC su Arbitrum → SOL. La riga deve passare da *Waiting for your deposit* a *Delivered*, con gli
      avvisi su Telegram, e l'importo arrivato deve essere vicino a quello promesso.
- [ ] **Con l'altro servizio:** la pagina sceglie da sola il migliore, quindi serve un'altra coppia. LTC passa solo da NEAR Intents.
- [ ] **Un rimborso:** su uno scambio di NEAR Intents manda meno del dovuto. Le coin devono tornare all'indirizzo di rimborso: può volerci
      fino a tre giorni, e la rete si tiene il suo costo.
- [ ] **La percentuale:** *Operator* → *Our fee* → *Change*. Si va da 0 a 10. Il confronto deve cambiare; gli
      scambi restano senza commissione. Sopra il 2,5% NEAR Intents esce dall'elenco, con il motivo accanto al nome.
- [ ] **I fornitori** (online dal 2026-12-29): *Operator* → *Providers*. Spegnine uno: deve sparire dal confronto e finire in
      *Turned off*. Per riaccenderlo serve la passkey.

## 3d. La pagina Swap nuova (online dal 2026-12-29)
Dal telefono e dal PC, senza fondi.
- [ ] **Scelta della coin:** cerca "usdc", poi tocca una rete. L'elenco deve restringersi.
- [ ] **Rimborso:** da USDC su Arbitrum a ETH la spunta è già attiva e basta un indirizzo. Con BTC → ETH ne chiede due.
- [ ] **L'elenco grande** (online dal 2026-12-29): cerca una coin che usi, per esempio DOGE o ETH su Base, e fai scorrere la riga delle reti.
      Mancano loghi o coin che ti servono?
- [ ] **Avviso sul prezzo** (online dal 2026-12-29): scegli una coin poco scambiata e un importo grande. Se si perde il 3% o più, deve comparire un avviso.
- [ ] **Sul PC:** la pagina nuova, più larga, con costo e tempo sempre in vista. Le reti scorrono con le frecce.
- [ ] **Sei reti nuove** (Sui, Aptos, Cardano, Zcash, Bitcoin Cash, Dash): il campo riconosce il tuo indirizzo? Se vuoi, uno scambio piccolo.
- [ ] **Un token qualsiasi** (online dal 2026-12-29): in *You receive* cerca "wbtc", poi "pepe". Sotto *More tokens* ogni riga ha il suo contratto, e chi
      ha lo stesso nome di un altro porta un avviso.
- [ ] **Solo scambi possibili** (online dal 2026-12-29): cambia più volte cosa mandi e cosa ricevi. Trovi ancora una coppia senza prezzo?
- [ ] **Ricerca** (online dal 2026-12-29): cerca "btc". Devono restare solo le coin con BTC nel nome, e sopra solo le loro reti.
- [ ] **NEAR, Starknet, XRP e Stellar** (online dal 2026-12-29): il campo riconosce il tuo indirizzo, se ne hai uno?
- [ ] **È chiara?** Si capisce senza spiegazioni cosa mandi, cosa ricevi, quanto costa e in quanto tempo?

## 3e. Lo scambio con un indirizzo nostro (online dal 2026-12-30)
Il signer va sbloccato. Una prova alla volta, circa 20–30 $.
- [x] **La frase:** confermata il 2026-12-30.
- [x] **Il gas:** mandato dall'utente il 2026-12-30.
- [ ] **WBTC su Arbitrum** (online dal 2026-12-30): si può scegliere come coin da mandare, per esempio WBTC → USDC.
- [ ] **Un token su Arbitrum:** USDC → ETH. In *Operator* → *What the swaps cost* si vede chi ha fatto il cambio.
- [x] **USDT → SOL su Solana, circa 5 $**, fatta il 2027-01-01: arrivata in 1 minuto e 45 secondi dall'apertura, indirizzo a zero. Com'era: aspetta qualche secondo prima di mandare. Il tuo wallet deve chiederti solo
      la commissione della rete, e alla fine l'indirizzo dello scambio deve restare a zero.
- [ ] **SOL → USDC su Solana con il nostro indirizzo.** Provata il 2027-01-01 (SOL → USDT, arrivata), ma la strada migliore era NEAR Intents: per provare la nostra spegni NEAR e Relay in *Operator*. Si può fare insieme alla commissione: qui il gas esce dal deposito, e quello che avanza torna a chi ha mandato. L'indirizzo resta a zero.
- [x] **L'indirizzo del quarto swap** (15 USDT → SOL del 2027-01-01): svuotato da solo dopo lo sblocco, è a zero.
- [ ] **Un rimborso:** manda meno del dovuto. Dopo 10 minuti le coin devono tornare.
- [ ] **La pausa:** *Pause*, poi chiedi un prezzo. La pagina deve proporre un servizio, non noi.
- [ ] **Il gas che torna** (quando S-3e-2 è online): 20–30 USDC → ETH su Arbitrum. Pochi centesimi di USDC devono arrivare
      nel wallet del gas, e *Gas paid back by the swaps* li conta.
- [ ] **Quanto è costato:** *Swap* → parte dell'operatore → *Every transaction, and what it cost*. Entro un paio di minuti dalla
      fine dello scambio ogni riga deve avere un costo. Si capisce dove vanno i centesimi?
- [ ] **I centesimi che diventano gas** (online dal 2026-12-30; serve qualche dollaro in un token nel wallet del gas): *Turn into ETH* in *Gas paid back by
      the swaps*. Lo scambio compare in *Your swaps* segnato *Gas wallet*, e alla fine il gas del wallet è salito.
- [x] **La commissione con il nostro indirizzo**: 20 USDT → SOL del 2027-01-02, 0,20 USDT arrivati nel wallet del gas.
- [ ] **La commissione dritta ai tuoi wallet** (quando S-6a è online, dopo aver sbloccato il signer): *Swap* → *Operator* → *Our fee*, scegli anche il wallet **Solana**, uno che
      abbia già un po' di SOL. Poi due scambi da circa 10 $: USDC → SOL su Solana e USDC → ETH su Arbitrum. La commissione arriva nei tuoi due wallet e il gas nel wallet del gas.
- [ ] **Ritirare la commissione** da NEAR Intents e da Relay: uno scambio da circa 10 $ con ognuno, poi *Waiting at the services* → *Withdraw*, con il wallet Ethereum salvato.
      Quella di NEAR va provata prima di aprire Swap ad altri.
- [ ] **Quello che torna** (online dal 2027-01-02): scegli SOL → USDT, 0,1 SOL. La riga *Comes back to you* si capisce?
- [ ] **Il minimo** (online dal 2027-01-02): TRX → LTC, 50 TRX. Il messaggio dice il minimo in TRX e in dollari, senza aprire niente.
- [ ] **Con un altro conto** (online dal 2027-01-02): *Swap* c'è nel menu, senza *Operator*. Fai uno scambio piccolo: si vede solo in quel conto.
- [ ] **Iscriversi da soli** (quando il sito è chiuso agli utenti interni): menu del conto → *Sign-up and invites* → accendi *Anyone can create an account*.
      Dal telefono di un'altra persona la pagina di accesso mostra *Create an account*.
- [ ] **Uno swap di Agents su Solana**, anche piccolo: il signer ora accetta un solo tipo di percorso di Jupiter.

## 3g. THORChain (per tutti i conti, con la commissione)
Da un wallet tuo, non da un exchange. Niente da sbloccare. Le prove vanno fatte subito: da quando salvi l'indirizzo lo possono usare anche gli altri conti.
- [ ] **Il tuo indirizzo THORChain:** *Swap* → *Operator* → *Our fee* → *THORChain* → *Choose*. Comincia con thor1 e deve essere di un wallet tuo (per esempio
      Keplr, Vultisig o Ledger), non di un exchange. Finché non c'è, THORChain è spento per tutti.
- [ ] **10 $ di TRX → LTC** (circa 36 TRX): la pagina dà un importo preciso, per esempio 35,902172 TRX. Copialo con *Copy amount* e mandalo così com'è,
      entro 30 minuti. I LTC dovrebbero arrivare in pochi minuti, e circa 0,10 $ di RUNE nel tuo wallet THORChain.
- [ ] **L'importo sbagliato apposta**, dopo la prima: apri un altro scambio da 10 $ e manda 1 TRX in meno, con le stesse cifre finali cambiate a caso.
      I TRX devono tornare al tuo wallet, meno il costo della rete. Nella pagina lo scambio resta in attesa: è normale. C'è una piccola possibilità
      che quelle cifre siano di un altro, e allora non tornano.

## 3f. I referral di Swap (online dal 2026-12-30, senza soldi)
*Swap* → *Invite and earn*. I conti segnano zero finché gli scambi sono senza commissione.
- [ ] **Il tuo link:** scrivi un tuo indirizzo e premi *Ask for my link*. Copialo e aprilo: si capisce cosa succede a chi arriva?
- [ ] **Approvare un link:** in *Operator* → *Who to pay* la persona è segnata *To approve*. Aprila e premi *Approve*: chiede la passkey, e l'avviso di attesa sparisce dal link.
- [ ] **Who to pay:** la pagina ha tutto quello che ti serve per pagare a mano?

## 4. Bot
- [ ] **Primo bot live** su Hyperliquid, dal 2026-12-30 e solo se l'utente lo decide: [come farlo](piani/fase-agents-4.md), "Le prove".
      I bot live su Pacifica vengono dopo.

## 5. Da guardare, senza spendere
- [ ] **Lab** con i nomi nuovi delle prove: si capisce?
- [ ] **Telefono Android**, app installata: il tocco dopo la correzione del 2026-12-08.

## 5b. Eye test: la prova dell'occhio (senza soldi)
Agents → Lab → *Eye test*, dal telefono o dal PC. Pubblicato il 2026-12-28.
- [ ] **Practice**, 10 domande che non contano: grafico con le dita, stop e obiettivo, *+* e *−*. È la prima volta su un telefono vero.
- [ ] **Bounces after sharp moves**, 200 domande, anche poche al giorno. Il verdetto si legge solo alla fine.
- [ ] Dopo, se si vuole: **Breakouts**, altre 200.

## 5c. Avvisi di trading (senza soldi, online dal 2026-12-29)
Agents → Lab → *Trade ideas*. Ne arrivano circa 12 al mese, di più quando Bitcoin è calmo.
- [ ] **Il primo messaggio su Telegram:** si capisce? Il link deve aprire la pagina di quell'avviso.
- [ ] **La scelta:** guarda il grafico e premi *I'd take it* o *Pass* entro il tempo scritto. Non apre nessun ordine.
- [ ] **Quando finisce:** nella pagina compare com'è andata, anche se l'avevi saltato.
- [ ] **L'ordine già compilato** (online dal 2026-12-29, soldi veri e solo se vuoi): dopo *I'd take it*, metti un rischio piccolo, per
      esempio 2 $, e premi *Review the order*. Controlla stop, obiettivo e importo, poi conferma. Un ordine vale almeno 10 USDC su Hyperliquid.

## 6. Da mandare
- [ ] **TxFlow:** la domanda su [txflow.com/apply](https://txflow.com/apply), dicendo che l'app fa ordini a mano, trailing stop e bot.
      Senza risposta TxFlow resta fermo.

## Controlli che fa Claude
- [x] Notte del **2026-12-28, 00:08 UTC**: primo giro vero di Ichimoku (uno short su TRUMP) e primi ordini di *Crowded coins*
  (6 monete comprate e 6 vendute allo scoperto): tutto regolare.
- [ ] **2027-01-02**: secondo giro di Smart Money e fine della raccolta dei preventivi di swap (15:20 UTC).
- [ ] Verso il **2027-01-20**: prove di funding e piano punti.
- [ ] Verso il **2027-03-29** e il **2027-06-28**: *Crowded coins* e Ichimoku.
