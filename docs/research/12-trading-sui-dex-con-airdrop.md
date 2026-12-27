# Operare a mano su TxFlow, Imperial e Arch (2026-12-26)

Domanda dell'utente: poter fare trading dall'app sui perp DEX che danno un airdrop. Pacifica c'è già
([Agents 8](../piani/fase-agents-8.md)); qui gli altri tre. Fonti: documentazione, termini e API pubbliche dei tre DEX, letti il
2026-12-26, più un giro completo sulla rete di prova di TxFlow con USDC finti. Nessun ordine con soldi veri. **Non è un parere legale.**

## Confronto

| | TxFlow | Imperial | Arch |
|---|---|---|---|
| Conto | Indirizzo EVM del wallet | Indirizzo Solana del wallet | Chiave di tipo Bitcoin: i wallet di Agents non l'hanno |
| Permesso per operare via API | **Sì, su domanda** | No | No |
| Denaro | USDC da Arbitrum, da 5 | USDC su Solana | USDC da Arbitrum, Base, Solana, Ethereum o HyperEVM, da 10: diventano un dollaro suo (aUSD) |
| Prelievo | Da 2 USDC, costa 1 USDC, attesa di sicurezza (10 minuti nelle impostazioni lette) | Gratis, a parte la rete; solo verso il proprio conto | Da 10 USDC, costa 0,10; solo con la firma del wallet |
| Chi firma gli ordini | Chiave per gli ordini, come Hyperliquid | **Nessuna firma per ordine:** un accesso a tempo | Chiave per gli ordini, da rinnovare ogni 30 giorni |
| Nostro id sull'ordine | Sì, si rilegge fra gli ordini aperti e nello storico | **No** | Un numero nostro, con cui l'ordine si ritrova |
| Stop e take profit | Li tiene il DEX | Li tiene il DEX | Li tiene il DEX |
| Commissione a mercato | 0,045% | 0,01% | 0,02% |
| Scambi in 24 ore | 64,5 milioni, 26 mercati sopra 250.000 $ | 15,5 milioni, 260 trader | 8,4 milioni, di cui 6,2 su BTC |
| Rete di prova | Sì, con USDC finti | Non trovata | Documentata, ma spenta (visto il 2026-12-27) |
| Bot | Vietati dai termini senza permesso | Ammessi per iscritto | Nessun divieto trovato |
| Punti | 1.250.000 a settimana, al più tardi fino al primo trimestre 2027 | 15.000 a settimana, nessuna fine annunciata | 250.000 a settimana, nessuna fine annunciata |

