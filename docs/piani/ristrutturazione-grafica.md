# Ristrutturazione grafica — piano breve

- **Stato:** chiesto dall'utente il 2026-12-29. **Stile, piano e ordine dei lavori confermati dall'utente lo stesso giorno.** Si comincia in una chat nuova; nessun codice
  dell'app è ancora stato scritto.
- **Niente si perde:** tutto quello che c'è oggi è nell'[elenco delle funzioni](ristrutturazione-grafica-funzioni.md), da spuntare a ogni passo.
- **Base:** analisi della grafica attuale e modello con i dati di produzione del 2026-12-29. Il modello contiene saldi veri: resta sul PC, fuori da git.
- **Obiettivo:** cifre leggibili a colpo d'occhio, colori con un solo significato, e sul computer una pagina larga invece di una colonna da telefono.
- **Non cambia:** cosa fa l'app, i dati, gli indirizzi delle pagine, i testi in inglese, le cinque voci del menu, la barra in basso sul telefono.

## Che cosa non va oggi (misurato nel codice)
| Problema | Misura |
|---|---|
| Testo secondario troppo scuro | il grigio più usato (466 volte) ha un contrasto di 3,7–4,1; il minimo consigliato è 4,5 |
| Testo piccolo quasi ovunque | circa il 91% delle classi di dimensione sono le due più piccole |
| Il verde vuol dire tutto | marchio, pulsanti, link, barre e guadagni insieme |
| Tutto ha lo stesso peso | 135 riquadri quasi uguali, uno sotto l'altro |
| Computer poco usato | contenuto fermo a 1152 px; il pannello dell'ordine è alto circa 1600 px |
| Colori scritti a mano | circa 2.100 punti in 198 file: cambiarne uno oggi vuol dire cercarlo ovunque |

## Le regole nuove
- **Verde solo per guadagno e long, corallo per perdita e short, ambra per qualcosa da fare, azzurro per dati, link e voce scelta.** Il pulsante principale è quasi
  bianco; solo quello che manda un ordine prende il colore del lato.
- **Carattere Geist**, cifre allineate, testo da 13 px in su (12 px solo per assi dei grafici, etichette e menu del telefono).
- **Pochi riquadri:** spazio, linee sottili e cifre grandi.
- **Computer:** menu a sinistra, con le schede della sezione aperta sotto la voce. Selettore dei wallet in alto a destra, come oggi.
- **Barra "dallo stop all'obiettivo":** per ogni posizione aperta, dove sta il prezzo fra lo stop, l'ingresso e l'obiettivo.
- **Ordine accanto al grafico:** quanto si rischia e a quanto si punta, con il pulsante sempre in vista.
- **Cifre che si toccano:** il totale passa da dollari a euro a bitcoin, le percentuali diventano importi, come oggi. Il puntatore e un fondo leggero dicono che si possono toccare.
- **Movimento minimo:** le cifre scorrono quando cambiano, i pannelli si aprono tutti allo stesso modo. Fermo per chi ha chiesto meno animazioni al sistema.

## I passi
Ogni passo va online da solo e si può fermare lì. Prima di ogni passo, le pagine che non sono nel modello si disegnano e si fanno vedere.

### 1 — Colori e carattere in un posto solo
- I colori diventano nomi (*testo*, *linea*, *guadagno*…) definiti in un unico file; le classi scritte a mano si sostituiscono, grafici compresi. Geist servito da noi.
- Un controllo automatico impedisce di tornare a scriverli a mano. Un ADR fissa le regole.
- **Si vede:** stessa disposizione, colori e testo nuovi in tutta l'app. È il passo che tocca più file e meno comportamento.
- **Pubblicato il 2026-12-30** ([ADR 0067](../adr/0067-regole-grafiche.md)): colori in `apps/web/src/app/theme.css`. Swap tiene i nomi vecchi, dipinti con i colori nuovi, fino al passo 5.

### 2 — Menu laterale e struttura della pagina
- Menu a sinistra sopra i 900 px; sotto, barra in basso come oggi. Contenuto fino a circa 1700 px.
- Componenti comuni: intestazione, tabella che su telefono diventa elenco, scelta a segmenti, cifre grandi, stati vuoti.
- **Pubblicato il 2026-12-30.** Il menu e le schede di ogni sezione stanno in un solo file, `apps/web/src/lib/sections.ts`. Intestazione, scelta a segmenti e cifre grandi c'erano già in
  `components/ui.tsx`; gli elenchi vuoti ora hanno un componente solo (`Empty`). La tabella si fa nel passo 3, insieme all'elenco delle coin, che è il primo a usarla.

