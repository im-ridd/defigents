# Sistemazioni dopo l'analisi dell'app — piano breve

- **Stato:** voci scelte dall'utente il 2026-12-29, che lo stesso giorno ha dato il via ai blocchi 1 e 2: pubblicati la sera stessa con il suo ok.
- **Base:** analisi di tutte le pagine (codice e app locale) e controllo in produzione del 2026-12-29, in sola lettura.
- **Regola confermata:** Wallet, Earn e Agents restano separati. Il totale della home non cambia significato.

| Blocco | Che cosa | Dipende da |
|---|---|---|
| 1 | La data giusta sulla home | niente |
| 2 | Un errore non cancella la pagina | niente |
| 3 | Swap conosce i wallet dell'utente | fine del blocco S-4 in corso su Swap |
| 4 | Smart Money diventa la pagina del mercato | seconda misura dei trader, verso il 2027-01-02 |
| 5 | Notizie dai canali Telegram scelti da noi, in prima pagina | blocco 4 |
| 6 | Un post di X dal suo link (facoltativo) | blocco 5 |

## Ordine con la nuova grafica
Concordato il 2026-12-29 con la chat della [ristrutturazione grafica](ristrutturazione-grafica.md). Secondo quella chat, l'utente l'ha approvato lo stesso giorno
e vuole **una sola chat nuova** per i blocchi 1 e 2 e per tutti i passi della grafica. Chi fa il resto (5a, Market, *My wallets*) è da decidere.

| Ordine | Che cosa | Piano |
|---|---|---|
| 0 | Swap S-4d pubblicato | [Swap S-4](fase-swap-4.md) |
| 1 | Blocchi 1 e 2: data ed errori | questo |
| 2 | Colori e carattere; in parallelo 5a, lettura e filtro delle notizie, che non tocca le pagine | grafica, passo 1; questo |
| 3 | Menu laterale e parti comuni | grafica, passo 2 |
| 4 | Portfolio, poi Agents e trading | grafica, passi 3 e 4 |
| 5 | Market: blocchi 4, 5b e 5c, fatti una volta sola nella grafica nuova | questo, su disegno dell'altra chat |
| 6 | Earn e pagine dell'account | grafica, passo 5 |
| 7 | Swap nella grafica nuova, con il blocco 3 | tutti e due |

- **Market può salire subito dopo l'ordine 3,** se per allora ci sono la settimana di prova del filtro e la seconda misura dei trader. Lo decide l'utente.
- **Una sola chat alla volta in `apps/web`:** ognuna mette nei commit solo i propri file, per nome, e dice quando ha finito.
- La riga *Could not refresh* del blocco 2 è un componente solo, in un file: la grafica nuova la cambia lì.
- Se un blocco aggiunge o toglie una funzione, si aggiorna l'[elenco delle funzioni](ristrutturazione-grafica-funzioni.md).

## 1. La data giusta
**Problema.** In produzione i saldi sono freschi (reti attive lette ogni ora), ma in 5 workspace su 7 *Updated* è indietro di 13–20 giorni. La data è la più vecchia
fra le ultime letture di ogni rete, e due casi la bloccano: **Gnosis**, spenta il 16 dicembre, e i **saldi a mano** (Monero), che non si leggono mai.

**Cosa cambia**
- *Updated* conta solo le reti accese e con dei fondi, senza i saldi a mano. Le reti vuote si leggono una volta al giorno e non contano.
- Le reti spente (`chains.enabled = false`) escono dal totale di oggi. Lo storico non cambia.
- Se una rete con fondi non si legge da oltre 3 ore, una riga gialla dice quale e da quando. Altrimenti nessuna riga.

**Finito quando** in produzione ogni workspace mostra una data di meno di 90 minuti fa. Prima di pubblicare si confronta il totale prima e dopo: devono mancare solo i
fondi rimasti su Gnosis (da misurare workspace per workspace).

**Misurato in produzione il 2026-12-29 (sola lettura):** con la regola nuova la data è di 19–31 minuti fa in 5 workspace su 7. Negli altri due è di quasi 4 ore, perché Steem
non si legge davvero dalle 18 UTC (i due nodi pubblici danno saldi diversi): è il caso della riga gialla. Dai totali di oggi mancano solo 0,29 $ su Gnosis, in un workspace. Contano le reti
con almeno un centesimo; una rete senza prezzo o con solo spam no.

