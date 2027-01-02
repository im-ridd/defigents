# 0056 — Swap con indirizzo di deposito, senza che i fondi passino da noi

- **Stato:** Accettato il 2026-12-26 (scelta dell'utente). Quali servizi usare davvero si decide dopo il
  [confronto dei preventivi](../piani/fase-swap.md).
- **Data:** 2026-12-26
- **Aggiornamento del 2026-12-29:** l'utente vuole anche indirizzi nostri, firmati da noi. L'[ADR 0063](0063-swap-con-indirizzo-nostro.md),
  accettato lo stesso giorno, cambia le sezioni 1 e 9.
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) (capacità e registro) · [ADR 0003](0003-identificativi-e-importi.md)
  (importi) · [ADR 0007](0007-esecuzione-ibrida.md) (chi firma) · [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md)
  (condizioni legali) · [ADR 0042](0042-esecuzione-di-agents.md) (swap di Agents)

## Contesto
L'utente vuole una sezione per scambiare coin fra reti diverse come fa FixedFloat: si sceglie cosa mandare e cosa ricevere, si ottiene un
indirizzo di deposito, le coin scambiate arrivano all'indirizzo indicato. L'app sceglie il servizio più conveniente e aggiunge una
commissione.

Gli swap di Agents non bastano: partono da un wallet gestito, restano su una rete sola e danno una transazione da firmare. Qui chi manda
può usare qualunque wallet o exchange, e non firma niente nell'app.

Il progetto precedente dell'utente (CRYPTO MANAGER) lo faceva con indirizzi propri: deposito, raccolta in un hot wallet, scambio, invio.
Vuol dire custodire fondi altrui, tenere gas su ogni rete e gestire a mano rimborsi e scambi rimasti a metà.

## Decisione

### 1. L'indirizzo lo genera il servizio, mai noi
Il servizio scelto riceve il deposito, scambia e consegna direttamente al destinatario; se non può, rimborsa all'indirizzo dell'utente.
L'app chiede i preventivi, sceglie, mostra l'indirizzo e segue lo stato. **Non tiene chiavi, saldi o fondi degli scambi**, e il signer
non è coinvolto.

Non vuol dire che non ci sia rischio: durante lo scambio i fondi sono del servizio scelto, che può anche fermarli per un controllo.
L'app lo dice prima di mostrare l'indirizzo.