### 3 — Portfolio
- Overview come nel modello; poi Analytics, Activity, Wallets e la pagina di una coin.
- Resta tutto quello che c'è oggi: euro e bitcoin con un tocco sul totale, profitto e perdita, monete piccole e spam nascosti, note sul grafico, avvisi degli airdrop.
- Si aggiunge **NumberFlow** (gratuita, MIT, versione esatta) per le cifre che scorrono. È l'unica libreria nuova.
- **Pubblicato il 2026-12-30.** Pezzi comuni nuovi, da usare nei passi 4 e 5: `components/list-table.tsx` (tabella che dove lo spazio è poco diventa
  elenco), `components/figure.tsx` (cifra grande che scorre), `components/split-bar.tsx` (le parti di un intero), e in `components/ui.tsx` `Section`, `Columns`, `Facts`. I singoli movimenti
  non hanno il valore in dollari: l'API non lo manda, e aggiungerlo è un lavoro sui dati, non sull'aspetto.

### 4 — Agents e trading
- **Wallets è l'elenco dei wallet**, anche quando è uno solo. Dentro ogni wallet si sceglie **Spot** o **Perp**; in Perp si sceglie il DEX, con grafico e ordine affiancati.
- Su telefono l'ordine si apre con *Trade*, in un pannello dal basso.
- Overview, Bots, Lab con tutte le sue prove.
- L'ordine conserva ogni funzione di oggi: limite, più obiettivi, trailing stop, pareggio, orario di chiusura. Quelle meno usate stanno chiuse sotto.
- *Pause all* e *Flatten all* restano in fondo a Wallets.
- **È il passo delicato,** perché ci sono soldi veri: cambia solo l'aspetto, non il codice che prepara e manda gli ordini. Prima della pubblicazione, prova completa in locale;
  dopo, un ordine piccolo dell'utente per DEX.

