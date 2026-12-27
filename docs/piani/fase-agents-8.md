# Agents 8 — Pacifica con ordini veri — piano breve

- **Stato:** confermato il 2026-12-25 con le sei scelte qui sotto. Fatta la 8-1, senza la prova con i fondi. **8-2 in
  produzione dal 2026-12-25** (d9ed400a). **8-3 in produzione dallo stesso
  giorno** (23d466a8), in attesa della prova dell'utente. **8-4 in produzione dal
  2026-12-25** (cf57b757), provata lo stesso giorno con ordini veri. **8-4c e 8-4d in
  produzione dallo stesso giorno** (05550c54), in attesa della prova dell'utente con ordini veri. **8-5a in
  produzione dal 2026-12-26** (9a47d5a2), in attesa del primo bot in paper su Pacifica.
- **Base:** [ADR 0042](../adr/0042-esecuzione-di-agents.md) (motore, signer, mandati), [ricerca 05](../research/05-esecuzione.md)
  (Pacifica come seconda piattaforma), [ricerca 11](../research/11-regole-sui-bot-dei-perp-dex.md) (regole sui bot).
- **Obiettivo:** aprire e chiudere posizioni su Pacifica dalla pagina di un wallet gestito, a mano e con i bot, con le stesse
  protezioni di Hyperliquid. Il lavoro per avere più DEX si fa una volta sola: Lighter e gli altri lo riusano.
- **Cosa sostituisce:** il blocco 5-3 di [Agents 5](fase-agents-5.md), che aspettava la verifica del 2027-01-20. Serve anche a mano,
  quindi non aspetta più.
- **Fuori da questa fase:** bot su due DEX insieme (5-4) e piano punti con fondi veri (6-4), che aspettano ancora quella verifica;
  spot, vault e sotto-conti di Pacifica; Lighter, con un piano suo.

## Cosa cambia rispetto a Hyperliquid
Dalla documentazione e dall'SDK ufficiale di Pacifica, letti il 2026-12-25.

| | Hyperliquid | Pacifica | Cosa comporta |
|---|---|---|---|
| Conto | Indirizzo EVM | Indirizzo Solana | Oggi il motore serve solo wallet con un indirizzo EVM |
| Deposito | USDC su Arbitrum, da 5 | USDC su Solana, da 10, con un programma suo | Nuovo controllo nel signer; serve un po' di SOL per la rete |
| Prelievo | Verso il wallet | Verso il wallet, da 1 USDC, costa 1 USDC | L'API non chiede una destinazione |
| Ordine a mercato | Limite con prezzo peggiore | Solo una percentuale di scarto | Mandiamo un ordine limite immediato: il signer deve vedere un prezzo |
| Margine | Isolato, scelto con la leva | Incrociato, se non si cambia prima | Si imposta isolato prima del primo ordine su ogni moneta |
| Leva con posizione aperta | Si cambia | Si può solo alzare | L'app lo dice prima |
| Ordine senza risposta | Si cerca con il nostro id | Si cerca negli ordini aperti e nello storico | Ricerca diversa, stessa regola: mai un secondo invio |
| Letture | 1.200 punti al minuto | 100 crediti al minuto (125 nei documenti), 300 con una chiave gratuita | Prezzi e ordini in streaming; il worker usa già parte dei crediti |

**Mercati:** il 2026-12-25 sono 81, ma solo 10 superano i 250.000 dollari di scambi in 24 ore (giorno di festa). BTC, ETH, SOL, HYPE e
ZEC sono i più trattati.

## Blocchi

