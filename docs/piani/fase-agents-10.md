# Agents 10 — Ichimoku su molte monete — piano breve

- **Stato:** confermato dall'utente il 2026-12-27. **10-1 e 10-2 sviluppate lo stesso giorno**, non ancora in
  produzione.
- **Regole tecniche:** [ADR 0059](../adr/0059-ichimoku-su-molte-monete.md).
- **Base:** chiesto dall'utente (un trader che conosceva lo usava sulle azioni). Simulazione in
  [`spikes/strategies`](../../spikes/strategies/README.md), sezione "Dopo la ricerca 10". La prova riusa il lavoro di
  [Agents 7](fase-agents-7.md) ([ADR 0048](../adr/0048-funding-fra-monete.md)).
- **Obiettivo:** sapere in sei mesi se la strategia va scartata, senza rischiare soldi, e avere ogni giorno la lista delle monete che
  rispettano le condizioni.
- **Regola:** la prova può bocciarla, non dimostrare che funziona. I fondi veri li decide l'utente, dopo.
- **Fuori da questa fase:** ordini veri, pulsante per aprire dalla lista, candele più corte di un giorno, azioni.

## Cosa fa
Ogni notte, appena chiude la candela del giorno (00:00 UTC, l'una in Italia, le due con l'ora legale), controlla le 30 monete più scambiate
su Hyperliquid.

**Apre un long** quando tutte e cinque le condizioni sono vere (short: tutto al contrario):

| | Condizione | In parole semplici |
|---|---|---|
| 1 | Prezzo sopra la nuvola | Il trend è in salita |
| 2 | Tenkan sopra la Kijun | La media veloce sta sopra quella lenta |
| 3 | Chikou libera | Il prezzo supera il massimo di 26 giorni fa |
| 4 | Nuvola futura rialzista | Anche la nuvola disegnata in avanti sale |
| 5 | Prezzo sopra la Kijun | Non sta già tornando indietro |

**Chiude** quando il prezzo di fine giornata passa dall'altra parte della Kijun. È il trailing stop di questa tecnica: la linea segue il
prezzo da sola.

## Le regole, congelate
Sono quelle simulate. Chi avvia sceglie solo il capitale; cambiare una regola vuol dire una prova nuova.

| | Regola |
|---|---|
| Numeri di Ichimoku | 9, 26, 52, quelli classici. Nessun altro è stato provato |
| Quando entra | Solo il primo giorno in cui le condizioni sono tutte vere. Se una moneta le ha da settimane, il treno è passato |
| Quante posizioni | Al massimo 10. Se le occasioni sono di più, prima le monete più scambiate |
| Quanto per moneta | Meno a quelle che oscillano di più: 1% del capitale a rischio sullo stop, mai oltre il 20% in una |
| Stop di sicurezza | A 3 volte l'oscillazione media di un giorno (ATR a 14 giorni) dall'ingresso. Scatta anche durante il giorno |
| Ordine delle cose | Prima chiude, poi apre: il posto liberato si usa subito |
| Costi | Prezzi e book veri, commissioni e funding di Hyperliquid |

**Lo stop di sicurezza non c'era nella prima simulazione.** L'ho aggiunto perché con soldi veri serve. Scatta di rado (22 volte su 643) e
toglie circa 2 punti l'anno.

**Esempio con 1.000 USDC.** Una moneta vale 10 $ e in un giorno si muove in media di 0,80 $. Lo stop va a 7,60 $, cioè il 24% sotto. Per
rischiare 10 USDC ne compra circa 42. Se il prezzo sale a 14 $ e la Kijun arriva a 12,50 $, la prima chiusura del giorno sotto 12,50 $
chiude tutto, con circa 10 USDC di guadagno.

## La lista del giorno
Sta sulla pagina della prova, con tutte le 30 monete in ordine di condizioni rispettate. Con i dati del 22 dicembre 2026:

| Moneta | Verso | Condizioni | Da quando | Manca |
|---|---|---|---|---|
| LIT | Short | 5 su 5 | **oggi** | — |
| ADA | Short | 5 su 5 | 2 giorni | — |
| BTC | Short | 5 su 5 | 48 giorni | — |
| ETH | Short | 4 su 5 | — | Prezzo ancora sopra la Kijun |
| VVV | Long | 4 su 5 | — | Chikou non libera |

- **La colonna "Da quando" conta:** quel giorno 14 monete su 30 avevano 5 su 5, ma la regola ne avrebbe guardata una sola, LIT.
- **Su Telegram** arriva quello che la prova apre e chiude, nella categoria delle prove del Lab.
- **È da leggere, non da eseguire:** dalla lista non si apre niente. Un pulsante con soldi veri vuole un piano suo, dopo la prova.