### 2. Una capacità nuova, separata dagli swap di Agents
`DepositSwapProvider`, con tre operazioni: preventivo, apertura (che crea l'indirizzo), stato. Il preventivo non crea mai un ordine.
`SwapRouteProvider` resta com'è: dà una transazione da firmare, è un'altra cosa.

### 3. Vince chi fa arrivare di più
- Si confronta **solo quanto arriva all'utente**, tolti tutti i costi del servizio, della rete di arrivo e la nostra commissione. A
  parità, il più veloce.
- **Quello che resta a noi è lo stesso su ogni percorso** (dal 2026-12-28: prima era uguale la percentuale chiesta) e il nostro guadagno non entra nella scelta, ma l'operatore lo vede sempre accanto
  al costo per l'utente (sezione 9). NEAR Intents trattiene
  lo 0,20% anche se noi non chiediamo niente, e se chiediamo lo 0,40% lo prende da lì; Relay e Chainflip ce lo lasciano tutto.
- **La commissione si chiede dentro il preventivo, mai con un conto a parte.** Misurato il 2026-12-26: chiedere lo 0,40% costa all'utente
  0,40 punti in più su Relay e Chainflip, ma solo 0,20 su NEAR Intents. Sommarla dopo farebbe scegliere il servizio sbagliato.
- Il preventivo dice: quanto arriva circa, quanto arriva almeno, i costi separati, il tempo, la scadenza. Il costo per mandare il deposito
  lo paga il wallet di chi manda: si mostra a parte.
- Un preventivo sotto il minimo del servizio, scaduto o senza un minimo resta fuori, con il motivo. Il minimo di Relay è una stima, perché
  rifà il prezzo quando arriva il deposito: la pagina lo dice.
- Di ogni scambio si salvano promesso e arrivato. Chi promette più di quanto consegna scende nella scelta.

### 4. Indirizzo di rimborso obbligatorio
È dell'utente, sulla rete da cui parte, scelto prima di vedere l'indirizzo di deposito. Le reti che chiedono un memo (XRP, TON, Stellar)
restano fuori dalla prima versione: un memo dimenticato è la causa più facile di fondi persi.

*Aggiornamento del 2026-12-29:* TON (S-4b) e XRP (S-4c) ci sono, perché i servizi danno un indirizzo diverso a ogni scambio e nessun memo. Stellar
si può solo ricevere: per mandare serve ancora il memo.

### 5. L'indirizzo mostrato è il punto più delicato
Chi riuscisse a cambiarlo ruberebbe il deposito. Quindi:
- si controlla che sia valido per la rete giusta e si salva insieme alla risposta del servizio, firma compresa quando c'è (NEAR Intents);
- una volta salvato non si può più modificare, e ogni apertura va nell'audit log;
- alla scadenza, o appena si vede il deposito, l'app smette di mostrarlo. Un canale di Chainflip si chiude dopo 24 ore;
- lo stato dello scambio sta in una tabella a parte, `deposit_swap_progress`: chi lo aggiorna non può toccare l'indirizzo.

### 6. Due famiglie di servizi

| Famiglia | Servizi | Uso |
|---|---|---|
| Protocolli e solver | NEAR Intents, Relay, Chainflip | candidati per gli scambi veri |
| Cambi istantanei (quelli elencati da siti come kycnot.me) | Exolix, FixedFloat | misurati nel confronto; usati solo dopo una decisione a parte |

I cambi istantanei coprono coin che gli altri non hanno, **Monero** per prima, ma:
- tengono i fondi in casa e decidono loro sui rimborsi;
- "senza KYC" vale finché non scatta un controllo: Exolix si riserva di sospendere lo scambio e chiedere documento, selfie e provenienza
  dei fondi. A quel punto il deposito è già partito;
- costano di più nelle misure fatte finora;
- possono sparire: eXch, uno dei più noti, è stato chiuso e sequestrato dalla polizia tedesca ad aprile 2025.

### 7. Chi lo usa e quanto paga
**Solo l'operatore, con commissione zero, finché un avvocato non ha dato un parere.** MiCA (articolo 3, punto 23) chiama servizio da
autorizzare "ricevere da una persona un ordine di acquisto o vendita di cripto-attività e trasmetterlo a un terzo per l'esecuzione". Quello
che facciamo ci somiglia molto anche senza toccare i fondi. In Italia il periodo transitorio è finito il 1° luglio 2026.

*Dal 2027-01-02 Swap è per tutti i conti*, per decisione dell'utente che conosce il rischio: il sito sarà su un sottodominio per soli utenti interni.
Commissione, servizi, wallet del gas e registro dei referral restano all'operatore. Il parere serve ancora prima di aprire al pubblico.

L'obiettivo, da confermare dopo il parere, è l'**1% netto per noi su ogni strada**, scelto dall'utente il 2026-12-28 (prima era lo 0,40%
chiesto al servizio). L'app usa poi la strada che costa meno. Dove il servizio trattiene una parte si chiede di più: a NEAR Intents il 2%,
perché ne tiene metà. Con i preventivi raccolti fino a quel giorno l'utente pagherebbe in media l'1,26%, contro lo 0,64% di FixedFloat
([piano S-2](../piani/fase-swap-2.md)): da riguardare con l'utente prima di accenderla. La percentuale è un'impostazione dell'operatore, da 0 a 10%, che oggi
cambia solo il confronto. Gli scambi si aprono a zero, e nel codice un controllo impedisce di accenderla o di aprire la sezione ad altri per sbaglio.

### 8. Come ci arriva la commissione
La trattiene il servizio durante lo scambio e la segna a nostro nome: per averla non serve ricevere i fondi dell'utente. Nel preventivo si
scrivono la percentuale e il nostro conto.

| Servizio | Dove si accumula | Cosa resta a noi su 0,40% |
|---|---|---|
| Relay | un saldo in USDC legato a un nostro indirizzo EVM, da ritirare quando si vuole | 0,40% |
| Chainflip | sul nostro conto broker, da ritirare; il conto va aperto con circa 10 FLIP | 0,40% |
| NEAR Intents | sul nostro conto NEAR | 0,20%: ne tiene sempre metà |
| FixedFloat | sul conto di affiliazione, si ritira da 0,001 BTC (parametri `refcode` e `afftax`) | 0,40%, ma all'utente costa 0,80–0,90% invece di 0,50% |
| Exolix | ha un programma di affiliazione, ma le sue pagine non si leggono in automatico | da verificare |