**Dove, nel codice:** la regola è in [freshness.ts](../../apps/api/src/portfolio/freshness.ts). Prima: `asOf` in [portfolio-repository.ts](../../apps/api/src/portfolio/portfolio-repository.ts) (riga 180) prende la lettura più vecchia. Gnosis è `eip155:100`, spenta
dalla migrazione 0123.

## 2. Un errore non cancella la pagina
**Problema.** Se fallisce una sola richiesta, home ed Earn mostrano solo l'errore, anche con i saldi già letti. In produzione sono fallite 13 richieste di saldi fra il 17 e il
20 dicembre e 2 di Earn il 23, quando l'API ripartiva o si fermava; dal 24 nessuna.

**Cosa cambia**
- Ogni riquadro ha il suo errore. I dati già letti restano, con una riga *Could not refresh* e *Try again*.
- Earn, mentre carica, mostra "…" e non *None for your coins now* o *0 positions*.

**Finito quando,** facendo fallire le richieste una alla volta, il resto della pagina rimane. Schermate su telefono e PC.

**Come funziona:** un tocco su *Try again* riprova tutto ciò che la pagina non è riuscita a leggere, non solo quel riquadro. Vale anche per *Airdrops*, che è una scheda di Earn. Le altre
pagine (coin, Analytics, Activity, Smart Money) mostrano ancora solo l'errore: si sistemano con lo stesso componente quando si rifanno nella grafica nuova.

**Dove, nel codice:** la riga è in [refresh-error.tsx](../../apps/web/src/components/refresh-error.tsx). Prima: `failure` in [portfolio-view.tsx](../../apps/web/src/components/portfolio-view.tsx) (riga 713) e in [earn/page.tsx](<../../apps/web/src/app/(app)/earn/page.tsx>)
(righe 258 e 275; il testo sbagliato durante il caricamento è alla riga 168). La riga d'errore è un componente solo, in un file.

## 3. Swap conosce i wallet dell'utente
**Scritto il 2026-12-31, aspetta l'ok dell'utente** (parte 2 di Swap nella [grafica nuova](ristrutturazione-grafica.md)). Rispetto a quanto segue: l'elenco scorre tutto, senza *Show all*;
nel campo resta l'indirizzo e il nome sta sotto; le chiavi estese si vedono spente in fondo. Da provare con i wallet veri.

**Problema.** Bisogna incollare indirizzi che l'app ha già. Ma i wallet possono essere tanti: niente elenco nella pagina.

**Come si vede**
- Il campo resta com'è, si può sempre incollare. Dentro il campo compare **My wallets** (il tasto *Paste* non c'è più dal 2026-12-31: il browser può negarlo), solo se c'è almeno un wallet adatto.
- Il tasto apre il pannello dal basso, con **solo i wallet della rete scelta**: per BTC quelli Bitcoin, per USDC su Arbitrum quelli EVM. Per quasi tutte le reti sono uno o due.
- **Ordine:** prima quello usato nell'ultimo scambio su quella rete, poi per valore. Se ne vedono cinque, gli altri con *Show all*; la ricerca per nome solo sopra gli otto.
- Ogni riga: nome, indirizzo accorciato, valore. Quelli di Agents in fondo, con la loro etichetta.
- Scelto un wallet, il campo mostra il nome e, sotto, l'indirizzo intero. **Niente si compila da solo.**
- Per il rimborso lo stesso pannello, con in cima i wallet che hanno la coin da mandare.

**Attenzioni**
- **Chiavi estese (xpub, zpub, Ltub, kpub):** non sono indirizzi e non ricevono fondi. Restano fuori, con una riga che lo spiega. Proporre il prossimo indirizzo libero è un passo a parte.
- **Fuori anche** exchange e saldi a mano.
- **I wallet seguiti sono in sola lettura:** l'app non sa se l'utente ne ha le chiavi. Il pannello lo ricorda, e il riepilogo prima della conferma mostra nome e indirizzo intero.
- Ogni indirizzo scelto passa dallo stesso controllo di uno incollato. L'elenco dei wallet è già nell'app: nessuna chiamata in più ai fornitori.

**Finito quando** con i wallet veri dell'utente il pannello sta in una schermata del telefono per ogni rete, e una chiave estesa non si può scegliere.

## 4. Smart Money diventa la pagina del mercato
**Perché.** Nella prima misura (2026-12-23) i trader scelti hanno reso fra −13% e −23%, quelli a caso +4% ([ricerca 03](../research/03-smart-money.md)). Una misura sola: la
seconda è verso il 2027-01-02. Se ribalta il risultato, questo blocco si ridiscute.

