# Ricerca 03 — Smart money: dove trovarla, come valutarla, come seguirla

- **Data:** 2026-12-05
- **Perché:** l'utente vuole una sezione "Smart Money" che analizzi wallet bravi, ne mostri movimenti e mosse e in
  futuro permetta il **copy-trading** (quando ci sarà un wallet interno per il trading). Il brief la prevede già in
  due punti: segnale "ingresso di wallet smart money" nel Radar (§8.5) e "copy-trading di wallet seguiti" tra le
  strategie (§8.6), con il ciclo backtest → paper → live.
- **Domande:** dove si trovano i wallet da seguire; quali servizi danno dati utili e a che prezzo; come distinguere
  un trader bravo da un bot, da un insider o da uno fortunato; cosa serve per copiarlo.

## Risultato in breve
1. **Hyperliquid è il punto di partenza migliore.** Classifica pubblica e gratuita di decine di migliaia di trader
   (PnL, ROI e volume su più finestre), e per ogni indirizzo posizioni aperte e trade eseguiti leggibili dall'API
   pubblica. I trade sono perp su mercati liquidi: copiarli è realistico (niente pool sottili, niente sniper). Per
   eseguire esistono gli agent wallet (trading sì, prelievo no), già previsti dal brief.
2. **Le etichette "smart money" pronte costano poco solo su Nansen** (Pro $49–69/mese con crediti, oppure $0,05 a
   chiamata via x402). Arkham ha le etichette delle entità (fondi, market maker, exchange) ma prezzi API non
   pubblici. Le API "top trader per token" (Birdeye, CoinGecko Analyst, Moralis) sono tutte a pagamento.
3. **Il resto si costruisce con quello che abbiamo già.** Storico, ricostruzione delle transazioni e PnL al costo
   medio (ADR 0017, 0028) funzionano su qualsiasi indirizzo, non solo sui nostri: applicati a un wallet seguito
   danno il suo PnL, il win rate e i tempi di tenuta senza fornitori nuovi.
4. **La metrica che conta non è il PnL del wallet ma quello di chi lo copia.** Gli studi sul copy-trading di
   memecoin trovano guadagni del 14% medio per i wallet "smart" ma circa il 3% per chi copia, dopo ritardo,
   slippage e commissioni; per Pump.fun solo il 26% dei guadagni risulta replicabile. Serve un **paper copy** che
   misuri la copiabilità prima di mettere soldi.
5. **Spike SM-0 (sotto): i primi di una classifica recente non sono "smart", sono nel trend giusto.** Scelti con il
   ROI dei 30 giorni prima, i migliori hanno continuato a vincere nei periodi di calo (+37%, +56% di mediana) e
   hanno perso nei periodi laterali di ottobre (−29%, −21%). Il punteggio deve guardare più regimi e togliere la
   direzione del mercato.
6. **Copy-trading per terzi = servizio regolato.** Per ESMA, eseguire in automatico i segnali di altri è di regola
   *gestione di portafoglio* (MiCA); per uso personale nessun problema, per il SaaS va nella verifica legale già
   prevista in Fase 9.

## Dove si trova la smart money