### 8-1 — Controllo senza fondi (fatto il 2026-12-25)
Con chiavi usa e getta e conti vuoti, dal PC e dal VPS. Dettagli nella
[ricerca 05](../research/05-esecuzione.md#pacifica-controllo-senza-fondi-2026-12-25).
- **VPS: nessun blocco visto.** Un ordine firmato arriva fino al controllo del conto, come dal PC, e lo streaming si apre. La conferma
  finale è il primo ordine su un conto con fondi.
- **Chiave per gli ordini: può fare più del previsto.** Su prelievi e invii a un altro conto riceve la stessa risposta della chiave del
  conto, quindi non c'è un divieto visibile.
- **Il limite sugli indirizzi funziona:** la chiave viene rifiutata fuori dal VPS, e non può togliersi il limite né collegare altre
  chiavi.

**Niente prova separata con i fondi** (deciso dall'utente il 2026-12-25): le verifiche che restano si fanno nell'app, con il primo
deposito della 8-3 e il primo ordine della 8-4. Al suo posto valgono tre regole:
1. **La chiave per gli ordini si tratta come se potesse spostare tutto ciò che sta su Pacifica.** Resta nel signer, che non firma invii
   ad altri conti, e vale solo dall'indirizzo del VPS.
2. **Un ordine senza risposta non si rimanda mai.** Se non si ritrova né fra gli ordini aperti né nello storico, il motore si ferma su
   quel wallet e avvisa l'utente.
3. **Ordini fino a 20 USDC e nessun bot** su Pacifica, finché la ricerca di un ordine senza risposta non è verificata con un ordine vero.

Il prezzo di questa scelta: il signer si scrive sulla documentazione, già trovata sbagliata in due punti (crediti al minuto e nome di
un'operazione). Una correzione dopo il deploy chiede un secondo sblocco.

### 8-2 — L'app con più DEX, senza cambiare Hyperliquid
- **Motore:** un conto, un flusso di prezzi e limiti di lettura per ogni DEX; un wallet può operare su più DEX. Il motore prende in
  carico anche i wallet solo Solana, che così hanno anche gli swap.
- **API e web:** il DEX diventa un parametro, al posto di "Hyperliquid" scritto nel codice.
- **Finito quando** su Hyperliquid tutto è identico: stessi test, stesse azioni da firmare a parità di ordini, stesse schermate. Nessuna
  modifica al signer.
- **Fatto il 2026-12-25** ([ADR 0049](../adr/0049-motore-e-api-per-piu-dex.md)), con questi confronti fra prima e dopo:
  - le azioni che il motore chiede di firmare: identiche;
  - la pagina del wallet, 28 schermate con dati finti (operazioni, versamenti, prelievi, errori, conto vuoto, testnet): stesso
    contenuto, e stesse 17 richieste all'API;
  - i test dell'API su ordini, conti, bot, invii e swap: passano senza modifiche.
- **Cosa cambia comunque:** se Hyperliquid non risponde quando il motore parte, il motore resta acceso e riprova ogni 30 secondi (prima
  si spegneva e ripartiva). I wallet solo Solana entrano nel motore. Un avviso già dato nell'ora prima del deploy può ripetersi una volta.
- **Deploy:** senza posizioni aperte, con la migrazione 0148.

### 8-3 — Signer e conto Pacifica
- **Il signer impara Pacifica:** ordini, stop, cancellazioni, leva, margine, chiave per gli ordini, deposito e prelievo. Riscrive lui il
  messaggio da ciò che ha controllato, come per Hyperliquid, e non firma nient'altro.
- **La chiave per gli ordini** resta nel signer e vale solo dall'indirizzo del VPS (che sta nella configurazione, non nel repository).
  Il limite si accende subito dopo averla collegata, prima del primo ordine.
- **Pagina del wallet:** scelta del DEX nella sezione Perp, saldo, *Enable trading*, *Deposit*, *Withdraw*. Il valore del wallet e il
  suo grafico contano anche Pacifica.
- **Dopo il deploy l'operatore sblocca il signer.** Tutte le modifiche al signer stanno in questo blocco, così di norma succede una
  volta sola.
- **Finito quando** l'utente ha depositato 15–20 USDC e prelevato una parte.
- **Sviluppata il 2026-12-25** ([ADR 0050](../adr/0050-conto-pacifica-nel-signer.md)). Due cose diverse dal previsto:
  - Pacifica non accende il limite sull'indirizzo prima del collegamento. Quindi la chiave nasce "in attesa" e il signer la usa solo dopo
    che il limite è stato acceso e riletto.
  - Un conto Pacifica senza depositi può già attivare il trading: l'ordine fra *Enable* e *Deposit* è libero.
- **Deploy:** senza posizioni aperte, con la migrazione 0149. Il signer riparte bloccato. Il deploy scrive da solo l'indirizzo del VPS
  nella configurazione.
- **Prova dell'utente:** nel wallet servono 15–20 USDC su Solana e un po' di SOL. Poi, nella sezione Perp, si sceglie Pacifica:
  *Enable*, *Deposit*, e dopo l'accredito *Withdraw* di una parte (Pacifica trattiene 1 USDC).

### 8-4 — Ordini a mano
- **8-4a, motore:** ordini, riconciliazione, uscite gestite (trailing, stop a pareggio, chiusura a un'ora), *Flatten*, guardia della
  liquidazione, pausa se qualcun altro opera sul conto, avvisi Telegram con il nome del DEX.
- **8-4b, interfaccia:** *Trade*, posizioni, ordini, storico, *Protect*, *Close* e grafico del prezzo di Pacifica. *Flatten all* chiude
  su tutti i DEX.
- **Gli stop stanno sulla piattaforma**, come su Hyperliquid: proteggono anche a motore fermo. Come lì, non sono obbligatori.
- **Finito quando** l'utente ha aperto una posizione da circa 15 USDC con stop e take profit, spostato lo stop e chiuso tutto, e la
  ricerca di un ordine senza risposta è verificata su quell'ordine: solo allora si toglie il limite di 20 USDC.
- **Sviluppata il 2026-12-25** ([ADR 0051](../adr/0051-ordini-su-pacifica.md)). Cosa c'è da sapere:
  - Si aprono solo sette monete: BTC, ETH, SOL, XRP, HYPE, ZEC e LIT. Sono quelle con abbastanza scambi oggi, e l'elenco si aggiorna da
    solo. Sugli altri 73 mercati si può solo chiudere.
  - Con una posizione aperta la leva si può solo alzare: il modulo lo dice prima dell'invio.
  - La pagina rilegge prezzi e posizioni ogni 15 secondi, non ogni 5, per restare nei crediti di Pacifica.
  - I due elenchi di DEX dell'ADR 0050 (dove c'è un conto, dove si mandano ordini) ora sono uno solo.
- **Confronti fatti:** la pagina di Hyperliquid è la stessa di prima (28 passi, stesse 17 richieste; cambia solo la frase mostrata
  quando non c'è nessun mercato). Le azioni preparate per Pacifica passano dal controllo del signer e ne escono uguali.
- **Deploy:** senza posizioni aperte, con la migrazione 0150. Il codice del signer non cambia, quindi non va sbloccato di nuovo.
- **Prova dell'utente**, dopo quella della 8-3: nella sezione Perp di Pacifica, *Trade* da circa 15 USDC con stop e take profit; poi
  spostare lo stop con *Protect* e chiudere con *Close*. Si guarda nei dati di produzione se l'ordine si ritrova con il nostro id, se
  stop e take profit spariscono da soli e se il secondo stop si aggiunge al primo o lo sostituisce.

**Prima prova dell'utente (2026-12-25, 19:47–20:00 ora dell'Europa centrale).** Deposito di 10 USDC, un long BTC da circa 20 USDC a leva
10x con stop e take profit, un altro stop, un trailing stop e due take profit da *Protect*, poi chiusura a mano. Controllo fatto sui dati
di produzione e sulle risposte di Pacifica:
- **Funziona:** ingresso, stop e take profit dell'ingresso, stop e trailing da *Protect*, chiusura. Il saldo torna esatto.
- **La ricerca di un ordine senza risposta è verificata:** cercati solo con il nostro id, si ritrovano 6 ordini su 8.
- **Difetto:** i due take profit messi da *Protect* erano attivi su Pacifica, ma l'app li ha dati per persi. L'operazione
  `set_position_tpsl` accetta il nostro id e poi non lo conserva. Risultato: due avvisi "ordine senza risposta", wallet in pausa due
  volte, e nessun modo di toglierli dall'app.
- **Stop e take profit con una posizione chiusa a mano:** li toglie Pacifica, nello stesso istante.
- **Un secondo stop si aggiunge al primo.** Un take profit messo dopo toglie invece quello agganciato all'ingresso.
- **Guardia della liquidazione troppo presto:** avvisa a meno del 10% dal prezzo di liquidazione, e a leva 10x la posizione nasce già al
  9,1%. A 20x nasce circa al 4%, sotto la soglia del 5%: la guardia ne chiuderebbe subito un quarto.

### 8-4c — Correzioni dopo la prima prova (in produzione dal 2026-12-25)
- **Take profit di *Protect* su Pacifica:** diventa un ordine limite che può solo chiudere, al prezzo scelto. Tiene il nostro id, si
  ritrova e si cancella. Costa anche meno (0,015% invece di 0,04%). In cambio, se il prezzo tocca appena quel livello può chiudere solo in
  parte.
- **Tetto di 20 USDC tolto**, si torna a 500: con `provenLookup` vera per Pacifica.
- **Guardia della liquidazione proporzionale alla leva:** avvisa quando il prezzo ha percorso metà della distanza iniziale, riduce a tre
  quarti. A 10x: avviso al 4,5% invece che all'apertura. Vale su tutti e due i DEX e cambia la scelta del 2026-12-16. Le soglie scelte
  (10% e 5% di partenza) restano come massimo, quindi con leva fino a circa 4x non cambia niente.
- **Ultimo funding di una posizione chiusa:** oggi si legge solo alla posizione successiva, quindi lo storico può mostrare un guadagno
  leggermente diverso (nella prova 0,0002 USDC). Una lettura in più dopo la chiusura. Riguarda tutti e due i DEX.
- **Deploy:** senza ordini attivi su Pacifica. Un take profit messo da *Protect* con la versione di prima non si potrebbe togliere dall'app.

### 8-4d — Apertura e gestione come sui DEX (in produzione dal 2026-12-25)
Per Hyperliquid e Pacifica insieme, senza modifiche al signer ([ADR 0053](../adr/0053-ordini-in-attesa-a-un-altro-prezzo.md)). Confermata
dall'utente il 2026-12-25; il pulsante *Limit* resta dov'è.
- **Apertura:** dimensione anche con i pulsanti 25, 50, 75% e *Max*. Prezzo limite già compilato con quello attuale. Cambiando moneta si
  svuotano i prezzi scritti per quella di prima.
- **Stop e take profit:** stessa riga per tutti e due, con prezzo o percentuale (l'altro si calcola), **parte della posizione**, monete
  corrispondenti e guadagno o perdita stimati. Fino a quattro per tipo. Se gli stop coprono tutto, l'ultimo a scattare parte con
  l'ingresso e vale per tutta la posizione.
- **Posizione:** *Protect* è diventato *TP / SL*. Mostra quelli attivi, con *Edit price* e *Remove*, e aggiunge i nuovi. Avvisa se una
  parte della posizione resta senza stop, anche nella scheda della posizione.
- **Chiusura:** a mercato oppure a un prezzo limite, tutta o in parte, con il risultato stimato.
- **Ordini in attesa:** *Edit* cambia il prezzo senza cancellare e rifare. Uno stop nuovo si mette prima di togliere il vecchio. Per un
  ordine che apre serve la passkey.
- **Vincolo dei DEX:** ogni ordine vale almeno 10 USDC, quindi una posizione da 20 si divide al massimo in due.
- **Corretto strada facendo:** *Max* con il tetto pieno proponeva 500 USDC, e un acquisto a mercato superava il tetto di un soffio.
- **Fuori:** margine incrociato, ordini di ingresso a scatto, TWAP, libro degli ordini. Si aggiungono se servono.
- **Deploy:** con la migrazione 0151, senza posizioni aperte né ordini attivi. Il signer non va sbloccato.
- **Prova dell'utente:** un long da circa 25 USDC con due stop da metà posizione; spostare uno stop e controllare che ne resti sempre uno;
  un ordine *Limit* lontano dal prezzo, da spostare e poi cancellare; chiudere metà a un prezzo limite.

### 8-5a — Bot in paper su Pacifica (in produzione dal 2026-12-26)
Anticipata rispetto al piano, perché un bot in paper non manda ordini: il live resta dopo ([ADR 0054](../adr/0054-bot-su-piu-dex.md)).
- **All'avvio di un bot si sceglie il DEX**, per tutte le strategie su una moneta sola. In live resta solo Hyperliquid.
- **I segnali restano sulle candele di Hyperliquid**, le stesse dei backtest. Prezzi, stop, commissioni e funding sono quelli di Pacifica.
- **Il bot non entra se i due prezzi distano più dell'1%**, o dove l'app permette solo di chiudere (pochi scambi).
- **Differenza misurata il 2026-12-26** su BTC, ETH e SOL: meno dello 0,02% fra i due prezzi.
- **Nel Lab** una copia su Pacifica non conta come prova in più: valgono le operazioni dei bot su Hyperliquid.
- **La chiave API di Pacifica non serve ancora:** in paper i prezzi arrivano da un flusso già aperto.
- **Deploy:** nessuna migrazione, il signer non va sbloccato. Il motore riparte, quindi senza ordini attivi.
- **Prova dell'utente:** avviare in paper la stessa strategia, con la stessa moneta e lo stesso budget, su Hyperliquid e su Pacifica, e
  confrontare i risultati dopo qualche operazione.

### 8-5b — Bot live su Pacifica
- **Dopo il primo bot live su Hyperliquid** (possibile dal 2026-12-30): finora nessun bot ha mandato un ordine vero, e due novità insieme
  rendono difficile capire un errore.
- **Prima serve una chiave API gratuita di Pacifica** (300 crediti al minuto invece di 100): motore e pagine si dividono i crediti dello
  stesso indirizzo, e con un bot che opera non bastano.
- **Finito quando** un bot live, avviato dall'utente, apre e chiude una posizione su Pacifica con il suo stop.

Ogni blocco si chiude con i controlli del progetto verdi, un commit e, con l'ok dell'utente, il deploy.

## Scelte confermate (2026-12-25)
1. **Fondi:** nessuna prova separata; 15–20 USDC e un po' di SOL con il primo deposito dall'app (8-3).
2. **Quale conto:** quello del wallet di Agents, separato dal conto Pacifica che l'utente usa già. I punti andrebbero quindi a un conto
   nuovo. Importare il wallet di oggi terrebbe i punti insieme, ma affiderebbe la sua chiave all'app, e il motore si metterebbe in pausa
   a ogni ordine fatto dal sito.
3. **Quali monete:** solo crypto con almeno 250.000 dollari di scambi al giorno per aprire. Chiudere si può sempre.
4. **Tetti:** quelli di oggi (500 USDC per ordine, 2.000 al giorno, 20 ordini al minuto), **sommati fra i DEX** dello stesso wallet. Il
   signer li conta già così.
5. **Margine isolato** di partenza, come su Hyperliquid.
6. **Bot dopo il primo live su Hyperliquid**, con i segnali di Hyperliquid.
7. **Codice invito dell'utente:** solo per gli altri utenti dell'app, non sul suo wallet. Oggi l'app non ne collega nessuno ([ricerca 13](../research/13-referral-e-builder-code.md)). Si aggiunge
   quando l'app si apre ad altri, come scelta visibile e non automatica; chiede una modifica al signer e quindi uno sblocco.

## Rischi
- **I fondi stanno su Pacifica**, che è ancora in "closed beta": può fermarsi o limitare i prelievi. Tenerci solo ciò che serve.
- **Il margine non si divide:** i soldi su Hyperliquid non proteggono una posizione su Pacifica.
- **Mercati sottili:** fuori dalle prime cinque monete uno stop può chiudere lontano dal suo prezzo.
- **Punti:** la formula è segreta e vieta scambi con se stessi e attività manipolative. Un solo conto, solo posizioni vere.
- **Hyperliquid può risentirne:** la 8-2 tocca il motore che oggi muove soldi veri. Va in produzione da sola, senza posizioni aperte.

## Non verificato
- Se la chiave per gli ordini può davvero mandare fondi a terzi (si dà per scontato di sì), e se un ordine senza risposta si ritrova
  (8-4).
- Se stop e take profit agganciati all'ordine tengono il nostro id, e quanti ne accetta una posizione.
- Quanto dura un prelievo: la documentazione non lo dice.
- La testnet ha un programma che dà USDC finti, ma prima serve un po' di SOL finto della rete di prova, che si prende solo con un accesso
  GitHub. Senza quello si usa la mainnet con pochi dollari, come per Hyperliquid.
- I [termini](https://app.pacifica.fi/term) (11 giugno 2026) non nominano l'Italia fra i Paesi esclusi. Non è un parere legale.
