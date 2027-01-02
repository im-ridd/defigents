# 0063 — Swap con indirizzo di deposito nostro, scambiato dalla piattaforma

- **Stato:** Accettato il 2026-12-29 (scelta dell'utente), con il [piano S-3](../piani/fase-swap-3.md).
- **Data:** 2026-12-29
- **Base:** [ricerca 24](../research/24-swap-e-aggregatori-onchain.md) (misure) · [ADR 0056](0056-swap-con-indirizzo-di-deposito.md) (di cui
  cambia le sezioni 1 e 9) · [ADR 0002](0002-capacita-e-registro-fornitori.md) (registro dei fornitori) ·
  [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (chiavi e signer) · [ADR 0042](0042-esecuzione-di-agents.md) (swap di Agents)

## Contesto
Finora l'indirizzo di deposito lo genera il servizio scelto, e i fondi non passano da noi (ADR 0056). Gli aggregatori sulla catena
(KyberSwap, Velora, Jupiter, Mayan, Across) restano fuori, perché non danno un indirizzo: preparano una transazione da firmare.

Il 2026-12-29 l'utente ha deciso: l'indirizzo è nostro, firmiamo noi, la piattaforma scambia al tasso migliore del momento, e i fornitori si
devono poter cambiare se una nuova analisi ne trova di migliori.

## Decisione

### 1. L'utente vede sempre un indirizzo; la piattaforma sceglie cosa c'è dietro
Dietro l'indirizzo ci sono due tipi di strada, messe in fila con lo stesso criterio: **quanto arriva all'utente, tolti tutti i costi**, gas
nostro e commissione compresi.

| Strada | Di chi è l'indirizzo | Chi firma |
|---|---|---|
| Firmata da noi | nostro | il signer, con la transazione di un aggregatore o di un ponte |
| Del servizio | del servizio (NEAR Intents, Relay, Chainflip) | nessuno di noi |

La seconda non si butta: sulle reti dove noi non firmiamo è l'unica, e per Bitcoin è anche la più economica nelle misure. Il giro inverso,
cioè ricevere noi e mandare al servizio, si usa solo dove il servizio lo permette: **NEAR Intents vieta wallet intermedi** che nascondano chi
ha mandato i fondi, quindi con lui resta solo il suo indirizzo.

### 2. Si sceglie due volte
- **Quando si apre:** il preventivo decide il tipo di indirizzo e il minimo promesso.
- **Quando il deposito è confermato**, se l'indirizzo è nostro: si richiede il prezzo a tutti e si usa il migliore di quel momento. Se nessuno
  raggiunge il minimo promesso, si rimborsa.

### 3. Un fornitore si aggiunge o si toglie senza toccare il resto
- Ogni fornitore è un adapter dietro la stessa capacità, con la stessa suite di contract test. Chi sceglie non conosce i nomi.
- L'elenco di quelli attivi è una configurazione dell'operatore. **Spegnerne uno vale subito**, senza un deploy.
- Un fornitore che fallisce più volte di fila esce da solo dalla scelta, e l'operatore riceve un avviso.
- Di ogni scambio si salva promesso e arrivato: chi consegna meno di quanto promette perde posti.
- **Il confronto a tutti i servizi resta acceso**, con pochi scambi al giorno, anche per quelli che non usiamo: così si vede quando qualcuno
  diventa migliore.
- Limite: un fornitore *nuovo* da firmare richiede codice nel signer (punto 4). È voluto.

### 4. Il signer firma solo poche cose
Le chiavi di questi indirizzi sono separate dai wallet gestiti: un indirizzo nuovo per ogni scambio. Destinatario e indirizzo di rimborso
si fissano all'apertura e nessuno li può più cambiare (dal 2027-01-02 senza passkey, chiesto dall'utente: i fondi li manda lui dal suo wallet). Da quell'indirizzo il signer accetta solo:
1. lo scambio, verso un contratto dell'elenco ammesso, **con il destinatario fissato** e almeno il minimo promesso;
2. il rimborso, verso l'indirizzo fissato;
3. la commissione, entro la percentuale salvata con lo scambio, verso il wallet dell'operatore, salvato all'apertura;
4. *dal 2027-01-02 (S-6a)* il gas anticipato, entro una sua percentuale salvata allo stesso modo, solo verso il wallet del gas, che il signer calcola da sé. Ognuno dei due parte
   una volta sola, dopo lo scambio, e insieme non superano il 10%.

Dal **wallet del gas** accetta solo un po' di gas verso un indirizzo di deposito suo, entro un tetto al giorno.
*Con S-3e-2b, dal 2026-12-30, una seconda cosa:* un token che il wallet tiene, verso l'indirizzo di uno scambio che lo cambia nella coin del gas e ripaga solo quel
wallet, vicino al prezzo di mercato e per al massimo 50 $ al giorno. *Alternativa scartata:* far scambiare direttamente il wallet del gas. Costa un trasferimento in meno,
ma gli farebbe dare permessi agli aggregatori e chiederebbe una seconda strada da provare e da riprendere dopo un riavvio.

*Aggiunte con S-3b, confermate dall'utente il 2026-12-29:*
- **La consegna in due passi:** chi compra SOL lo riceve prima sull'indirizzo di deposito, perché Jupiter non lo paga a un altro. Il signer ammette
  il secondo passo solo verso il destinatario fissato, e per almeno il minimo promesso.
- *Con S-3c, dal 2026-12-30:* su Solana i due passi valgono per ogni coin, non solo per SOL. Nella stessa transazione dello scambio una riga in
  più dimostra che il minimo è arrivato sul nostro indirizzo: senza, il signer rifiuta.
- **Una sola frase di 24 parole** per tutti gli indirizzi di Swap, diversa da quelle di Agents. L'operatore la salva una volta, e con quella recupera
  i fondi senza l'app. *Alternativa scartata:* una chiave a caso per ogni scambio, che non chiede niente da salvare ma perde quello che arriva
  dopo l'ultimo backup.
- **Gli accordi li scrive il signer** in tabelle sue: l'app non li legge e nessun ruolo li può cambiare.

*Aggiunte con S-3h, confermate dall'utente il 2027-01-01 (solo Solana, dove ogni token sta in un conto che tiene fermo un po' di SOL):*
- **Il wallet del gas apre il conto del token depositato:** una volta per scambio, solo per quel token e quell'indirizzo, prima della scadenza, dentro il tetto
  del gas al giorno. Altrimenti lo paga chi manda, e quel SOL resta su un indirizzo che non si usa più.