**Cosa cambia** (voce del menu: **Market**; i vecchi indirizzi continuano a funzionare)

| Scheda | Contenuto |
|---|---|
| **News** | umore del mercato in alto (BTC, dominanza, Fear & Greed, volatilità, liquidazioni), poi le notizie dal blocco 5. Fino ad allora, umore e segnali |
| **Coins** | come oggi: prezzi, funding, open interest, folla e posizioni dei trader |
| ~~**Traders**~~ | tolta il 2026-12-31 su richiesta dell'utente: niente singoli trader, niente *Follow* |

- *Best traders* diventa *Analysed traders*, con una riga che dice com'è andata la misura.
- Nessun dato raccolto si perde: i job restano accesi. Quali spegnere si decide dopo la seconda misura.

**Finito quando** nessun testo lascia intendere che copiare quei trader convenga, e il menu ha ancora cinque voci.

## 5. Notizie dai canali Telegram scelti da noi
**Si parte da quello che c'è:** l'app legge già un canale pubblico per gli airdrop, gratis e senza login, e un modello gratuito di Google (Gemini Flash-Lite) ne ricava i dati
([ADR 0037](../adr/0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md)). Stesso lettore, stesso modello, domande diverse.

**I primi quattro canali,** scelti dall'utente. Provati il 2026-12-29: si leggono tutti con il metodo di oggi, immagini comprese.