Nelle prove i conti sono segnaposto. Quelli veri si aprono prima di accendere la commissione, e il primo scambio vero deve controllare che
sia arrivata.

### 9. L'utente vede sempre un indirizzo; la strada con i nostri wallet resta nel confronto
Deciso con l'utente il 2026-12-26. Chi usa la pagina sceglie le coin, vede quanto arriva e deposita a un indirizzo: quale strada c'è dietro
lo sceglie l'app, anche quando le due coin stanno sulla stessa rete.

Dietro l'indirizzo le strade possibili sono tre, e **il confronto le mostra sempre tutte, con due cifre accanto: quanto paga l'utente e
quanto resta a noi**.

| Strada | Come funziona | Come prendiamo la commissione |
|---|---|---|
| Servizio esterno | l'indirizzo è del servizio, che consegna all'utente | dentro il preventivo (sezione 8) |
| Servizio esterno usato da noi | l'indirizzo è nostro; tolta la commissione, giriamo il resto al servizio, che consegna all'utente | la tratteniamo noi dal deposito |
| Scambio diretto nostro | l'indirizzo è nostro; scambiamo con KyberSwap, Velora o Jupiter come in Agents, solo sulla stessa rete | la tratteniamo noi |

La seconda serve per i servizi che non ci lasciano una commissione nel preventivo. Il suo costo si calcola dal preventivo pubblico: più la
nostra commissione, più un trasferimento sulla rete di partenza. Con Relay e Chainflip non cambia niente, perché ci lasciano già tutto. Con
NEAR Intents non si può: i suoi termini vietano wallet intermedi che nascondano chi ha mandato i fondi.

Prime misure, scambi da 1.000 $ (mediana di tre giri del 26 dicembre 2026). Tra parentesi quanto resta a noi:

| Scambio | NEAR Intents | Relay | Chainflip | FixedFloat dai nostri wallet | Exolix dai nostri wallet |
|---|---|---|---|---|---|
| BTC → ETH | 0,46% (0,20) | 0,88% (0,40) | 0,34% (0,40) | 0,96% (0,40) | 1,22% (0,40) |
| BTC → USDT (Tron) | 0,58% (0,20) | 0,95% (0,40) | 0,85% (0,40) | 0,98% (0,40) | assente |
| ETH → SOL | 0,42% (0,20) | 0,71% (0,40) | 0,35% (0,40) | 0,97% (0,40) | 1,29% (0,40) |
| SOL → USDC (Arbitrum) | 0,42% (0,20) | 0,53% (0,40) | 0,43% (0,40) | 1,00% (0,40) | 1,30% (0,40) |
| USDT (Tron) → BTC | 0,59% (0,20) | 0,62% (0,40) | 0,86% (0,40) | 1,12% (0,40) | assente |
| USDT (Tron) → USDC (Arbitrum) | 0,52% (0,20) | 0,48% (0,40) | 0,96% (0,40) | 1,16% (0,40) | assente |
| LTC → BTC | 0,59% (0,20) | assente | assente | 1,37% (0,40) | 1,52% (0,40) |
| BTC → XMR | assente | assente | assente | assente | 0,84% (0,40) |

Sulla stessa rete, un momento solo:

| Scambio | Diretto nostro | Miglior servizio |
|---|---|---|
| ETH → USDC su Arbitrum | 0,42% (0,40) | 0,40% (0,20), NEAR Intents |
| ETH → USDC su Ethereum | 0,40% (0,40) | 0,41% (0,40), Chainflip |
| SOL → USDC su Solana | 0,41% (0,40) | 0,41% (0,20), NEAR Intents |

Per ora quindi:
- **lo scambio diretto** costa all'utente come il miglior servizio e, quando quello è NEAR Intents, a noi lascia il doppio;
- **FixedFloat ed Exolix dai nostri wallet** costano all'utente da 1,7 a 2,8 volte la strada migliore. L'eccezione è Monero, che gli
  altri non hanno;
- da Tron il giro dai nostri wallet pesa sulle cifre piccole: spostare USDT costa circa 2 $, cioè quasi il 2% su 120 $.

