# Swap con indirizzo di deposito — piano breve

- **Stato:** confermato dall'utente il 2026-12-26, soglie comprese. S-1a e S-1b fatti lo stesso giorno; la raccolta dura sette giorni, poi S-1c.
- **Base:** [ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md).
- **Obiettivo di S-1:** sapere quali servizi conviene usare davvero, con preventivi veri raccolti per sette giorni. Nessun fondo, nessun
  ordine, nessuna pagina nuova.

## Da dove si parte
Preventivi veri del 26 dicembre 2026, senza creare ordini. Costo totale rispetto al prezzo di mercato (Binance; Kraken per Monero), senza
la nostra commissione. Relay e Chainflip sono della prima misura, Exolix di un'ora e mezza dopo.

| Scambio da 1.000 $ | NEAR Intents | Chainflip | Relay | FixedFloat (variabile) | Exolix (variabile) |
|---|---|---|---|---|---|
| BTC → ETH | 0,33% | circa 0% | non misurato | 0,52–0,63% | 0,80% |
| ETH → SOL | 0,33% | circa 0% | 0,30% | 0,61–0,72% | 0,88% |
| USDT (Tron) → BTC | 0,49% | 0,43% | 0,23% | 0,36–0,50% | coppia assente |
| LTC → BTC | 0,46–0,48% | assente | assente | 0,90–1,09% | 1,22% |
| BTC → XMR | assente | assente | assente | assente | 0,93% |

- NEAR Intents era senza chiave: con la chiave costa circa 0,10 punti in meno (misura in S-1a).
- Con il prezzo fisso FixedFloat costa circa mezzo punto in più, Exolix circa due.
- **Le cifre piccole cambiano l'ordine:** 110 $ da USDT (Tron) a BTC costano il 4,24% su Chainflip, l'1,25% su NEAR Intents e lo
  0,77–0,91% su FixedFloat.

Sono due momenti dello stesso giorno: bastano per scegliere i candidati, non per decidere.

## Cosa si misura
- **Servizi:** NEAR Intents, Relay e Chainflip, candidati per gli scambi veri. Exolix e FixedFloat come confronto, ed Exolix anche per
  sapere quanto costa Monero.
- **Otto scambi:** BTC → ETH, BTC → USDT (Tron), ETH → SOL, SOL → USDC (Arbitrum), USDT (Tron) → BTC, USDT (Tron) → USDC (Arbitrum),
  LTC → BTC, BTC → XMR.
- **Tre cifre:** 120, 1.000 e 5.000 dollari. 120 perché da Tron NEAR Intents parte da 100.
- **Ogni ora per sette giorni:** circa 120 preventivi l'ora, chiesti poco alla volta. Il più severo è Relay, 50 al minuto con una chiave.
- **Per ogni preventivo:** quanto arriva, quanto arriva almeno, tempo stimato, prezzo di mercato dello stesso momento, oppure il motivo per
  cui manca.
- **Con la nostra commissione dello 0,40% già dentro il preventivo**, per i tre candidati. Non si può aggiungere dopo con un conto: NEAR
  Intents trattiene comunque lo 0,20%, e se chiediamo lo 0,40% all'utente ne costa solo 0,20 in più. Exolix e FixedFloat restano al loro
  prezzo pubblico. Quale servizio è il migliore si decide quindi tra i tre candidati. *(Corretto in S-1a: il piano diceva di chiedere
  preventivi senza commissione e di sommarla nel calcolo. Le soglie non cambiano.)*

## Come si decide
Soglie scritte prima di partire.

| Domanda | Regola |
|---|---|
| Un servizio resta? | Risponde almeno il 95% delle volte sulle coppie che copre, ed è il migliore in almeno il 10% dei casi |
| Servono più servizi? | Sì, se scegliere ogni volta il migliore fa risparmiare almeno 0,10 punti rispetto a usare sempre il migliore da solo |
| Siamo convenienti? | Con lo 0,40% costiamo meno di FixedFloat variabile in almeno l'80% dei casi. Altrimenti si rivede la commissione |
| Conviene ricevere noi i depositi? | Nessuna soglia: per ogni scambio si mostrano tutte le strade, con quanto paga l'utente e quanto resta a noi (ADR 0056, sezione 9), e decide l'utente. Per usarla davvero serve prima il parere legale |
| Monero? | Se Exolix resta sotto l'1,5%, si porta all'utente la scelta se usarlo, con i rischi dell'ADR. Se no, resta fuori |