## Come si avvia
- **Lab → New trial → Ichimoku**, nel gruppo *Trading*. Capitale da 1.000 a 5.000 USDC simulati, 1.000 già scritto. Sotto i 1.000 alcune
  posizioni sarebbero più piccole di 10 USDC, il minimo di Hyperliquid.
- **Parte vuota:** entra solo sui segnali nuovi. In simulazione dopo una settimana ha 7 o 8 posizioni, dopo tre settimane di solito 10.
- **Una alla volta:** due terrebbero le stesse monete.

## Cosa aspettarsi
Simulazione giorno per giorno sui prezzi di Hyperliquid, dal 2024, con queste regole. Numeri corretti il 2026-12-27 durante la 10-1: la
prima versione del piano diceva +19%, perché pagava il funding sul valore d'ingresso delle posizioni e non su quello del giorno.

| | |
|---|---|
| Resa | +17% l'anno (2024 +16%, 2025 +6%, 2026 fin qui +29%) |
| Discesa peggiore | −24% |
| Operazioni vinte | Circa 1 su 3 |
| Sei mesi qualsiasi | Metà delle volte sotto il +3%; una volta su tre in perdita; una su venti sotto il −12% |
| Una settimana normale | Circa 35 USDC in su o in giù, su 1.000 |

**Quanto fidarsi: poco.**
- **L'uscita sulla Kijun è stata scelta dopo aver visto i risultati,** fra sei versioni: i numeri sono ottimistici.
- **Cambia molto con poco.** Con 20 monete invece di 30 rende il 10% l'anno, con 50 il 6%. Se il posto liberato si riusa solo il giorno
  dopo, la versione senza stop passa dal 19% al 13% e la discesa peggiore dal 24% al 37%.
- **Dipende da poche monete:** nella prima simulazione, senza le dieci migliori, il guadagno sparisce.
- **Le posizioni vanno spesso tutte dalla stessa parte.** Il 22 dicembre i 14 segnali erano tutti short: un rimbalzo forte del mercato li colpisce
  insieme.
- **Assomiglia alle strategie che ci sono già:** segue il trend come loro, quindi tende a guadagnare e a perdere negli stessi periodi.

## Quando si giudica
Soglie scritte prima di partire. La pagina le segnala; a fermarla è l'utente.

| Quando | Cosa si guarda | Si abbandona |
|---|---|---|
| Sempre | Discesa dal punto più alto | Oltre il 25% (in simulazione −24%) |
| 13 settimane | Differenza dalla simulazione sulle stesse settimane | No, ma oltre 3 punti si cerca l'errore |
| 26 settimane | Risultato | Sotto −12% |

## Blocchi
1. **10-1 — Regole e prova.** ✅ Sviluppata il 2026-12-27. ADR 0059 con le decisioni di questo piano. Regole pure e testate in `packages/strategies/src/ichimoku`, senza
   rete né database. Un job suo nel worker: ogni ora prezzi, funding e stop, ogni notte le condizioni. Conto simulato e tabelle sono
   quelli di Crowded coins, che non cambia: niente migrazioni previste.
   **Finito quando** le regole dell'app, sui dati della simulazione, danno le stesse operazioni.
2. **10-2 — Pagina e lista nel Lab.** Sviluppata il 2026-12-27, da rilasciare e avviare. Avvio, posizioni, curva, diario, lista del giorno, avvisi. Solo operatore, in inglese, guardata a
   1200 e a 390 pixel. Poi in produzione, e l'utente la avvia.
   **Finito quando** la prima notte vera è stata controllata nel diario.
   Com'è venuta: la pagina e il servizio dell'API hanno in comune con Crowded coins cifre, posizioni e avvio, e quella pagina è
   rimasta uguale. Ogni posizione mostra i due prezzi che la chiudono, lo stop di sicurezza e la Kijun. Avviata dopo le 06:00 UTC, la
   prova mostra subito la lista ma apre dalla notte dopo, e la pagina lo dice.
3. **Verifiche a 13 e a 26 settimane** dall'avvio.
4. **Fondi veri:** solo se la prova non la boccia e l'utente vuole, con un piano suo. Servono circa 1.000 USDC su un DEX: con 100 quasi
   tutte le posizioni sarebbero sotto il minimo di 10 USDC.

Niente signer, chiavi o fondi in nessuno dei primi tre blocchi: il signer non va sbloccato.

## Non verificato
- **L'orario:** la simulazione compra al prezzo di mezzanotte, l'app qualche minuto dopo. Leggere le candele di circa cento monete
  richiede un paio di minuti.
- **Il lunedì** anche Crowded coins legge le sue monete a quell'ora, con lo stesso limite di chiamate a Hyperliquid. Le due letture vanno
  messe in fila; quanto ritardo aggiungono si misura nella 10-1.
- **I costi nei giorni agitati:** la simulazione conta 1,3 USDC ogni 1.000 fra apertura e chiusura su BTC ed ETH, 1,7 sulle altre. Con i book
  sottili può costare di più.