**Usare davvero i nostri wallet è un'altra decisione.** Vuol dire custodire fondi altrui: parere legale prima, poi furti, rimborsi a mano,
gas per i depositi in token, e un servizio che blocca uno scambio blocca noi. Fino ad allora la strada esiste solo come preventivo
(`DirectSwapQuotes`): non crea indirizzi, non costruisce e non firma. I primi scambi veri usano i servizi esterni.

## Alternative
- **Indirizzi nostri da subito, come in CRYPTO MANAGER** (vedi la sezione 9). Pieno controllo su prezzo e servizi, ma custodia di fondi altrui, gas su ogni rete e
  rimborsi a mano. In più i termini di NEAR Intents vietano wallet intermedi che nascondano chi ha mandato i fondi.
- **Un servizio solo.** Più semplice, ma il migliore cambia con la coppia e con la cifra, e chi si ferma blocca tutto. Il confronto dirà se
  il guadagno giustifica i servizi in più.
- **Trocador**, che con un'API sola raggiunge molti cambi istantanei. Comodo per Monero, ma aggiunge un intermediario davanti a servizi che
  tengono i fondi. Si riguarda se si decide di usare quella famiglia; oggi il suo sito non risponde alle letture automatiche.
- **THORChain e Maya.** Il 26 dicembre THORChain rispondeva "scambi sospesi". Da riprovare più avanti.
- **Garden Finance**, per Bitcoin. Due attacchi in nove mesi (ottobre 2025 e luglio 2026): escluso.
- **SideShift.** Circa il 2% di costo nelle misure: escluso.
- **Solo link ai servizi, senza preventivi.** Niente rischi e niente valore: è quello che l'utente può già fare da solo.

## Conseguenze
- Un pacchetto nuovo, `packages/adapters-deposit-swaps`, con un adapter per servizio e una suite di contract test. Il signer non cambia.
- Servono chiavi API di NEAR Intents (senza, lo stesso scambio costava 0,10 punti in più) e Relay (senza, limita le richieste). Per Chainflip serve un conto broker
  con circa 10 FLIP, solo quando si aprono scambi veri.
- I servizi ricevono gli indirizzi di arrivo e di rimborso dell'utente. Nei log quegli indirizzi vanno oscurati.
- Il supporto agli scambi fermi dipende da altri: l'app può solo mostrare lo stato e i riferimenti da dare al servizio.

## Quando rivederla
- Quando c'è il risultato del confronto: quali servizi restano, e se vale la pena usare i cambi istantanei per Monero.
- Quando arriva il parere legale, prima di aprire ad altri o di accendere la commissione. Al parere va chiesto anche delle monete anonime,
  che le regole europee antiriciclaggio limitano dal luglio 2027.
- Se la Commissione europea accoglie la proposta ESMA del 30 settembre 2026 di autorizzare anche chi offre solo l'accesso alla DeFi
  (rapporto atteso entro il 30 giugno 2027).

## Fonti
[API di FixedFloat](https://ff.io/api) ·
[affiliazione FixedFloat](https://ff.io/affiliate) ·
[Commissioni NEAR Intents](https://docs.near-intents.org/resources/fees) ·
[termini NEAR Intents](https://docs.near-intents.org/security-compliance/terms-of-service) ·
[depositi Relay](https://docs.relay.link/features/deposit-addresses) ·
[commissioni Relay](https://docs.relay.link/features/app-fees) ·
[broker Chainflip](https://docs.chainflip.io/brokers/how-to-register-as-broker) ·
[AML di Exolix](https://exolix.com/aml-kyc) ·
[articolo 3 di MiCA](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-3-definitions) ·
[Consob, fine del periodo transitorio](https://www.consob.it/web/consob-and-its-activities/w/transitional-period-under-the-mica-regulation-on-crypto-assets-ends-9-entities-authorised-in-italy) ·
[chiusura di eXch](https://thehackernews.com/2025/05/germany-shuts-down-exch-over-19b.html) ·
[attacco a Garden](https://cointelegraph.com/news/garden-finance-app-offline-450k-htlc-exploit) ·
[proposta ESMA](https://www.cryptopolitan.com/esma-proposes-licensing-the-gateways-into-defi-not-the-protocols-themselves/) (fonte
secondaria)