**Cosa questa prova non dice:** se il servizio consegna davvero quanto promette, in quanto tempo, e come si comporta con un rimborso. Lo
dicono solo gli scambi veri (S-2).

## Blocchi
### S-1a — Servizi e confronto
- `core`: preventivo, motivi di scarto, scelta del migliore, costo rispetto al mercato. Solo logica, importi `bigint`.
- `packages/adapters-deposit-swaps`: un adapter per servizio, **solo la parte dei preventivi**. Creare un ordine non è ancora scritto, quindi
  non può succedere per errore.
- Contract test e fixture registrate con indirizzi pubblici noti. Alcuni indirizzi famosi sono bloccati dai controlli di Relay: si scelgono
  altri.
- **Finito quando** i cinque adapter passano la stessa suite e `pnpm check` è verde.

**Fatto il 2026-12-26.** Un giro dal vivo con gli adapter veri, 27 secondi, costo totale rispetto al mercato. Nei primi tre servizi lo
0,40% è compreso:

| Scambio da 1.000 $ | NEAR Intents | Chainflip | Relay | FixedFloat | Exolix |
|---|---|---|---|---|---|
| BTC → ETH | 0,44% | 0,33% | 0,87% | 0,55% | 0,84% |
| BTC → USDT (Tron) | 0,57% | 0,85% | 0,94% | 0,61% | coppia assente |
| ETH → SOL | 0,43% | 0,36% | 0,70% | 0,61% | 0,84% |
| SOL → USDC (Arbitrum) | 0,42% | 0,44% | 0,53% | 0,56% | 0,86% |
| USDT (Tron) → BTC | 0,59% | 0,87% | 0,61% | 0,49% | coppia assente |
| USDT (Tron) → USDC (Arbitrum) | 0,51% | 0,96% | 0,48% | 0,53% | coppia assente |
| LTC → BTC | 0,56% | assente | assente | 0,99% | 0,93% |
| BTC → XMR | assente | assente | assente | assente | 0,83% |

Con le tre cifre, il migliore dei nostri costa meno di FixedFloat in 18 casi su 21. I tre persi: USDT → BTC da 1.000 e da 5.000 $,
LTC → BTC da 120 $. È un momento solo: decide la raccolta di S-1b.

**Quanto costa davvero la commissione**, misurato chiedendo lo stesso preventivo con e senza lo 0,40%:

| Servizio | In più per l'utente |
|---|---|
| NEAR Intents | 0,20 punti (0,39 tra stablecoin, dove di suo trattiene solo lo 0,01%) |
| Relay, Chainflip | 0,40 punti |