## TxFlow
- **Serve un'autorizzazione.** Sulla rete vera gli ordini via API passano solo dai conti autorizzati
  ([documentazione](https://docs.txflow.com/api/exchange.md), [modulo](https://txflow.com/apply)). La loro API risponde "Trading access
  unavailable" per un indirizzo qualsiasi, e "allowed" sulla rete di prova. Se chi opera già dal sito risulti autorizzato non si sa.
- **La firma è quasi quella di Hyperliquid.** Con il codice del signer si ottengono tutti gli otto valori di esempio della
  [documentazione](https://docs.txflow.com/api/signing.md) (`spikes/execution/src/perp/txflow-vectors.mjs`, senza rete).
- **Liquidità:** su BTC differenza fra acquisto e vendita dello 0,0004%, oltre 300.000 dollari per lato entro lo 0,004%.
- **La chiave per gli ordini** non può prelevare né inviare, ma può spostare USDC in un vault
  ([`vaultTransfer`](https://docs.txflow.com/api/exchange/vaultTransfer.md)). Il signer non deve firmare quell'operazione. Nelle pagine
  lette non c'è un limite sull'indirizzo IP.
- **Stop scattato ma non eseguito:** resta senza protezione, e il take profit collegato è già stato cancellato
  ([ordini](https://docs.txflow.com/api/exchange/order.md)). L'app deve accorgersene e avvisare.
- **Termini, due punti che non vanno d'accordo:**
  - il [punto 3.1(l)](https://txflow.com/terms) vieta "any automated means, including but not limited to bots" senza permesso scritto, e
    il 3.1(o) gli accessi con un'"interface not provided by us";
  - la documentazione pubblica l'API, senza chiavi, e un [programma per app esterne](https://docs.txflow.com/builders/types-and-integration.md)
    che prevede proprio ordini fatti da "the user, from your interface". Il codice da costruttore si chiede con un modulo.
  - Un ordine deciso e confermato dall'utente è quindi un uso previsto, ma i termini restano più severi della documentazione: rischio
    basso, non nullo. Un bot resta vietato.
- **Punti:** contano volume, posizioni aperte, attività nel tempo, commissioni e capitale. Serve un minimo di attività a settimana, non
  pubblicato. Più conti usati per i punti sono vietati, e più wallet della stessa persona possono essere trattati come uno solo
  ([regole](https://docs.txflow.com/terms/points-program-terms.md)).
- **Paesi esclusi:** Stati Uniti, Cina, Singapore, Canada, Regno Unito e Paesi sotto sanzioni.

### Provato sulla rete di prova
Script `spikes/execution/src/perp/txflow-{orders,position,stream}.mjs`.

| Domanda | Risposta |
|---|---|
| Un ordine aperto si ritrova con il nostro id? | Sì, in 0,3 secondi |
| Un ordine eseguito? | Sì: subito dal flusso in tempo reale. Dallo storico **dopo circa 31 secondi** |
| Lo stesso ordine firmato, mandato due volte? | Rifiutato: "Nonce already used". È il modo sicuro per sapere se era arrivato |
| Lo stesso id su un ordine nuovo? | Rifiutato finché il primo è aperto, **accettato dopo**: l'id da solo non protegge dai doppioni |
| Stop e take profit con l'ordine | Sì. Non compaiono fra gli ordini aperti: hanno una lettura loro |
| Spostare lo stop, come fa un trailing | Sì, 0,5 secondi. Vanno rimandati insieme stop e take profit |
| Stop dal lato sbagliato del prezzo | Rifiutato, quello vecchio resta |
| Stop che scatta | Ha chiuso tutta la posizione, con il nostro id |
| Prelievo firmato dalla chiave per gli ordini | Rifiutato. Con la chiave del wallet: accettato |
| Codice da costruttore | Non serve per operare |
| Prezzo limite | Al massimo circa l'1% sopra il prezzo di riferimento, quando si compra |

Dal VPS le letture funzionano, sulla rete di prova e su quella vera. Gli ordini sono partiti solo dal PC.

## Imperial
- **Accesso a tempo.** Il wallet, o una seconda chiave che ha registrato, firma l'accesso; Imperial risponde con un codice. Chi ha quel codice
  può mandare qualsiasi ordine ([API](https://api.imperial.trade/api/v1/docs)): tetti e mandati li fa rispettare solo il motore. Il codice del
  wallet dura **30 giorni** (provato), quello della seconda chiave fino a 24 ore (documentazione). La scelta è nell'[ADR
  0057](../adr/0057-accesso-a-imperial.md).
- **Il codice non permette di prelevare:** i prelievi vanno solo al conto dello stesso wallet e chiedono la firma del wallet.
- **Nessun nostro id sugli ordini, ma limiti e stop si ritrovano:** prendono il numero successivo di un contatore sulla rete, che dà il loro
  indirizzo (78 ordini su 78 di sei conti pubblici). Gli ordini a mercato non lo usano: si cercano fra posizioni e scambi.
- **Deposito e prelievo** si possono scrivere senza il server di Imperial. Il deposito è un trasferimento di USDC a un indirizzo calcolato dal
  wallet; il prelievo torna solo al wallet, e verso un altro il programma lo rifiuta (simulato).
- **Uno stop che scatta ma non chiude viene tolto:** la posizione resta scoperta, come su TxFlow.
- **Mercati:** 342, di cui 85 in sola chiusura. In 24 ore BTC 4,8 milioni, SOL 1,2, ETH 0,7 ([API](https://api.imperial.trade/api/v1/armada/markets),
  2026-12-26).
- **Punti:** contano al massimo 250 volte la media delle posizioni aperte. Le serie: 100 dollari al giorno e 1.000 a settimana.
- **Limiti:** un ordine limite vale almeno 15 dollari secondo la guida, 10 secondo l'API; 50 ordini in attesa all'ora.
- **Paesi esclusi:** i termini li citano ma l'elenco continua a mancare.

## Arch
- **Una sola controparte:** quasi tutti gli scambi sono contro il market maker di Arch
  ([come funziona](https://www.arch.network/docs/perps-api)). Per la sua solidità vedi [Agents 6](../piani/fase-agents-6.md), Rischi.
- **I numeri del 2026-12-26** ([API](https://perps.arch.network/v2/stats)): capitale del market maker 43.300 dollari, posizioni nette dei
  clienti 595.000, fondo di sicurezza 862, 448 conti. Su HYPE i clienti sono al ribasso per circa 230.000 dollari netti, su BTC per
  206.000. La documentazione non dice se il market maker si copre altrove.
- **Scambi:** 8,2 milioni in 24 ore su 291 mercati, di cui 6,1 su BTC. Differenza fra acquisto e vendita dello 0,014% su BTC, 0,015% su ETH,
  0,03-0,04% su HYPE e SOL.
- **Come arriva il denaro:** il ponte di Arch dà un indirizzo di deposito e può accreditare direttamente il conto dei perp. Minimi e
  costi in tabella, letti dalla configurazione del ponte. Per chiederlo serve un accesso firmato dal wallet.
- **Ogni ordine è firmato** (BIP-340), quindi il signer può controllarli uno per uno. La chiave per gli ordini non preleva.
- **Un ordine senza risposta si ritrova** con il suo numero, e lo stesso ordine firmato non può partire due volte.
- **Uno stop che non riesce a chiudere resta attivo** e riprova a ogni nuovo prezzo: meglio di TxFlow.
- **Tre cose nuove insieme:** un tipo di indirizzo che i wallet non hanno, una rete che l'app non legge, un tipo di firma nuovo.
- **Termini d'uso non pubblicati.** L'app però blocca alcuni Paesi ("restricted jurisdiction"), senza dire quali.
- **Validatori gestiti da Arch**, e i programmi si possono modificare ([rischi](https://www.arch.network/docs)).

### Provato il 2026-12-27, senza soldi
**La rete di prova dei perp non risponde:** all'indirizzo della [documentazione](https://www.arch.network/docs/perps-api) ogni richiesta dà
404, da questo PC. Sulla sua chain l'ultimo movimento del programma dei perp è del 13 dicembre, mentre la chain va avanti. Quindi niente
ordini con dollari finti: ho controllato firme e transazioni contro dati pubblici veri. Script `spikes/execution/src/perp/arch-*.mjs`.

| Domanda | Risposta |
|---|---|
| Sappiamo firmare ordini, stop, leva e cancellazioni? | Sì: byte e firme identici agli [esempi di Arch](https://github.com/Arch-Network/arch-perps-sdk) |
| Arch accetta la nostra firma? | Sì, sulla rete vera, da PC e VPS: la firma giusta arriva al controllo dopo ("il conto non esiste"), quella alterata no |
| La chiave per gli ordini, approvata dal wallet? | Come sopra: firma accettata, manca solo il conto. Non è una transazione e non costa nulla |
| Sappiamo scrivere e firmare le transazioni? | Sì: sulla chain di prova ho aperto un conto perp, chiesto un'uscita e annullata. Confermate in mezzo secondo |
| Depositi e prelievi? | Riscritte con il nostro codice 37 operazioni vere di altri: stessi dati e stesse firme. Mai inviati da noi |
| Un ordine si ritrova con il suo numero? | Sì, 64 su 64, aperti e finiti, in meno di 0,7 secondi |
| Per quanto tempo? | **Circa 12 ore:** Arch ricorda solo gli ultimi 20.000 ordini finiti di tutti |

**Cosa cambia per l'app:**
- **Il signer deve controllare il destinatario.** Il programma accetta un deposito a favore di un altro e un prelievo verso un altro: succede
  davvero, fra il market maker e un secondo conto.
- **Lo storico lo teniamo noi**, letto più volte al giorno.
- **Gli stop messi insieme all'ordine non hanno un nostro numero:** si riconoscono dall'ordine a cui sono legati.
- **Un ordine eseguito appena arriva non ha un numero di Arch**, nemmeno nello scambio (`arch-fills.mjs`, letto da conti pubblici). Lo si riconosce
  solo dal numero nostro.
- **Niente trailing del DEX:** lo fa il motore, spostando lo stop. Cancellare il vecchio e mettere il nuovo sta in una sola richiesta.
- **Un prelievo lo firmano in due**, wallet e Arch. Se Arch non risponde c'è un'uscita dalla chain, senza di loro. Sulla rete di prova si
  aspetta un'ora; sulla rete vera l'attesa impostata è zero e non so se voglia dire subito.
- **Depositare e fare trading non costa ARCH:** il primo versamento dal ponte apre anche il conto di trading, e paga il ponte. Serve solo per
  prelevare (`arch-bridge.mjs`).
- **Le commissioni della rete le copre Arch:** l'app chiede da sola un po' di ARCH per ogni wallet nuovo. Nei 14 conti guardati c'è sempre, da
  0,0001 a 0,001 ARCH, abbastanza per 20 o 200 operazioni. Da vedere se lo dà anche a un wallet che non passa dalla loro app.
- **Prelevare verso un'altra rete sono due passi:** da Trading al wallet su Arch, poi il ponte paga USDC sulla rete scelta e trattiene il suo
  costo. Il signer deve controllare anche l'indirizzo d'arrivo del secondo.

**Il market maker è più esposto di prima**, al 2026-12-27 ([API](https://perps.arch.network/v2/stats)):

| | 24 dicembre | 26 dicembre | 27 dicembre |
|---|---|---|---|
| Capitale | 38.000 $ | 43.300 $ | 44.500 $ |
| Posizioni nette dei clienti | 428.000 $ | 595.000 $ | 704.000 $ |

Se non si copre altrove, bastano un rialzo di BTC del 15% o un calo di HYPE del 18% per cancellare il suo capitale. Un indizio di coperture c'è:
sposta di continuo denaro dentro e fuori dal conto (312.000 dollari versati, 291.000 prelevati in tutto). Non è una prova. I conti sulla chain
tornano: il denaro in cassa è uguale alla somma dei saldi, 229.675 dollari.

## Non verificato
- TxFlow: quanto ci mettono a rispondere alla domanda; se accettano ordini dal VPS; uno stop che scatta ma non riesce a chiudere.
- Arch: un ordine nostro eseguito, uno stop che scatta (deposito, prelievo e ARCH per le commissioni: riusciti il 2026-12-27);
  se l'Italia è fra i Paesi bloccati (l'API risponde sia dall'Italia sia dal VPS); quando torna la rete di prova.
- Imperial: un ordine vero, e quanto spesso resta senza risposta; la durata del codice della seconda chiave; l'accesso dal VPS.
- Quanto valgono i punti: nessuno dei tre lo dice.
