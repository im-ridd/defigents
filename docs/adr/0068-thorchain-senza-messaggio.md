# 0068 — THORChain: lo scambio si riconosce dall'importo

- **Stato:** Accettato il 2027-01-02 (scelta dell'utente: integrarlo subito, per tutti i conti e con la commissione), con il [piano S-7](../piani/fase-swap-7.md).
- **Data:** 2027-01-02
- **Base:** [ADR 0056](0056-swap-con-indirizzo-di-deposito.md) (servizi con indirizzo di deposito) · [ADR 0063](0063-swap-con-indirizzo-nostro.md)
  (scelta della strada) · [guida di THORChain](https://dev.thorchain.org/swap-guide/memoless-swaps.html)

## Contesto
NEAR Intents rifiuta sotto i 100 $ tutto quello che parte da Tron, e per LTC è l'unico servizio che abbiamo. THORChain scambia le stesse coin da
1–3 $ in su, senza una società che tiene i fondi: li tengono i nodi della rete.

Di solito THORChain vuole un messaggio dentro la transazione di deposito, e i wallet comuni e gli exchange non lo sanno scrivere. Dal 2025 c'è
un'altra via: il messaggio si registra prima sulla sua rete, che gli dà un numero di cinque cifre, e l'utente manda un importo che finisce con
quelle cifre. L'indirizzo è lo stesso per tutti: **è l'importo che dice di chi è il deposito**.

## Decisione
1. **Registra THORChain, non noi.** Il suo servizio pubblico (`api.thorchain.org/memoless`) scrive il messaggio e paga la registrazione, senza
   chiave. Non serve un nostro wallet RUNE e il signer non cambia.
2. **Non ci si fida del servizio che registra.** Prima di mostrare l'indirizzo si chiede a un nodo della rete se quel numero è del nostro messaggio,
   se quell'importo esatto viene riconosciuto come il nostro scambio e se nessuno l'ha già usato. Gli indirizzi dati dalle due fonti devono
   coincidere. Se una sola cosa non torna non si apre niente. I nodi vengono a sapere della registrazione uno dopo l'altro: si riprova per pochi secondi.
3. **L'importo scende, non sale mai.** È il più grande che finisce con le cifre giuste senza superare quello scritto dall'utente: su Tron fino a
   0,1 TRX in meno, su Bitcoin fino a 0,001 BTC. Perché la differenza resti sotto il 2,5%, si parte da 40 volte quel passo (4 TRX, 0,04 BTC,
   0,04 ETH). Il limite sotto cui lo scambio torna indietro è calcolato sull'importo più basso possibile.
4. **Chi manda è avvisato.** La pagina dice che ogni cifra conta e ha un pulsante per copiare l'importo.
5. **L'indirizzo si mostra per 30 minuti**, non un'ora: quello di THORChain cambia ogni pochi giorni. La registrazione dura sei ore, quindi un
   deposito lento a confermarsi è coperto.
6. **Lo scambio si segue dalla registrazione**, non dall'indirizzo, che è di tutti.
7. **Per tutti i conti e con la nostra commissione**, da quando l'operatore salva un suo indirizzo THORChain in *Operator* → *Our fee*. La rete la paga lì, in
   RUNE, mentre scambia: non passa da noi e non c'è niente da ritirare. Senza quell'indirizzo THORChain è spento per tutti: non potendo pagarci sembrerebbe
   sempre il più economico. La rete si tiene il 12% della commissione, quindi per avere l'1% si chiede l'1,14%; accetta al massimo il 10%, cioè
   l'8,8% per noi. La prima versione, mai pubblicata, era solo per l'operatore e senza commissione.
8. **SOL si può ricevere ma non mandare.** Ha nove decimali: la rete ne taglia uno prima di leggere le cifre (visto nel suo codice e dal nodo), il servizio che
   registra no. Dove le due fonti leggono cose diverse nello stesso importo non si manda niente.
9. **Le coin sono scritte nel codice** (11 da mandare, SOL e 10 token solo da ricevere), perché THORChain non dice i decimali di quasi tutti i token. Ogni giorno
   si legge quali reti e quali riserve sono attive: quelle ferme spariscono.

## Alternative
- **Un wallet RUNE nel signer** per registrare da soli: toglie una dipendenza, ma aggiunge una chiave e dei fondi da tenere. Da fare se il servizio
  pubblico si rivela poco affidabile.
- **Il messaggio nella transazione, dai nostri indirizzi** (ADR 0063): niente cifre esatte e anche USDC e USDT da mandare. È un lavoro a parte nel signer.
- **FixedFloat:** tiene i fondi, può bloccarli per un controllo ed è stato derubato due volte nel 2024. Resta la riserva se la prova va male.

## Conseguenze
- **Un importo sbagliato è il rischio vero.** Se le cifre non sono di nessuno il deposito torna al mittente meno il costo della rete, e da un exchange può
  andare perso. Se per caso sono di un altro scambio aperto, **i soldi vanno a quell'altro**. Noi non vediamo il deposito: lo scambio resta in attesa e poi scade.
- Si dipende da due siti in più. Se uno non risponde l'apertura fallisce senza che l'utente abbia mandato niente, e dopo tre volte di fila la
  strada sparisce da sola per un po', come per gli altri servizi.
- L'apertura dura circa 10 secondi invece di uno o due.

## Quando rivederla
- Se i nodi cambiano la loro parte della commissione (`PROTOCOLAFFILIATEFEEBASISPOINTS`, 1.200 al 2027-01-02): il nostro 88% è scritto nel codice.
- Dopo la prova con soldi veri (piano S-7): all'apertura a tutti nessuno aveva ancora mandato un deposito vero.
- Se i depositi con l'importo sbagliato sono più di qualcuno, o se THORChain accende Monero.
