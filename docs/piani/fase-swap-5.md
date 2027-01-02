# Piano Swap 5 — Swap senza conto

- **Stato:** S-5c, i link dei referral, confermato dall'utente il 2026-12-30 e in produzione dallo stesso giorno (18:39 UTC). Il resto (S-5a, S-5b, S-5d) è una proposta da confermare.
- **Base:** [ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md) · [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [piano S-3](fase-swap-3.md).
- **Obiettivo:** chiunque apre la pagina, sceglie le coin, riceve l'indirizzo e segue lo scambio, senza registrarsi. Chi ha un conto ritrova i suoi scambi nell'app.
- **Dal 2027-01-02 Swap è già per chi ha un conto** (utenti interni). Senza conto **resta spento fino al parere legale.** Si sviluppa e si prova con un interruttore che vede solo l'operatore. Al parere va chiesto anche questo: scambi con
  persone che non conosciamo, controlli sull'identità e da quali Paesi si può usare.

## Blocchi
**S-5a — La pagina pubblica.** Stessa pagina, fuori dall'area con il login. Il pannello *Operator* e *Your swaps* del conto si vedono solo da dentro.

**S-5b — Lo scambio di chi non ha un conto.**
- Ogni scambio ha un **link privato** con un codice impossibile da indovinare: chi lo ha vede stato, transazioni e rimborso. La pagina dice di salvarlo, e il browser ricorda gli ultimi.
- Niente passkey: chi non ha un conto non ha fondi da noi. Destinatario e indirizzo di rimborso si fissano all'apertura e non cambiano più, come oggi.
- Questi scambi stanno in uno spazio della piattaforma, separato da quelli dei conti. Nel database non si salva il codice del link ma la sua impronta.

**S-5c — I referral legati al link e non alla persona.**
- Ogni scambio porta con sé il codice del link da cui si è arrivati. Vale per **tutti gli scambi fatti da quel link, senza i 12 mesi**.
- Il browser ricorda il link anche nelle visite dopo. Se si arriva da un altro link, dagli scambi successivi vale quello nuovo.
- Chi invita ha sempre bisogno di un conto: serve per l'indirizzo di pagamento e per i suoi numeri.
- **Il link lo approva l'operatore** (richiesta dell'utente). Chi lo chiede lo vede in attesa; finché non è approvato, gli scambi fatti da lì non contano, nemmeno dopo.
  Un link si può anche fermare: quelli già aperti valgono lo stesso, i nuovi no. Per approvare serve la passkey, per rifiutare o fermare no.
- Senza conti non si può impedire a qualcuno di usare il proprio link: di fatto si fa uno sconto. Il conto resta giusto, perché gli spetta solo una parte della commissione pagata.

**S-5d — Le protezioni, prima di aprire.**
- Un limite di richieste per visitatore e uno in totale: i preventivi costano chiamate ai fornitori, e Relay ne accetta circa 5 al minuto.
- Un limite di indirizzi aperti senza deposito. Restano i tetti del signer, 500 $ per scambio e 2.000 $ al giorno: con il pubblico vanno rivisti.
- Un controllo degli indirizzi segnalati (sanzioni, furti) prima di aprire. Il fornitore si sceglie nel blocco.
- Un avviso su Telegram all'operatore quando qualcuno chiede un link: oggi si vede solo nella pagina, *To approve*.
- La pagina dice chiaramente che nel prezzo c'è una nostra commissione. Un pulsante spegne tutto subito, e gli scambi in corso arrivano in fondo.

## Ordine
S-5c è già fatto. Poi S-5a e S-5b insieme, e S-5d prima di aprire a chiunque.