### S-1b — Raccolta
- Le due chiavi passano al worker (`compose.prod.yaml` e configurazione). Si accende con `SWAP_QUOTES=on` nel `.env` del server.
- Un job ogni ora nel worker, spento di default e acceso da configurazione, che si ferma da solo dopo sette giorni.
- Tabella globale `swap_quote_samples`, scritta da una funzione dedicata (regole dell'ADR 0008). Circa 20.000 righe in tutto.
- Un servizio che non risponde lascia una riga con il motivo e non ferma gli altri.
- **Finito quando** la prima ora in produzione ha tutte le righe attese.

**Com'è fatto.** Al minuto 20 di ogni ora il job `record-swap-quotes` chiede i 24 scambi uno dopo l'altro. Per ognuno legge il prezzo di
mercato e subito dopo interroga i cinque servizi insieme, così si confrontano nello stesso momento.
- **Prezzo di mercato:** Kraken, a metà tra la migliore offerta e la migliore richiesta. Dà tutte le coin in una chiamata, compresi Monero
  e il prezzo vero di USDT. È un adapter normale (`KrakenPrices`), ma non entra nei prezzi dell'app.
- **120 righe a giro**, una per servizio e scambio, anche quando il preventivo manca: coppia non servita, cifra troppo piccola o servizio
  che non risponde.
- **Se manca il prezzo di mercato** lo scambio salta quel giro, perché non ci sarebbe con cosa confrontarlo.
- **La settimana parte dalla prima riga salvata**, quindi un riavvio non la allunga e non chiede due volte la stessa ora.
- Un giro di prova dal PC con i servizi veri: 120 righe su 120 in 38 secondi.

**Aggiunta del 2026-12-26: la stessa rete.** Tre scambi in più, ETH → USDC su Arbitrum, ETH → USDC su Ethereum e SOL → USDC su Solana, e
un sesto concorrente: la strada diretta (ADR 0056, sezione 9), cioè quanto arriverebbe se il deposito venisse da noi e lo scambiassimo con
KyberSwap, Velora o Jupiter. I suoi costi sono tutti dentro: lo swap, la consegna contata quanto un secondo swap e il nostro 0,40%. Vale
solo per la coin della rete: un token avrebbe bisogno di gas mandato da noi. Le righe diventano 198 a giro.

**In produzione dal 2026-12-26.** Primo giro alle 16:20 UTC: 120 righe su 120 in 39 secondi, 93 con un preventivo e 27 per coppie che il
servizio non offre; nessun servizio fermo. L'ultimo giro della settimana è il 2 gennaio 2027 alle 15:20 UTC. Poi i giri continuano, uno ogni sei
ore ([S-3a](fase-swap-3.md)): per S-1c si leggono solo quelli della settimana.

### Pagina nel Lab
Chiesta dall'utente il 2026-12-26: Agents → Lab → Swaps, visibile solo all'operatore (`/agents/lab/swaps`).
- **Per uno scambio e una cifra:** tutte le strade in fila, dalla più economica per l'utente. Di ognuna si vede quanto paga l'utente di
  solito (l'ora mediana), quanto pagherebbe con gli ultimi preventivi e quanto resta a noi.
- **Per tutti gli scambi insieme:** il miglior servizio esterno accanto alla migliore strada dai nostri wallet.
- FixedFloat ed Exolix compaiono due volte: usati direttamente, senza niente per noi, e dai nostri wallet, con lo 0,40% e un trasferimento
  in più. Il trasferimento è contato ai costi di rete del 26 dicembre 2026.
- I conti stanno in `packages/core` (`compareSwapWays`). Il riassunto delle righe lo fa il database, perché una settimana sono più di
  trentamila righe.
- Mostra i preventivi raccolti: dopo l'ultimo giro resta ferma a quelli.

### S-1c — Risultato
- Uno script che legge la tabella e risponde alle cinque domande. Per ogni scambio e cifra mette in fila **tutte le strade, con quanto paga
  l'utente e quanto resta a noi**: i servizi esterni, FixedFloat ed Exolix usati dai nostri wallet con la commissione trattenuta da noi, e
  lo scambio diretto. Il risultato va in una ricerca nuova, `docs/research/13`.
- Poi l'utente decide i servizi, e il job e la tabella si tolgono se non servono più.

### Dopo, con un piano a parte
- **S-2 — Scambi veri, solo per l'operatore** ([piano](fase-swap-2.md), confermato il 2026-12-28)**:** pagina Swap unica, dove si vede sempre un indirizzo di deposito e la strada la sceglie l'app, stato, rimborsi, avvisi su Telegram. Commissione zero e
  importi piccoli.
- **S-3 — Agents:** un wallet gestito paga da solo il deposito. Tocca il signer, che oggi manda solo agli indirizzi della rubrica: serve una
  decisione sulla sicurezza.
- **S-4 — Apertura agli altri e commissione:** solo dopo il parere legale.

## Cosa serve dall'utente
Per S-1 niente altro: le due chiavi sono arrivate il 2026-12-26, provate dal PC e dal server. Quella di NEAR Intents scade il 26 dicembre
2027.

- **Chiave API di NEAR Intents** dal [portale partner](https://partners.near-intents.org/).
- **Chiave API di Relay** dalla [dashboard](https://dashboard.relay.link).
- Vanno nel `.env` del server, mai in chat. Senza, Relay rifiuta le richieste e NEAR Intents costa di più del vero.
- Chainflip, Exolix e FixedFloat danno i preventivi senza chiave.