| Canale | Post al giorno | Con immagine | Che cosa c'è dentro |
|---|---:|---:|---|
| [news_crypto](https://t.me/news_crypto) | 11 | 6 su 20 | metà notizie, metà post automatici: prezzo di BTC, coin di tendenza, riassunti del mercato |
| [WatcherGuru](https://t.me/WatcherGuru) | 5 | 4 su 19 | soprattutto politica e tecnologia, poche notizie crypto |
| [cointelegraph](https://t.me/cointelegraph) | 7 | 11 su 11 | quasi tutto crypto, sempre con immagine |
| [TheCryptoGateway](https://t.me/TheCryptoGateway) | 4 | 15 su 20 | in italiano: notizie, analisi di BTC, inviti a dirette e video |

Insieme fanno circa 27 post al giorno, contro le 500 letture gratuite al giorno condivise con gli airdrop: c'è spazio anche per altri canali.

### Che cosa fa l'AI
1. **Prima un filtro senza AI:** i post automatici sempre uguali ("Bitcoin hits…", coin di tendenza) si scartano da soli. Quei dati la pagina li ha già.
2. **Poi il modello, un post alla volta:** titolo breve in inglese, due righe di riassunto, coin citate, argomento (mercato, regole, sicurezza, progetti, economia) e importanza da 1 a 3.
3. **Scarta** pubblicità, referral, inviti a dirette e video, opinioni senza un fatto. Politica ed economia restano solo se toccano le crypto o se sono di grandissima importanza per tutto il
   mondo (scelta dell'utente del 2026-12-29): una guerra o una decisione della Fed sui tassi sì, il bunker di un miliardario no.
4. **Unisce i doppioni:** la stessa notizia da due canali è una sola, con tutte le fonti. Nella prova succede già (il furto di codice a Google è su WatcherGuru e Cointelegraph).
5. **Niente sparisce in silenzio:** in fondo *Left out today*, con il motivo di ogni scarto. L'operatore può ripescare un post, e i casi sbagliati servono a correggere le istruzioni.

**L'AI non sa se una notizia è vera.** Riassume quello che dice il canale e non aggiunge niente. Per questo ogni notizia dice da quante fonti arriva, e per stare in apertura non basta il tono
del post: contano fonti, importanza e ora. Se il modello non risponde, il post aspetta il giro dopo.

### Come si vede: una prima pagina di giornale
- **In alto le notizie principali,** da 3 a 5: immagine grande, titolo sopra, fonte e ora. Dal telefono è un carosello che si scorre col dito; sul PC una notizia grande a sinistra e le
  altre accanto. Non si muove da solo: chi legge non deve rincorrere il titolo.
- **Sotto, le altre in ordine di tempo:** immagine piccola, titolo, coin, fonte, ora. I filtri (*My coins* e argomento) sono stati tolti il 2026-12-31 su richiesta dell'utente.
- **Un tocco** apre il pannello con riassunto, immagine, tutte le fonti e il link al post.
- **Senza immagine** si usa il logo della coin o un disegno per argomento: mai un riquadro vuoto e mai un'immagine inventata.
- Un'immagine che è solo pubblicità o il logo del canale può capitare: si toglie a mano dal pannello.

### Aggiungere e scegliere i canali
- **Aggiungere e togliere (operatore):** pannello *Sources*, si incolla il nome o il link `t.me/…`. L'app prova subito a leggerlo e mostra gli ultimi post prima di salvarlo.
- **Accendere e spegnere (ogni utente):** ognuno sceglie quali fonti vedere. È solo un filtro: non costa letture in più.
- Per ogni fonte si vede quante notizie sono state tenute e quante scartate in una settimana, così si capisce quali canali valgono.

### Regole
- Solo canali **pubblici** con l'anteprima web attiva. Gruppi e canali privati no: servirebbe l'account Telegram dell'utente.
- Al modello gratuito va solo testo pubblico. *My coins* si calcola da noi.
- I post sono testo di altri: le istruzioni scritte dentro un post non si eseguono, e i link interni non si mostrano perché possono essere truffe. Si apre solo il post originale.
- Una notizia **non apre ordini e non diventa un segnale**.
- **Immagini:** il nostro server ne tiene una copia piccola, così Telegram non vede chi legge; si cancellano dopo 30 giorni. Sono di chi le ha pubblicate: sempre con fonte e link. Prima di
  aprire l'app al pubblico si verifica se si possono mostrare.
- Gli airdrop passano per primi nella quota del modello.

### Passi
- **5a — Lettura e filtro (pubblicato il 2026-12-29; [ADR 0066](../adr/0066-notizie-dai-canali-telegram.md)):** tabelle, i quattro canali, il modello.
- **5b — La pagina (2026-12-29, solo per l'operatore):** scheda *News* in Smart Money, con prima pagina, elenco, pannello, filtri e scartati. Niente settimana di attesa: la prova la fa l'utente dal vivo.
- **5c — Sources (pubblicato il 2026-12-31):** elenco *News channels* in *Admin* (prima *Sources*, in *News*), solo per l'operatore. Si incolla il nome o il link, si vedono gli ultimi post e poi si aggiunge;
  ogni canale si accende, si spegne e si toglie, con le notizie tenute e scartate in 7 giorni. Spento vuol dire né letto né mostrato, per tutti: la scelta di ogni utente arriva quando le
  notizie si aprono a tutti. Al massimo 20 canali.

**Finito quando** in una settimana almeno 9 pubblicità su 10 sono scartate, e l'utente giudica utili almeno due notizie su tre fra quelle tenute.

## 6. X: niente lettura automatica, solo un link incollato (facoltativo)
- L'utente ha scelto di lasciare stare l'API a pagamento (0,005 $ per post, [prezzi](https://docs.x.com/x-api/getting-started/pricing)).
- **Un'automazione con Claude non risolve:** senza login la pagina di un profilo non contiene post (provato il 2026-12-29), e usare un account per leggerla in automatico rischia il blocco.
- **Quello che si può fare gratis:** un post alla volta, dal suo link. X ha un servizio ufficiale per mostrare un post altrove, che dà testo e autore senza login (provato). In *Sources* un campo
  **Add a post from X**: si incolla il link e la notizia passa dallo stesso filtro delle altre. Prima si rileggono le condizioni d'uso.

## Nice to have, senza data
- **Filtro per data in Activity** (chiesto dall'utente il 2026-12-30), accanto a quelli per rete e per coin.
- **Costi di spostamento nella DeFi:** in Earn → Ideas il guadagno di un anno al netto di rete, swap e ponte, andata e ritorno, e in quanti giorni si ripaga. I preventivi degli swap ci
  sono già. Servirebbe anche a strategie future che spostano depositi.
- **Sezione dei temi:** l'utente sceglie i colori dell'app, con anche una versione chiara (deciso il 2026-12-30: per ora restano i colori di oggi). I colori hanno già un nome in un
  file solo ([ADR 0067](../adr/0067-regole-grafiche.md)): un tema è un altro elenco di valori, da controllare per il contrasto e per i grafici.

## Non scelti, per memoria
- Agents, debiti e DeFi accanto al totale: no, restano separati.
- Un controllo esterno che avvisi se l'app o il worker si fermano: proposto, l'utente non si è espresso.
- La home aperta che si aggiorna da sola: proposta, l'utente non si è espresso.

## Deciso il 2026-12-29
1. Il nome nel menu è **Market** (blocco 4).
2. Politica ed economia generale: solo se toccano le crypto o se sono di grandissima importanza per tutto il mondo (blocco 5).