- **L'ultimo invio chiude i conti vuoti** e porta via tutto il SOL: verso il wallet del gas o, se si era mandato SOL, verso l'indirizzo di rimborso fissato. Il
  signer ammette la chiusura solo se il SOL del conto torna all'indirizzo stesso; la rete la rifiuta se dentro ci sono ancora token. Fino a tre volte per scambio,
  ogni volta per non più del gas mandato e dei conti chiusi; anche dopo la scadenza, se il deposito non è mai arrivato.
- *Alternativa scartata:* far pagare l'apertura a chi scambia. È un costo fisso, che pesa troppo su uno scambio da 5 $, e si può recuperare.

Un worker compromesso quindi non può mandare i fondi altrove. È lo stesso schema degli swap di Agents.

### 5. La commissione la tratteniamo noi
Sulle strade firmate da noi resta intera a noi, senza conti presso i fornitori. Su quelle del servizio vale la sezione 8 dell'ADR 0056.
L'operatore la sceglie da 0 a 10%. Un servizio che non può lasciarci quella percentuale esce dalla scelta, e la pagina dice perché.
Per la stessa via torna al wallet del gas il **gas anticipato** sui depositi in token (S-3e-2): è un costo che il prezzo conta già, non una commissione.
Le due parti restano scritte separate.
*Dal 2027-01-01 (S-3j, chiesto dall'utente):* la commissione si paga davvero, ma solo l'operatore può aprire scambi, quindi la paga a se stesso. Parte quando salva il
wallet Ethereum a cui i servizi la intestano. Quella dei nostri indirizzi andava al wallet del gas.
*Dal 2027-01-02 (S-6a, confermato dall'utente)* va dritta al wallet dell'operatore su quella rete, e il gas al wallet del gas, con un invio ciascuno. Partono ancora insieme
verso il wallet del gas quando quel wallet manca o quando la commissione non vale un invio suo ([piano S-6](../piani/fase-swap-6.md)).
*Dal 2026-12-31 (S-3g)* un indirizzo può rimandare al wallet del gas, e a nessun altro, anche il gas avanzato: alla fine, una volta e mai più di quanto ne ha ricevuto.

**Referral** (scelto dall'utente il 2026-12-29). Chi porta un utente a Swap riceve una fetta della nostra commissione, mai un sovrapprezzo.
La commissione arriva tutta all'operatore. L'app scrive quanto spetta a chi invita, e l'operatore paga a mano e lo segna. La prima idea, pagare
la fetta da sola a ogni scambio, è stata tolta lo stesso giorno: sulle strade dei servizi sarebbe rimasta su un conto presso il servizio.
Il signer quindi non manda mai niente a chi invita.

### 6. Prima solo l'operatore, con i propri fondi
Se i fondi sono dell'operatore non custodiamo niente di altri, e si può costruire e provare. **Aprire ad altri è un salto diverso da prima:**
ricevere cripto di altre persone e scambiarle è custodia e scambio, cioè i servizi che il regolamento MiCA riserva a chi ha
un'autorizzazione. Con l'indirizzo del servizio c'era un dubbio da chiarire; con l'indirizzo nostro il dubbio è molto più piccolo.
La commissione esiste dal 2027-01-01.

*Dal 2027-01-02* l'utente ha aperto Swap a tutti i conti, per i soli utenti interni del sottodominio, sapendo quanto scritto sopra. Il blocco nel codice non c'è più:
chi può entrare lo decide chi può avere un conto ([ADR 0014](0014-inviti.md)). Un parere scritto serve prima di aprire al pubblico. I tetti del signer
(500 $ per scambio, 2.000 $ al giorno) sono uno solo per tutti. Uno spazio può chiedere in un giorno al massimo 20 indirizzi che poi non usa: i nostri si controllano per 30 giorni.

## Rischi
| Rischio | Cosa si fa |
|---|---|
| Furto delle chiavi | una frase sola per tutti gli indirizzi, mai restituita dall'app; fondi fermi solo per minuti, tetto di 500 $ per scambio e 2.000 $ al giorno per iniziare, pausa con un clic |
| Scambio che fallisce a metà | ogni passo è salvato prima di essere inviato; dopo un riavvio si riparte da quello che dice la catena |
| Ponte che si blocca (Mayan, Across) | tetto più basso, stato seguito, rimborso secondo le regole del ponte |
| Signer bloccato dopo un riavvio | le strade firmate da noi non si offrono finché non è sbloccato; i depositi già arrivati aspettano, e l'operatore riceve un avviso |
| Deposito sbagliato: altra coin, altra cifra, due volte | niente scambio automatico, rimborso |
| Deposito in un token senza gas sull'indirizzo | il gas lo mandiamo noi e si conta nel costo |
| Fondi di provenienza illecita | con l'indirizzo nostro arrivano a noi: prima di aprire ad altri serve un controllo degli indirizzi |

## Alternative
- **Solo indirizzi del servizio, come oggi.** Nessuna custodia, ma niente aggregatori, e NEAR Intents tiene metà della commissione.
- **Solo indirizzi nostri.** Più uniforme, ma per Bitcoin, Litecoin e Tron aggiunge una transazione senza trovare prezzi migliori, e perde
  NEAR Intents, l'unico buono per Litecoin.
- **Referral segnato in un registro e pagato più avanti.** Un solo pagamento per tante fette, ma terremmo soldi di altri, con un wallet in più
  da proteggere.
- **Firma dell'utente dal suo wallet.** Nessuna custodia e stessi prezzi, ma non è un indirizzo di deposito e non funziona da un exchange.
  Resta possibile più avanti.
- **LI.FI per tutto.** Un solo collegamento per molti servizi, ma trattiene lo 0,25% su ogni scambio.

## Quando rivederla
- Con il parere legale.
- Se dopo cento scambi veri il guadagno delle strade firmate da noi non copre il lavoro e il rischio.
- Quando si vuole firmare su una rete nuova.
