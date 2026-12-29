# Swap S-4, tutte le coin e una pagina più semplice — piano breve

- **Stato:** chiesto e confermato dall'utente il 2026-12-29. S-4a in produzione dallo stesso giorno (14:37 UTC). S-4b in produzione dal 2026-12-29 (16:03 UTC): primo giro 274 coin su 54 reti, perché Relay aveva appena chiuso i depositi su Boba. Prossimo: S-4c.
- **Base:** [ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md) · [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [piano S-3](fase-swap-3.md).
- **Obiettivo:** tutte le reti e le coin che NEAR Intents e Relay sanno scambiare, con i loghi, e una pagina che si usa senza spiegazioni.

## Quante sono (elenchi pubblici dei due servizi, letti il 2026-12-29)
| | Coin | Reti |
| --- | --- | --- |
| Oggi nell'app | 9 | 6 |
| Reti con indirizzi che sappiamo già controllare, più TON (S-4b) | circa 275 | 54 |
| Altre reti (Sui, Aptos, XRP, Cardano, Stellar, Zcash…) | circa 80 | 19 |

Contate su NEAR Intents (senza le voci *deprecated*) e sull'elenco breve di Relay. Relay scambia anche molti altri token, che si trovano solo cercandoli.

## Blocchi
### S-4a — La pagina nuova, con le coin di oggi
- In vista solo: cosa mandi, cosa ricevi, dove riceverlo, il pulsante. Sotto, una riga: quanto arriva, in quanto tempo, quanto costa.
- **Scelta della coin:** ricerca in alto, reti con il logo da toccare per filtrare, coin più usate per prime.
- **Rimborso:** se le due reti hanno lo stesso tipo di indirizzo, per esempio Ethereum e Arbitrum, una spunta già attiva usa lo stesso
  indirizzo. Altrimenti si chiede.
  Va tolta se l'indirizzo è di un exchange o di uno smart wallet come Safe, che sull'altra rete può non esistere: la pagina lo scrive.
- Fee, fornitori ed elenco di tutte le strade vanno in un riquadro chiuso, *Operator*, solo per l'operatore.
- Un pulsante per incollare l'indirizzo; degli scambi finiti si vedono gli ultimi tre, gli altri con un tocco.

### S-4b — L'elenco delle coin letto dai servizi
- Il worker legge gli elenchi una volta al giorno: una coin nuova compare da sola, una tolta sparisce. Se un elenco non risponde resta l'ultimo buono.
- Si comincia dalle reti di cui sappiamo controllare gli indirizzi, più TON. Un indirizzo che non sappiamo controllare non si accetta.
- La stessa coin su due servizi si riconosce dal contratto, mai dal nome: due token diversi possono chiamarsi uguale.
- Loghi: quelli delle reti serviti da noi, quelli delle coin dagli indirizzi che danno i servizi, come nel resto dell'app. Dove mancano, le iniziali.
- **Prezzi:** Kraken per le coin più scambiate, poi le fonti dell'app, poi il valore in dollari che dichiara il servizio stesso. Se uno scambio perde
  il 3% o più, o se il prezzo non si conosce, la pagina avvisa.
- **TON:** solo verso un wallet proprio, perché gli exchange chiedono anche un memo. La pagina lo scrive.
- Decisioni in [ADR 0065](../adr/0065-elenco-delle-coin-di-swap.md).
- Il confronto nel Lab resta sulle coin di oggi, per non moltiplicare le richieste.

### S-4c — Le altre reti
- Un controllo dell'indirizzo per ogni tipo di rete, a gruppi, dalle più usate.
- Per ultime le reti dove serve anche un codice (*memo*, *tag*), come XRP e Stellar: chi lo dimentica può perdere i soldi.
- **Primo gruppo, scelto dall'utente il 2026-12-29: Sui, Aptos, Cardano, Zcash, Bitcoin Cash e Dash** (19 coin). Fatto, da pubblicare.
  - Le scambia **solo NEAR Intents**: niente confronto tra servizi. Provate dal vivo senza fondi il 2026-12-29 con 1.000 $: tutte e 19 hanno un prezzo
    nei due versi, quasi sempre sotto lo 0,5% di costo; circa 1,4% vendendo ZEC.
  - Indirizzi accettati: Zcash solo trasparenti (t1, t3), Bitcoin Cash solo nella forma nuova, Cardano solo `addr1`, Sui e Aptos interi.
  - **Sui e Aptos hanno indirizzi uguali nella forma:** l'errore non si può riconoscere, quindi la pagina lo scrive sotto il campo.
  - All'avvio il worker rilegge gli elenchi: una rete nuova si vede subito dopo la pubblicazione, non il giorno dopo.
- Poi NEAR e Starknet.

### Pagina sul computer (chiesta dall'utente il 2026-12-29)
- Da 1024 px in su: *You send* e *You receive* affiancati; sotto, gli indirizzi a sinistra e tempo, cambio, minimo e costo sempre in vista a destra, con
  il pulsante. L'elenco delle coin è più largo, su due colonne. Sul telefono la pagina resta com'era.
- Le reti stanno in una sola riga che scorre: con il dito sul telefono, con le frecce sul computer.

### S-4d — Cercare un token qualsiasi
- Si incolla il contratto o si scrive il nome, e si cerca tra i token che Relay segna come verificati. Per gli altri la pagina avvisa.

## Limiti da sapere
- Molte coin le ha un solo servizio: niente confronto, e il prezzo può essere peggiore. La pagina mostra sempre la differenza dal mercato.
- Gli indirizzi nostri (S-3) restano solo su Ethereum, Arbitrum e Solana.