| Fonte | Cosa dà | Costo | Giudizio |
|---|---|---|---|
| [Hyperliquid, classifica](https://www.dwellir.com/guides/hyperliquid-vaults-leaderboard) (`stats-data.hyperliquid.xyz/Mainnet/leaderboard`) | tutti i trader che hanno aderito, con PnL, ROI e volume su giorno/settimana/mese/sempre; c'è anche il file dei vault | gratis, senza chiave | **primo da usare**. Non documentato: ~40 MB, ~48 mila trader (test del 5/11/2026); scaricare una volta al giorno e tenere solo i candidati |
| Hyperliquid, API `info` ([userFills](https://docs.chainstack.com/reference/hyperliquid-info-user-fills), [clearinghouseState](https://docs.chainstack.com/reference/hyperliquid-info-clearinghousestate)) | trade eseguiti (2.000 più recenti, oltre con `userFillsByTime`), posizioni aperte, margine | gratis | documentata; è la base sia dell'analisi sia del copy |
| [Hyperdash](https://hyperdash.com/learn/hyperliquid-leaderboard-api) | classifica documentata con "copy score" | da verificare | alternativa se il file non documentato cambia |
| [Nansen API](https://docs.nansen.ai/api/smart-money) | wallet etichettati smart money: netflow, trade DEX, trade perp, DCA, holdings, classifica PnL, anche su Hyperliquid | [Pro $49/mese annuale, $69 mensile](https://docs.nansen.ai/getting-started/credits), 5 crediti per chiamata SM; free 100 crediti di prova; [x402 $0,05 a chiamata](https://docs.nansen.ai/getting-started/agentic-payments/x402-payments) | **l'unica fonte di etichette a prezzo personale**. Utile soprattutto per il Radar ("cosa compra la smart money") |
| [Arkham](https://arkm.com/) | etichette di entità (fondi, market maker, exchange, persone note), trasferimenti | API a consumo, prezzi non pubblici; il sito web è gratis | usare il sito a mano per trovare indirizzi di fondi noti; API da rivalutare solo per il SaaS |
| [Birdeye top traders](https://docs.birdeye.so/reference/get_defi-v2-tokens-top-traders) | migliori trader per token, PnL per wallet; Solana completo, EVM esteso a giugno 2026 | piani a pagamento (compute unit) | buono per la ricerca "dal token al wallet" su Solana |
| [CoinGecko onchain](https://docs.coingecko.com/reference/top-token-traders-token-address) | top trader per token (beta, max 50), [PnL del wallet](https://docs.coingecko.com/reference/wallet-pnl) | piano **Analyst** o superiore (noi abbiamo il Demo) | da considerare se passiamo ad Analyst per altri motivi |
| [Moralis](https://docs.moralis.com/data-api/universal/pnl/top-traders) | wallet più profittevoli per token ERC-20, PnL | free tier incerto (fonti in contrasto), da $49/mese | scartato come primario |
| [Cielo](https://madeonsol.com/api-alternatives/cielo) | etichette per rendimento, feed di wallet | API solo nel piano Whale **$199/mese** | troppo caro |
| GMGN | classifiche smart money su Solana/EVM | API non ufficiale | fragile e contro i termini: no |
| Dune | query SQL libere (si può costruire tutto) | il free è solo lettura, niente API; crediti a pagamento | utile per esplorare a mano, non come fonte del worker |

## Come seguire i movimenti in tempo utile
- **Hyperliquid:** polling di `userFills`/`clearinghouseState` per i wallet seguiti; per il copy anche la websocket
  (da verificare nello spike che si possa sottoscrivere un indirizzo qualsiasi).
- **EVM:** abbiamo già lo storico (Alchemy Transfers, Zerion, explorer) ogni 15 minuti. Per tempi più stretti,
  [Alchemy Address Activity](https://www.alchemy.com/docs/reference/address-activity-webhook) è gratis (fino a
  100.000 indirizzi per webhook) e il VPS ha già un dominio pubblico per riceverli.
- **Solana:** [webhook Helius](https://www.helius.dev/docs/webhooks) nel free (5 webhook, fino a 100.000
  indirizzi ciascuno).
- Attenzione alle quote: i wallet attivi hanno migliaia di transazioni; Zerion free (~300 chiamate al giorno) non
  regge il polling di molti wallet seguiti. Per EVM e Solana conviene partire dal **giorno in cui si inizia a
  seguire** e ricostruire il passato solo su richiesta.

## Come distinguere la smart money vera
Trappole note ([arXiv 2601.08641](https://arxiv.org/html/2601.08641v3),
[DEXTools](https://www.dextools.io/news/how-to-check-wallet-profitability-onchain),
[Bitquery via KuCoin](https://www.kucoin.com/news/flash/bitquery-study-reveals-74-of-pump-fun-gains-cannot-be-replicated-by-copy-traders),
[simulazione su DEV](https://dev.to/deepbluealpha/simulating-whale-copy-trading-the-data-says-most-strategies-fail-2fd9)):
- **Fortuna e sopravvivenza:** su migliaia di wallet qualcuno fa ×100 per caso; chi salta cambia indirizzo e sparisce
  dalle classifiche. → Chiedere costanza su più finestre (settimana, mese, sempre) e un numero minimo di trade.
- **Bot MEV, arbitraggio, market maker:** profitti alti ma non copiabili (agiscono nello stesso blocco). → Scartare
  frequenze altissime, tenute di secondi, volumi enormi con margini minimi.
- **Insider e dev:** comprano prima perché sanno; su memecoin spesso vendono proprio a chi li copia. → Diffidare di
  wallet che entrano solo in token appena creati e ricevono token per trasferimento invece di comprarli.
- **Wallet esca:** alcuni costruiscono uno storico per farsi copiare e poi scaricare sui follower. → Misurare cosa
  succede *dopo* che entrano (il prezzo sale con i follower e loro escono?).
- **Copiabilità:** taglia dei trade rispetto alla liquidità, ritardo tollerato (un trade che rende solo nei primi
  30 secondi non si copia).

Metriche proposte per il punteggio: PnL realizzato e ROI per finestra, win rate, rapporto vincite/perdite medie,
drawdown massimo, numero di trade, tenuta media, frequenza, concentrazione (quanto del PnL viene da un solo trade),
e soprattutto **rendimento del paper copy** con ritardi realistici (30 s, 5 min, 15 min) e commissioni.

## Cosa ne segue per il progetto
1. **Wallet seguiti ≠ wallet propri.** Non entrano nel patrimonio né nel PnL del workspace: servono una lista e
   pagine separate.
2. **Dati di un indirizzo pubblico = dati globali**, come `assets` e `prices`: se due tenant seguono lo stesso
   trader lo si legge una volta (tabelle globali scritte con funzioni `SECURITY DEFINER`, ADR 0008). Cosa segue chi
   resta del tenant, con RLS.
3. **Nuove capacità nel registro** (ADR 0002), non chiamate dirette: classifica dei trader, conto perp di un
   indirizzo (posizioni e trade), etichette di wallet (opzionale, Nansen). Per EVM e Solana si riusano le capacità
   di storico esistenti.
4. **Il paper copy viene prima del copy vero** ed è esso stesso la parte più utile dell'analizzatore. Il copy vero
   dipende dalla Fase 6 (signer, limiti, kill switch) e dalla Fase 7 (strategie).
5. **Per il SaaS:** copy automatico per terzi = probabile gestione di portafoglio MiCA
   ([Q&A ESMA](https://www.esma.europa.eu/publications-data/questions-answers/2882),
   [briefing ESMA 2023](https://www.esma.europa.eu/sites/default/files/2023-03/ESMA35-42-1428_Supervisory_Briefing_on_Copy_Trading.pdf)).
   Mostrare i movimenti e lasciare che l'utente confermi ogni ordine è un caso diverso, da far valutare.

## Non verificato
- Termini d'uso del file della classifica Hyperliquid (non documentato; formato verificato il 2026-12-05, sotto).
- Che la websocket Hyperliquid permetta di sottoscrivere i trade di un indirizzo qualsiasi.
- Prezzi di Birdeye, Arkham e Moralis (non pubblici o in contrasto tra fonti).

## Spike SM-0 (2026-12-05): Hyperliquid
Codice: `npm run smart-money` e `npm run smart-money-oos` in [spikes/providers/](../../spikes/providers/README.md);
risultati completi in `spikes/providers/output/` (fuori da git). Contesto di mercato: BTC laterale tra 76 e 85 mila
dollari da fine agosto a fine ottobre, poi in calo da novembre fino a circa 44 mila (−40% in un mese).

### Dati e costi
- **Classifica:** 38,6 MB, 47.162 trader, scaricata in 5–8 secondi senza chiave. Per ogni trader: valore del
  conto e PnL, ROI e volume su giorno, settimana, mese e sempre. Niente numero di trade.
- **API `info`** (documentata, gratis): `userFillsByTime` (trade, con `aggregateByTime` per unire i parziali),
  `clearinghouseState` (posizioni), `portfolio` (curve di valore del conto e di PnL su giorno, settimana, mese e
  sempre: la curva "sempre" ha un punto a settimana nel passato lontano e più fitto negli ultimi due mesi),
  `userRole`, `candleSnapshot` (le candele a 5 minuti coprono circa 17 giorni). Limite 1.200 di peso al minuto per
  IP: analizzare 60 trader con 14 giorni di trade è costato circa 16.700 di peso (circa 17 minuti). Seguire 50
  wallet con le posizioni ogni minuto (peso 2) e i trade ogni 5 minuti sta largo nel limite.
- **Il modello di copy è affidabile:** il PnL dei 14 giorni ricostruito dai trade coincide con la curva del conto
  di Hyperliquid (scarti di pochi punti percentuali, quasi tutti funding, che la simulazione esclude).

### I primi 60 della classifica (scelti con il PnL del mese)
- 25 su 60 non hanno chiuso quasi nulla in 14 giorni: tengono una grossa posizione nella direzione giusta (short
  durante il calo). 9 sono bot ad alta frequenza, 7 market maker, 11 mandano quasi tutti ordini da software.
- Per chi tiene le posizioni ore o giorni, copiare con 5, 15 o 60 minuti di ritardo rende quasi come lui
  (mediana 98–100%). Per i trader attivi il ritardo pesa: un trader con 90 trade al giorno passa dall'89% al 33%
  con un'ora di ritardo, uno che usa ordini limite scende sotto zero.
- Questa prova ha però un difetto: sceglie i trader con il PnL dello stesso periodo che poi misura.

### La prova onesta: scegliere prima, misurare dopo
400 trader attivi presi a caso (130–150 con storia e almeno 25.000 dollari a inizio periodo). Si scelgono con il
ROI dei 30 giorni prima e si misura il rendimento dei 14 giorni dopo, su quattro periodi diversi:

| Periodo misurato | Mercato | Migliori prima: rendimento mediano dopo | in profitto | Peggiori prima | Tutti |
|---|---|---:|---:|---:|---:|
| 21/11 → 05/12 | calo | +37% | 18/26 | −102% | −4% |
| 07/11 → 21/11 | calo | +56% | 25/27 | −68% | −10% |
| 24/10 → 07/11 | inizio calo | −5% | 12/26 | −71% | −8% |
| 10/10 → 24/10 | laterale | −29% | 3/26 | +8% | −6% |
| 26/09 → 10/10 | laterale | −21% | 9/25 | +7% | 0% |

Anche scegliendo chi è stato in profitto in ciascuna delle tre quindicine precedenti: +12% e +37% nei due
periodi di calo (19/27 e 15/20 in profitto), −7% e −11% nei due di ottobre (5/14 e 6/21).

Copiando con il capitale del trader i 30 migliori del periodo prima (21/11 → 05/12): rendimento mediano +13%
qualunque sia il ritardo, ma media solo +3%, perché tre conti hanno perso più del capitale (la simulazione non
liquida: nella realtà il follower sarebbe stato liquidato). 8 dei 30 erano troppo attivi per essere copiati (oltre
10.000 trade in 14 giorni).

### Cosa ne segue
1. **Il ROI recente di una classifica misura soprattutto l'esposizione al trend, non la bravura.** Nei mesi di
   trend i migliori continuano a vincere; in un mercato laterale perdono più degli altri. Copiare "i primi della
   classifica" è una scommessa sul fatto che il trend continui.
2. **Il punteggio di SM-2 deve guardare più regimi e togliere la direzione:** costanza su molte quindicine (mesi,
   non settimane), drawdown, e PnL confrontato con quello di una posizione passiva della stessa direzione ed
   esposizione. Con le sole curve del conto si può fare per tutti i trader a costo basso (un `portfolio` a testa).
3. **Il copy vero richiede controlli del follower:** leva massima, capitale massimo per trader seguito, uscita
   automatica oltre una perdita. Senza, bastano tre conti su trenta per azzerare il guadagno degli altri.
4. **Per i trader che tengono le posizioni basta il polling** ogni 1–5 minuti: la websocket non serve nella prima
   versione. I trader molto attivi vanno esclusi o seguiti in tempo reale.
5. **Il paper copy in avanti** (settimane di simulazione sui trader scelti, prima di metterci soldi) resta il
   passaggio obbligato: lo spike misura due mesi soltanto, uno solo dei quali laterale.

Limiti: campione piccolo; il gruppo si sceglie tra chi è attivo oggi (chi ha chiuso il conto manca: i risultati sono
più rosei del vero); le curve di ottobre hanno pochi punti; funding escluso dalla simulazione.

## Spike SM-0 (2026-12-05): Nansen, piano gratuito
Un giro solo, **50 crediti dei 100** di prova, costi uguali alla documentazione (5 per gli endpoint smart money, 1 per
il riepilogo PnL perp, 10 per le etichette). Restano 50 crediti, poi il piano gratuito torna a 10 al giorno.

| Chiamata | Cosa è tornato | Giudizio |
|---|---|---|
| Classifica PnL smart money EVM (Ethereum, Base, Arbitrum, 30 giorni, almeno 10 trade) | **solo 14 wallet**; etichette generiche ("High Balance", nomi ENS, vuote); il primo ha 720 mila dollari di PnL, 553 mila non realizzati su token piccoli | troppo poco per scoprire wallet EVM |
| Trade DEX smart money EVM (24 ore) | 100 trade di **6 wallet**, 91 su Ethereum, trade mediano 194 dollari | pochi wallet molto attivi, poco segnale |
| Netflow smart money EVM (7 giorni) | primo token +403 mila dollari da 5 trader; gli altri flussi da 1,5 a 35 mila dollari, 1–2 trader per token | statisticamente debole su queste reti |
| Trade perp smart money Hyperliquid (nuove posizioni) | 100 aperture in circa 8 ore da 54 trader, anche da 160 dollari | utile come feed, va filtrato per valore |
| Classifica Hyperliquid dei "Smart HL Perps Trader" (30 giorni) | 200 trader, conto mediano 165 mila dollari, 3.554 trade mediani, ROI mediano 7%; 5 in comune con i nostri primi 20 | la lista più utile |
| Riepilogo PnL perp di un indirizzo | coincide con il nostro calcolo (49,6 mila contro 48,7 mila dollari realizzati in 14 giorni) | conferma il nostro motore, non serve pagarlo |
| Etichette di un indirizzo | comportamentali: "HL Perps Swing Trader", "Whale", "Legend"/"Profitable", "Perma-Bear" | descrittive, 10 crediti l'una |

**I 200 trader di Nansen sui periodi passati** (stesso test di prima, con le curve dei conti): rendimento mediano
+4,5% e +19,5% nelle due quindicine laterali di ottobre (casuali: 0% e −6%), +64% e +98% in novembre, e anche il
loro quinto peggiore è rimasto in profitto. Sembra meglio del ROI recente, **ma è un test con il senno di poi**:
Nansen li etichetta oggi guardando proprio quella storia. Il test valido è in avanti.

**Test in avanti avviato:** `npm run smart-money-forward -- --save` ha congelato il 2026-12-05 quattro gruppi (166
trader casuali, i 27 migliori per ROI a 30 giorni, i 20 in profitto in ciascuna delle ultime tre quindicine, i 163
di Nansen). Rilanciando `npm run smart-money-forward` fra 2 e 4 settimane si misura ogni gruppo da oggi, senza
crediti (solo `portfolio` di Hyperliquid).

**Prima misura, 2026-12-23 (17,8 giorni dopo; BTC risalito da circa 44 a circa 47 mila dollari dopo il calo):**

| Gruppo congelato il 2026-12-05 | Trader | Rendimento mediano | In profitto |
|---|---:|---:|---:|
| Casuali attivi | 166 | +3,9% | 95/166 |
| Migliori per ROI a 30 giorni | 27 | −23,5% | 7/27 |
| In profitto in ciascuna delle ultime tre quindicine | 20 | −16,8% | 6/20 |
| Nansen "Smart HL Perps Traders" | 163 | −12,7% | 62/163 |

I tre modi di scegliere i trader hanno fatto tutti peggio del caso, anche la lista di Nansen, che sui periodi passati
sembrava la migliore. È coerente con lo spike: chi ha vinto nel calo era esposto al calo, e ha perso quando il mercato
è girato (spiegazione probabile, non verificata sulle posizioni). Limiti: una sola finestra, gruppi piccoli, il gruppo
"casuali" contiene anche i trader dei due gruppi scelti fra loro. Seconda misura verso il 2027-01-02.

### Cosa ne segue
1. **Per gli EVM Nansen gratuito non basta** e i dati smart money su Ethereum, Base e Arbitrum sono sottili anche
   lì. Per gli EVM la strada è **seguire wallet scelti a mano** (fondi e trader noti, da Arkham o dalla community)
   con lo storico che abbiamo già, non scoprirli in automatico.
2. **Su Hyperliquid la lista di Nansen è un buon punto di partenza** e costa 5 crediti: con i 10 al giorno del piano
   gratuito si può aggiornare ogni giorno. Il resto (metriche, PnL, copy simulato) lo calcoliamo noi gratis.
3. Etichette e riepiloghi PnL non vanno comprati: il nostro calcolo coincide.
