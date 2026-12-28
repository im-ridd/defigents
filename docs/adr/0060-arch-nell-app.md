# 0060 — Arch: un terzo indirizzo dalla stessa frase, denaro che esce solo verso il proprio wallet o la rubrica

- **Stato:** Accettato il 2026-12-27. **Modificato lo stesso giorno al punto 5:** l'utente ha fatto notare che il sito di Arch accetta anche un
  indirizzo di prelievo scritto a mano. Il prelievo può quindi andare anche agli indirizzi della rubrica, con le regole di *Send*.
- **Data:** 2026-12-27
- **Base:** [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (chiavi e rubrica dei prelievi) ·
  [ADR 0042](0042-esecuzione-di-agents.md) (mandati e tetti) · [ADR 0049](0049-motore-e-api-per-piu-dex.md) (più DEX) ·
  [ADR 0051](0051-ordini-su-pacifica.md) (ordini senza risposta) · [ricerca 12](../research/12-trading-sui-dex-con-airdrop.md#arch)

## Contesto
Arch è un DEX di perp su una chain sua, con un airdrop in corso. Per la nostra app è il più adatto dei tre candidati: ogni ordine è firmato, la
chiave per gli ordini non può prelevare, un ordine perso si ritrova con il suo numero.

Quattro cose sono diverse dagli altri DEX:
1. **L'indirizzo.** Il conto è una chiave di tipo Bitcoin (Taproot). I nostri wallet hanno solo un indirizzo EVM e uno Solana.
2. **Il denaro passa da un ponte.** Si mandano USDC a un indirizzo di deposito e arrivano come aUSD nel conto di trading. Il ponte non è
   documentato: lo si conosce solo da come lo usa l'app di Arch.
3. **Le commissioni della chain si pagano in ARCH**, che non si compra da nessuna parte dell'app.
4. **La rete di prova è spenta.** Il primo ordine nostro sarà con soldi veri.

Le prove del 2026-12-27 sul ponte, senza soldi, hanno chiarito il punto 3: **depositare e fare trading non costa ARCH.** Il primo versamento
apre anche il conto di trading, e la commissione la paga il ponte. L'ARCH serve **solo per prelevare**, e ne basta pochissimo.

## Decisione
### 1. Il terzo indirizzo nasce dalla stessa frase
- Percorso standard dei wallet Taproot (BIP-86, `m/86'/0'/0'/0/0`). La frase esportata ritrova lo stesso conto nei wallet Bitcoin che
  seguono lo standard, e da lì nell'app di Arch.
- Vale per i wallet con la frase, **anche quelli già creati**: *Enable* su Arch chiede al signer di calcolare l'indirizzo e lo salva. Un wallet
  importato con una sola chiave privata non può usare Arch, e la pagina lo dice.
- È solo il conto su Arch. L'app non lo mostra come indirizzo Bitcoin e non ci fa mandare bitcoin.

### 2. Che cosa firma il signer
Il signer riscrive ogni messaggio dai dati che ha controllato. Non firma mai un testo o una transazione ricevuti già pronti.

| Con quale chiave | Firma | Solo se |
|---|---|---|
| Ordini | ordini a mercato, limite, stop e take profit; cancellazioni; leva; margine | sta nel mandato e nei tetti; c'è sempre un prezzo peggiore accettato |
| Wallet | approvazione o revoca della chiave per gli ordini | la chiave l'ha creata lui, per 30 giorni al massimo |
| Wallet | accesso al ponte | il testo ha esattamente la forma attesa, con il proprio indirizzo |
| Wallet | prelievo da Trading al wallet su Arch | il destinatario è **lo stesso wallet** |
| Wallet | uscita dal ponte | paga USDC all'indirizzo EVM o Solana **dello stesso wallet**, che il signer ricalcola dalla frase, oppure a un indirizzo della rubrica attivo da 24 ore o a un altro wallet di Agents: lo controlla il signer nel database |

**Tutto il resto è rifiutato**: depositi o prelievi per altri conti (il programma di Arch li permette), commissioni a terzi, altri programmi.

Tetti e pausa sono quelli di sempre: 500 USDC per ordine, 2.000 al giorno, 20 ordini che aprono al minuto, sommati fra i DEX. In pausa passano solo
cancellazioni, ordini che riducono e prelievi verso sé stessi, mai verso altri indirizzi.

### 3. La chiave per gli ordini si rinnova da sola
Dura al massimo 30 giorni. Se scadesse con una posizione aperta, il motore non potrebbe più spostare lo stop né chiudere. Quindi la rinnova
dopo 20 giorni, senza chiedere niente all'utente. Se non ci riesce riprova ogni ora, e se dopo un giorno non è ancora riuscito avvisa su Telegram.
In quel momento la chiave vale ancora 9 giorni. Tocca solo le chiavi fatte dall'app: quelle della loro app, sullo stesso conto, restano.

### 4. Deposito
- L'app chiede al ponte l'indirizzo di deposito, con destinazione *Trading*, e lo mostra. Reti: Arbitrum, Base, Ethereum, Solana, HyperEVM.
  **Minimo 10 USDC per versamento.**
- **Quell'indirizzo ce lo dà il server di Arch e non possiamo ricalcolarlo.** È il punto più debole del percorso, quindi:
  - si salva la prima volta e si richiede prima di ogni uso: se cambia, l'app si ferma e avvisa;
  - per mandarci fondi da un wallet dell'app entra nella rubrica dei prelievi come ogni indirizzo nuovo: passkey e **24 ore di attesa**, una
    volta sola. Da un wallet esterno si può mandare subito;
  - il primo versamento è di 10-20 USDC.
- **Niente deposito senza via d'uscita:** l'indirizzo compare solo quando il wallet ha l'ARCH per prelevare (punto 6).
- **L'arrivo si legge sulla chain di Arch**, dall'istruzione con cui il ponte accredita il conto (`0x18`): la loro API non ha un elenco dei
  versamenti. Controllato su una ventina di accrediti veri.
- La pagina dice il rischio in una riga, con i numeri del giorno: quanto capitale ha il market maker e quante posizioni ha contro.
- Nessun limite al denaro sul conto (scelta dell'utente, che tiene circa 100 dollari per DEX).

### 5. Prelievo: un pulsante, due passi
1. Da Trading al wallet su Arch. Firmano in due, il wallet e Arch.
2. Dal wallet su Arch alla rete scelta. La transazione la scriviamo noi, e a che punto è si legge sulla chain, senza il loro server.

**A chi:** di norma al wallet stesso; a scelta un indirizzo della rubrica già attivo o un altro wallet di Agents. Un indirizzo scritto al momento
no: va prima salvato, con passkey e 24 ore di attesa.

**Una transazione vale circa 4 secondi**, perché Arch rifiuta quelle basate su un blocco vecchio di 150 blocchi e ne fa circa 37 al secondo. Il blocco si
legge quindi per ultimo, si firma e si manda subito; se è già vecchio si rifà, tre volte al massimo. Se all'ultimo passo Arch non
risponde, l'esito si cerca sulla chain con il numero del prelievo: non si paga due volte. Chiesto e mai arrivato sulla chain per 10 minuti,
risulta fallito e i dollari sono ancora su Arch.

Il primo prelievo apre anche il conto aUSD del wallet: una transazione in più, una volta sola. Se il secondo fallisce, i dollari restano nel wallet su Arch e l'app propone di riprovare.
**Quando è arrivato:** il ponte paga in meno di un minuto, ma sulla chain di Arch lo segna solo 15-24 minuti dopo (il primo prelievo vero, e altri 6
pubblici, il 2026-12-27). L'app guarda quindi prima il wallet che riceve, se è nostro. Per un indirizzo della rubrica vale solo il segno del ponte: la riga
può restare fino a mezz'ora.

**Minimo 10 USDC, costo 0,10.** Esempio: con 100 USDC ne arrivano 99,90; con 8 USDC non si può uscire finché non se ne aggiungono.

### 6. ARCH per prelevare
- *Enable* chiede l'ARCH al distributore di Arch, una volta per wallet: è quello che la loro app usa da sola per ogni wallet nuovo.
- Se risponde di no, la pagina mostra l'indirizzo Arch del wallet e chiede di mandarcene un po' da un altro wallet. Basta 0,0001 ARCH.
- Prima di ogni prelievo si controlla che ce ne sia abbastanza.

### 7. Ordini
- Margine isolato, mercati da un elenco scritto a mano, come su Pacifica e Imperial.
- **Ordine senza risposta:** il motore scrive il numero dell'ordine nel database prima di mandarlo, e con quello lo ricerca. Vale anche quando la
  risposta è 503: può arrivare da chi sta davanti ad Arch, quindi non si dà mai per certo che l'ordine non sia partito.
- **Una sola posizione per mercato:** un ordine contro quella aperta è rifiutato; per ridurla si chiude, tutta o in parte.
- **Lo storico lo teniamo noi**, perché Arch ricorda un ordine finito solo per circa 12 ore. Se il motore resta fermo più a lungo,
  ricostruisce dagli scambi del conto; se non torna, mette in pausa il wallet e avvisa.
- **Stop e take profit di un ordine a limite** partono con lui e non hanno un nostro numero: si riconoscono dall'ordine a cui sono legati. Finché
  aspettano, da soli non si possono togliere: spariscono annullando l'ordine, oppure si tolgono appena è stato eseguito.
- **Quelli di un ordine a mercato** Arch non li accetta insieme: il motore li manda appena l'ordine è eseguito. Per quel momento la posizione è
  senza stop, e la pagina dell'ordine lo dice.
- **Trailing del motore**, perché Arch non ne ha uno. Prima si mette lo stop nuovo, poi si toglie il vecchio: la posizione non resta mai senza.
- *Flatten*, *Flatten all*, guardia della liquidazione e avvisi Telegram valgono anche qui.
- **All'inizio 20 USDC al massimo per ogni ordine che apre**, come sugli altri DEX. Il tetto si toglie quando i primi ordini veri sono stati
  ritrovati tutti. **Tolto con la 9-6c (2026-12-28):** vale quello della piattaforma, 500 USDC.
- Niente bot per ora.

### 8. In caso di emergenza
Se la nostra app non funziona, l'utente esporta la frase, la apre in un wallet Bitcoin e preleva dall'app di Arch. Se è Arch a non rispondere, la
chain prevede un'uscita senza la loro firma. Il signer non la firma in questa versione: non abbiamo potuto provarla fino in fondo.

## Che cosa può fare chi entra nel server
- **Con la chiave per gli ordini:** aprire e chiudere in perdita dentro mandati e tetti. Non può prelevare.
- **Chiedendo firme al signer:** far uscire i dollari verso il wallet dell'utente o verso un indirizzo che è in rubrica da 24 ore, come già con
  *Send*. Da nessun'altra parte.
- **Cambiando l'indirizzo di deposito mostrato:** rubare un versamento. Lo limitano le 24 ore della rubrica, il confronto con l'indirizzo salvato e
  il primo versamento piccolo. **Per chi manda da un wallet esterno le 24 ore non valgono**, e resta solo la prova piccola.

## Alternative
- **Usare Arch solo dalla loro app.** Costo zero e nessun codice, ma niente mandati, avvisi, trailing e storico insieme agli altri DEX.
- **Usare la chiave EVM del wallet come chiave Arch.** La matematica è la stessa e non servirebbe un terzo indirizzo.
  Però la stessa chiave firmerebbe per due reti diverse, e la frase esportata non ritroverebbe il conto.
- **Usare l'SDK di Arch nel signer.** Una dipendenza in più nel servizio che tiene le chiavi, per circa duecento righe già provate.
- **Far scrivere un indirizzo qualsiasi al momento del prelievo**, come sul sito di Arch. Chi entrasse nel server potrebbe mandare i dollari dove
  vuole. La rubrica dà la stessa libertà, con un giorno di attesa la prima volta.
- **Firmare ogni ordine con la chiave del wallet**, senza chiave per gli ordini. La chiave che muove il denaro firmerebbe
  centinaia di volte al giorno.
- **Aspettare che torni la rete di prova.** Non c'è una data, e intanto l'airdrop va avanti.

## Conseguenze
- Il deploy del primo blocco riavvia il signer: va sbloccato a mano. Il secondo non lo tocca.
- Il ponte può cambiare senza preavviso. Se cambia si fermano i depositi; i prelievi dipendono solo dal programma sulla chain.
- Finché Arch non pubblica le coperture del suo market maker, il denaro sul conto è denaro che si può perdere per intero.
- Un terzo indirizzo entra in database, API e web. La chain di Arch **non** entra nel portafoglio generale: si legge solo il conto.

## Blocchi
1. **9-6a, conto e denaro.** Indirizzo, signer completo, *Enable*, ARCH, deposito, prelievo, saldo. *Finito quando* l'utente ha versato 20 USDC e
   ne ha ripresi una parte. **Prima di qualsiasi ordine**, così si sa che dall'app si esce.
2. **9-6b, ordini.** Tutto il punto 7. *Finito quando* l'utente ha aperto, protetto con uno stop, spostato e chiuso una posizione piccola.
3. **9-6c, dopo i primi ordini veri.** Correzioni e tetto di 20 USDC tolto. Su Imperial proprio qui sono usciti tre errori; qui nessuno.
   Resta la prudenza sugli invii senza risposta (`provenLookup`): non è ancora capitato, e un ordine a limite è firmato per mesi, quindi potrebbe
   arrivare tardi. In quel caso il wallet si ferma e avvisa.

## Che cosa c'è nella 9-6a
Signer (`apps/signer/src/venues/arch`), adapter (`packages/arch`), tabella `arch_accounts` (migrazioni 0159-0160: si legge e si aggiunge, non si
modifica), job del worker, API (`/agents/wallets/:id/arch`) e la voce *Arch* fra gli exchange nella pagina del wallet. Il saldo entra nel valore del wallet, e versamenti e
prelievi arrivano anche su Telegram.

## Che cosa c'è nella 9-6b
Mercati, candele, prezzi e ordini in `packages/arch`; il motore li serve con `apps/engine/src/arch.ts` e rinnova la chiave con
`apps/engine/src/trading-key.ts`. In `trade_orders` la colonna `sent_as` tiene il numero con cui l'ordine è partito (migrazioni 0161-0162).
Nella pagina del wallet Arch è ora un exchange come gli altri, e le sue posizioni sono anche nella panoramica di Agents. Il primo passo si chiama
*Open account* (nella 9-6a era *Enable*), perché *Enable* è il pulsante che attiva il trading, come sugli altri. Il signer non cambia.

## Verifica
Script in `spikes/execution/src/perp/arch-*.mjs`, senza soldi:
- Ordini, stop, leva, cancellazioni e chiave per gli ordini: byte e firme uguali agli esempi di Arch. La sua API vera accetta le nostre firme, da PC e
  dal VPS, e rifiuta quelle alterate.
- Conto aperto con una transazione nostra sulla chain di prova. 37 depositi e prelievi di altri, riscritti dal nostro codice, uguali.
- **Ponte** (`arch-bridge.mjs`): un wallet usa e getta entra con la nostra firma e ottiene gli indirizzi per le cinque reti. Richiesti di nuovo sono
  uguali, e un altro wallet ne ha altri. L'accesso dura un'ora.
- **Uscita dal ponte:** i 2 prelievi trovati fra le ultime 200 transazioni, riscritti dal nostro codice, sono uguali.
- **Primo versamento di un conto pubblico:** ha aperto lui il conto di trading, e ha pagato il ponte.
- Dalla frase di prova dello standard BIP-86 esce la chiave attesa.
- **In produzione, 2026-12-27:** il ponte risponde al VPS, e il distributore ha dato 0,001 ARCH al primo wallet dell'app (ne bastano 0,00003).
- **Con soldi veri, 2026-12-27:** 11 USDC versati e 11 prelevati, 10,90 arrivati in mezzo minuto.

- **Ordini veri, 27 e 28 dicembre 2026:** aperture e chiusure a mercato, chiusura di metà, un limite annullato con il suo stop, stop, take profit e
  trailing. I 13 ordini arrivati ad Arch, cercati **solo con il numero con cui sono partiti**, sono stati ritrovati tutti con lo stato giusto; un numero
  mai inviato non risulta. Nessuno scambio scambiato per "di altri".
- **Interruzione di Arch, 2026-12-28 01:33 UTC, una ventina di secondi:** l'app si è ricollegata da sola e lo stop era ancora al suo posto.

- **Stop scattato, 2026-12-28 02:27 UTC:** eseguito a 48.577 contro i 48.587 chiesti. Era il doppio della posizione rimasta e ha chiuso solo quella; dopo
  sei secondi l'app ha tolto gli altri stop.

**Non verificato:** un ordine rimasto senza risposta, il rinnovo della chiave; che un wallet Bitcoin ritrovi davvero il conto nell'app di Arch; se l'Italia è
fra i Paesi esclusi, perché le condizioni d'uso non sono pubblicate.

## Quando rivederla
- Se il ponte cambia indirizzo o forma, o Arch ne pubblica la documentazione.
- Se il distributore di ARCH rifiuta i nostri wallet.
- Se Arch pubblica condizioni d'uso che escludono l'Italia o le app di terzi.
- Se si vogliono tenere somme più alte: prima vanno viste le coperture del market maker e provata l'uscita senza Arch.