- **Piano confermato dall'utente il 2026-12-30, in tre parti,** ognuna con le schermate e il suo ok prima di pubblicare. Una correzione ai disegni: la scelta dell'exchange resta
  l'elenco di oggi (`venue-picker.tsx`), non quattro pulsanti.
  - **4a, Overview, Wallets e pagina di un wallet (Spot):** pubblicata il 2026-12-30. Cifre senza riquadri; posizioni aperte in tabella, con il punto in cui è il prezzo fra stop e
    obiettivo (`stop-to-target.tsx`); ultimi movimenti aperti, con le posizioni chiuse per prime; bot e wallet di lato.
  - **4b, Perp e ordine:** pubblicata il 2026-12-30. Sui computer grafico grande e ordine sempre aperto a destra, con le stesse linee sul grafico (ingresso, uscite, liquidazione e quelle
    dell'ordine che si compila); posizioni, ordini e storico in righe sotto il grafico, con *Liquidation guard* e *Flatten* sotto l'elenco. Sul telefono l'ordine si apre con *Trade*, come prima.
    I conti dell'ordine stanno in `lib/ticket-form.ts`, spostati com'erano da `trade.tsx`; la chiamata che lo manda non è cambiata.
    Dopo un ordine mandato la scheda si svuota e tiene mercato e direzione. Volume, open interest e funding del mercato non ci sono: l'API non li manda.
  - **4c, Bots e Lab:** pubblicata il 2026-12-30. Pagina di un bot con il risultato in alto, posizione e grafico al centro, capitale e diario a destra; bot e prove in righe
    (`bot-row.tsx`, `TrialTable`); nel Lab prima ciò che aspetta una decisione (*For you*), poi Trading e Funding, e chiusi in fondo punti, swap, prove finite ed *Eye test*.
    Le pagine delle prove hanno le cifre in alto e a destra *Where it is* e *How it works*. *Trade ideas* e la pagina di un'idea usano tutta la larghezza; il modulo dell'ordine è lo stesso.
    Nella pagina di una coin linea e candele sono due simboli, sotto il grafico accanto al periodo (`chart-kind.tsx`).
    Nei grafici la linea e le candele si fermano prima delle cifre a destra, anche sul telefono (`lib/chart-gutter.ts`): segnalato dall'utente, corretto dopo la pubblicazione.
  - **Correzioni chieste dall'utente il 2026-12-30, dopo la 4c** (pubblicate lo stesso giorno):
    - **Un solo menu a tendina in tutta l'app,** quello di Swap: un pannello con loghi, nome, riga piccola e ricerca da otto voci in su (`components/picker.tsx`). L'elenco del browser non si usa
      più, e il linter lo rifiuta.
    - *Send* ha lo stesso riquadro degli swap: quantità e coin insieme, destinazione scelta dallo stesso elenco. Anche il mercato del perp si sceglie così, con il prezzo di ognuno.
    - **Il grafico del perp sta solo dentro *Trade*,** anche sui computer, dove la scheda si apre larga: grafico a sinistra, ordine a destra. Annulla l'ordine sempre aperto della 4b.
    - Pagina di un wallet sui computer nello stesso ordine del telefono: a sinistra totale, Spot e Perp, conto, pulsanti ed elenchi; a destra, uguali per i due lati, il valore nel tempo e i bot.

### 5 — Earn, Smart Money, Swap e pagine dell'account
- Swap per ultima, quando il lavoro in corso su quella pagina è finito.
- **Piano del 2026-12-30: la parte 1 è confermata dall'utente.** Tre parti, ognuna con le schermate e l'ok dell'utente; poi *Market* e Swap, con un piano loro.
  - **Parte 1, Earn (Overview, Positions, Ideas):** totale grande, guadagno al giorno e divisione per tipo; posizioni e idee in righe che si aprono con tutti i dettagli di oggi;
    premi da ritirare ed entrate del periodo di lato; filtri di *Find a pool* su una riga.
    **Pubblicata il 2026-12-31.** Rispetto ai disegni: *Earned* ha una colonna solo nelle deleghe (per le altre posizioni non si sa quanto ha reso ognuna, sarebbe stata
    vuota); in *Find a pool* si vedono le prime 10 pool e le prime 5 campagne, il resto con *Show more*; il segno di una posizione è quello della sua rete. Le barre con cifre e date valgono anche per le
    commissioni in *Analytics*. Le regole delle righe stanno in `lib/position-view.ts` e `lib/pool-view.ts`, con i test.
  - **Sezioni che si distinguono (chieste e scelte dall'utente il 2026-12-30, variante C):** la colonna laterale sta su una fascia più scura, larga fino al bordo dello schermo; fra una sezione e l'altra c'è una
    riga sottile; solo il blocco in cui si agisce (*Spot* o il DEX) ha un fondo morbido. Vale per tutte le pagine a due colonne, da `Columns` e `WorkArea` in `components/ui.tsx`. Una posizione aperta è una linea
    dallo stop al take profit, con quanto si perde o si guadagna; l'indirizzo del wallet su Arch sta in *Deposit*. Pubblicata il 2026-12-31.
  - **Grafici fino al bordo (chiesto dall'utente il 2026-12-30):** linea, candele e barre arrivano in fondo a destra; i valori in dollari stanno sopra il grafico, nel punto dove non passa niente
    (`lib/chart-labels.ts`, con i test). Pubblicati il 2026-12-31 insieme al resto.
  - **Parte 2, Airdrops:** elenco in righe, con tutto quello che aspetta l'utente in alto; scheda in due colonne, con *My setup* in lettura e il modulo dietro *Edit*; pagine dell'operatore
    (*Radar*, candidato, revisione, modifica della scheda).
    **Pubblicata il 2026-12-31.** In alto *For you*: avvisi, punti da segnare e premi su Merkl. Punti e *Track* si usano anche dalla riga dell'elenco. Se una lettura non riesce,
    la pagina resta e lo dice in una riga. "Claim open" e "New" sono azzurri: il verde resta per i guadagni.
  - **Parte 3, Account:** *Security*, *Telegram alerts*, *Invite people*, *Admin*, ingresso e primo accesso. **Pubblicata il 2026-12-31:** niente riquadri, sezioni come nelle altre pagine.
    *Security*: accessi (passkey, *Add a device*, sessioni) al centro, codici di recupero e attività di lato, registro in fondo. *Telegram alerts*: interruttori. *Invite people*: modulo e inviti in righe.
    *Admin*: in alto ciò che richiede l'operatore (signer bloccato, lavori falliti), poi signer, lavori con i falliti per primi, scansioni che si aprono; code, servizi e backup di lato.
    Il codice di accesso, conferma e sblocco non cambia.
  - **Margine dei grafici sul telefono (chiesto il 2026-12-31):** linea e candele stanno nei margini della pagina, come il resto. Pubblicato lo stesso giorno.
  - **Fondo chiaro (`WorkArea`) su altre pagine:** scelto dall'utente il 2026-12-31 per Portfolio, coin, *Overview* di Earn e scheda di un airdrop, pubblicato lo stesso giorno.
    Poi anche *Every coin* di Analytics, *Positions* di Earn e *Latest movements* di Agents (chiesto dall'utente lo stesso giorno; pubblicato il 2026-12-31).
    Uno solo per pagina, sotto ciò di cui la pagina parla; non nel Lab.
  - **Market (la pagina *Smart Money* di oggi): piano confermato dall'utente il 2026-12-31.** Voce del menu *Market*, con i vecchi indirizzi che continuano a funzionare. Quattro parti, ognuna con le schermate e l'ok:
    1. **News:** in alto l'umore del mercato (cinque cifre, le altre con un tocco) sul fondo chiaro; notizie al centro, segnali di lato. Chi non è operatore vede *Overview*, con umore e segnali senza notizie.
       **Pubblicata il 2026-12-31.** Fino alle parti 2 e 3 le schede sono quattro: *News*, *Coins* (con il confronto trader e folla di lato), *Following* (con le ultime 24 ore), *Discover*.
    2. **Coins:** elenco in righe con prezzo, variazione, funding e da che parte stanno i trader; qui passa anche il confronto fra trader e folla. Il pannello della coin tiene tutto quello di oggi.
       **Pubblicata il 2026-12-31.** Sui computer ogni coin è una riga con trader, scommessa netta, funding di Hyperliquid e prezzo; il pannello è in due colonne. Sul telefono la
       scommessa netta sta sotto il prezzo e il funding nel pannello.
    3. **Traders: non si fa più** (scelta dell'utente del 2026-12-31, senza aspettare la misura). Si tolgono *Following*, *Discover*, la pagina del trader, l'elenco di chi tiene una coin e
       *Follow*: Market resta con *News* e *Coins*. Resta il dato d'insieme (da che parte stanno i migliori trader), con una riga nelle spiegazioni sull'esito della prima misura.
       Server, dati e wallet già seguiti restano: dopo la seconda misura (verso il 2027-01-02) si decide quali letture spegnere e se *Best traders* cambia nome. **Pubblicata il 2026-12-31.**
    4. **Sources** (blocco 5c delle [sistemazioni](fase-sistemazioni.md)): aggiungere e togliere un canale con la prova di lettura, accendere e spegnere le fonti, quante notizie tenute e scartate. Tocca
       anche API e database. **Pubblicata il 2026-12-31:** il pannello si apriva da *News*. Lo stesso giorno l'utente ha chiesto di togliere filtri e *i* dalle notizie: l'elenco dei canali passa in *Admin*, *News channels*.
    - Una lettura che non riesce lascia la pagina e lo dice in una riga. Le notizie restano solo per l'operatore finché non si verifica se le immagini si possono mostrare. *Add a post from X* resta fuori.
  - **Earn sul telefono in una pagina sola (scelta dall'utente il 2026-12-31, variante A di tre disegni):** le schede non funzionavano. Sotto i 900 px non ci sono: totale, guadagno al
    giorno e premi da ritirare; *What you have*, con ogni tipo che si apre sul posto (posizioni ed entrate del periodo); *Earn more*, con *Ideas* e *Airdrops* come pagine loro e *← Earn* per
    tornare. Gli indirizzi non cambiano: `?type=lending` apre quel tipo. Sul computer restano le voci del menu.
    **Pubblicata il 2026-12-31**, insieme a:
    - **niente sottotitoli che spiegano una pagina o una sezione** (chiesto dall'utente): restano avvertenze, istruzioni dei moduli e dati; le regole utili di *Trade ideas*, *Eye test*, *Radar* e schede stanno dietro una *i*;
    - ***Ideas* su due colonne sui computer** (chiesto dall'utente), con le campagne di lato a *Find a pool*, che ha il fondo chiaro;
    - **nella pagina di un wallet di Agents** ciò che sta sotto le schede (Bots) segue l'altezza della scheda aperta: prima restava uno spazio vuoto.
  - **Swap, piano confermato dall'utente il 2026-12-31,** con la pagina unica dell'operatore. Tre parti, ognuna con le schermate e l'ok. Si passa ai colori nuovi e si toglie `swap-colors.css`; il codice che chiede i prezzi e apre gli scambi non cambia.
    1. **La pagina.** Sui computer *You send* e *You receive* restano affiancati, sul fondo chiaro; sotto, a sinistra gli indirizzi e a destra tempo, cambio, minimo e tasto. *Your swaps* diventa
       una tabella (scambio, a che punto è, quando, *Show address*), sul telefono righe. Sul telefono il modulo resta com'è. Stesso stile per scelta della coin, *Review the swap* e indirizzo di deposito. **Pubblicata il 2026-12-31.**
    2. **My wallets** (blocco 3 delle [sistemazioni](fase-sistemazioni.md)): i propri wallet dentro il campo, al posto di *Paste* (tolto: il browser può negarlo), per l'arrivo e per il rimborso. **Pubblicata il 2026-12-31.**
       Con questa, chiesto dall'utente lo stesso giorno, **lo swap a passi:** un solo pannello (*Your swap*) che non cambia forma dal deposito alla fine. In alto le due coin e una linea che si riempie;
       sotto i passi (deposito, conferma della rete, scambio, consegna) con le transazioni. Se torna indietro i passi diventano deposito, *Not swapped* con il motivo, rimborso.
    3. **Pagine intorno.** Una sola pagina dell'operatore con costi, gas e limiti, frase, pausa, commissione, fornitori e *Who to pay*; in Swap restano le strade del preventivo. *Invite and earn* e la pagina
       dell'invito nello stesso stile. **Pubblicata il 2026-12-31.** La pagina è *Swap* → *Operator* (`/swap/operator`), con dentro anche i costi: `/swap/costs` non c'è più.
       *Compare the routes* è passato in Operator il 2026-12-31; *Invite and earn* ha solo il proprio link e i propri pagamenti.
    - Da non perdere: reti in una riga che scorre, ricerca solo fra coin e reti che si possono scambiare, cambio che si inverte al clic, spunta per il rimborso allo stesso indirizzo, niente
      confronto con il mercato né quota dei referral per gli utenti. La pagina deve reggere anche senza menu e senza sessione ([piano S-5](fase-swap-5.md)).
  - Verde solo per ciò che è già stato guadagnato: i rendimenti promessi dalle idee diventano bianchi, i rischi restano scritti e in ambra se c'è una nota.

## Come si incastra con gli altri lavori
- **[Sistemazioni](fase-sistemazioni.md), blocchi 1 e 2** (data della home, errori che cancellano la pagina): prima del passo 3, perché sono errori sulle stesse pagine.
- **Sistemazioni, blocco 4** (Smart Money diventa *Market*): insieme al passo 5, per non rifare la pagina due volte.
- **Ordine confermato dall'utente il 2026-12-29:** Swap S-4d pubblicato → sistemazioni 1 e 2 → passo 1 → passo 2 → passi 3 e 4 → passo 5, con *Market* fatta una volta sola nello stile nuovo.
  S-4d è pubblicato. Tutto il resto, dalle sistemazioni 1 e 2 in poi, lo fa una sola chat nuova; quella di Swap va avanti con altro e i file di Swap restano suoi fino al passo 5.
- **Swap S-4:** non si tocca finché non è pubblicato. Nel passo 1 i suoi file si sistemano per ultimi.

## Finito quando
- Per ogni pagina toccata: schermate prima e dopo a 390, 768, 1280 e 1920 px, senza testi tagliati né scorrimento laterale.
- Contrasto di almeno 4,5 per tutto il testo; tutto si usa da tastiera; niente animazioni con "riduci movimento".
- Nessun colore scritto a mano nelle pagine già passate.
- Le stesse funzioni di prima: [elenco](ristrutturazione-grafica-funzioni.md) spuntato, e testi e comandi estratti dal codice confrontati prima e dopo. `pnpm check` verde.
