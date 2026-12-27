# 0060 — Arch: un terzo indirizzo dalla stessa frase, denaro che torna solo al proprio wallet

- **Stato:** Proposto il 2026-12-27. Nessun codice prima del via dell'utente.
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
| Wallet | uscita dal ponte | paga USDC all'indirizzo EVM o Solana **dello stesso wallet**, che il signer ricalcola dalla frase |

**Tutto il resto è rifiutato**: depositi o prelievi per altri conti (il programma di Arch li permette), commissioni a terzi, altri programmi.

Tetti e pausa sono quelli di sempre: 500 USDC per ordine, 2.000 al giorno, 20 ordini che aprono al minuto, sommati fra i DEX. In pausa passano solo
cancellazioni, ordini che riducono e prelievi verso sé stessi.

### 3. La chiave per gli ordini si rinnova da sola
Dura al massimo 30 giorni. Se scadesse con una posizione aperta, il motore non potrebbe più spostare lo stop né chiudere. Quindi la rinnova
dopo 20 giorni, senza chiedere niente all'utente; se non ci riesce riprova ogni giorno e avvisa su Telegram.

### 4. Deposito
- L'app chiede al ponte l'indirizzo di deposito, con destinazione *Trading*, e lo mostra. Reti: Arbitrum, Base, Ethereum, Solana, HyperEVM.
  **Minimo 10 USDC per versamento.**
- **Quell'indirizzo ce lo dà il server di Arch e non possiamo ricalcolarlo.** È il punto più debole del percorso, quindi:
  - si salva la prima volta e si richiede prima di ogni uso: se cambia, l'app si ferma e avvisa;
  - per mandarci fondi da un wallet dell'app entra nella rubrica dei prelievi come ogni indirizzo nuovo: passkey e **24 ore di attesa**, una
    volta sola. Da un wallet esterno si può mandare subito;
  - il primo versamento è di 10-20 USDC.
- **Niente deposito senza via d'uscita:** l'indirizzo compare solo quando il wallet ha l'ARCH per prelevare (punto 6).
- La pagina dice il rischio in una riga, con i numeri del giorno: quanto capitale ha il market maker e quante posizioni ha contro.
- Nessun limite al denaro sul conto (scelta dell'utente, che tiene circa 100 dollari per DEX).

### 5. Prelievo: un pulsante, due passi
1. Da Trading al wallet su Arch. Firmano in due, il wallet e Arch.
2. Dal wallet su Arch alla rete scelta. La transazione la scriviamo noi, e a che punto è si legge sulla chain, senza il loro server.

L'app mostra i due passi, come già fa per gli altri DEX. Se il secondo fallisce, i dollari restano nel wallet su Arch e l'app propone di riprovare.
**Minimo 10 USDC, costo 0,10.** Esempio: con 100 USDC ne arrivano 99,90; con 8 USDC non si può uscire finché non se ne aggiungono.

### 6. ARCH per prelevare
- *Enable* chiede l'ARCH al distributore di Arch, una volta per wallet: è quello che la loro app usa da sola per ogni wallet nuovo.
- Se risponde di no, la pagina mostra l'indirizzo Arch del wallet e chiede di mandarcene un po' da un altro wallet. Basta 0,0001 ARCH.
- Prima di ogni prelievo si controlla che ce ne sia abbastanza.

### 7. Ordini
- Margine isolato, mercati da un elenco scritto a mano, come su Pacifica e Imperial.
- **Ordine senza risposta:** il motore scrive il numero dell'ordine nel database prima di mandarlo, e con quello lo ricerca.
- **Lo storico lo teniamo noi**, perché Arch ricorda un ordine finito solo per circa 12 ore. Se il motore resta fermo più a lungo,
  ricostruisce dagli scambi del conto; se non torna, mette in pausa il wallet e avvisa.
- **Stop e take profit messi con l'ordine** non hanno un nostro numero: si riconoscono dall'ordine a cui sono legati.
- **Trailing del motore**, perché Arch non ne ha uno. Il vecchio stop si toglie e il nuovo si mette nella stessa richiesta.
- *Flatten*, *Flatten all*, guardia della liquidazione e avvisi Telegram valgono anche qui.
- **All'inizio 20 USDC al massimo per ogni ordine che apre**, come sugli altri DEX. Il tetto si toglie quando i primi ordini veri sono stati
  ritrovati tutti.
- Niente bot per ora.

### 8. In caso di emergenza
Se la nostra app non funziona, l'utente esporta la frase, la apre in un wallet Bitcoin e preleva dall'app di Arch. Se è Arch a non rispondere, la
chain prevede un'uscita senza la loro firma. Il signer non la firma in questa versione: non abbiamo potuto provarla fino in fondo.

## Che cosa può fare chi entra nel server
- **Con la chiave per gli ordini:** aprire e chiudere in perdita dentro mandati e tetti. Non può prelevare.
- **Chiedendo firme al signer:** far tornare i dollari al wallet dell'utente, da nessun'altra parte.
- **Cambiando l'indirizzo di deposito mostrato:** rubare un versamento. Lo limitano le 24 ore della rubrica, il confronto con l'indirizzo salvato e
  il primo versamento piccolo. **Per chi manda da un wallet esterno le 24 ore non valgono**, e resta solo la prova piccola.

## Alternative
- **Usare Arch solo dalla loro app.** Costo zero e nessun codice, ma niente mandati, avvisi, trailing e storico insieme agli altri DEX.
- **Usare la chiave EVM del wallet come chiave Arch.** La matematica è la stessa e non servirebbe un terzo indirizzo.
  Però la stessa chiave firmerebbe per due reti diverse, e la frase esportata non ritroverebbe il conto.
- **Usare l'SDK di Arch nel signer.** Una dipendenza in più nel servizio che tiene le chiavi, per circa duecento righe già provate.
- **Far scegliere un indirizzo qualsiasi per il prelievo.** Comodo, ma il signer dovrebbe fidarsi. Dal proprio wallet si manda poi ovunque con *Send*.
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
3. **9-6c, dopo i primi ordini veri.** Correzioni e tetto di 20 USDC tolto. Su Imperial proprio qui sono usciti tre errori.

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

**Non verificato:** un ordine eseguito e uno stop che scatta; un deposito e un prelievo nostri; se il distributore dà l'ARCH a un
wallet che non passa dalla loro app; il ponte interrogato dal VPS; che un wallet Bitcoin ritrovi davvero il conto nell'app di Arch; se l'Italia è
fra i Paesi esclusi, perché le condizioni d'uso non sono pubblicate.

## Quando rivederla
- Se il ponte cambia indirizzo o forma, o Arch ne pubblica la documentazione.
- Se il distributore di ARCH rifiuta i nostri wallet.
- Se Arch pubblica condizioni d'uso che escludono l'Italia o le app di terzi.
- Se si vogliono tenere somme più alte: prima vanno viste le coperture del market maker e provata l'uscita senza Arch.
