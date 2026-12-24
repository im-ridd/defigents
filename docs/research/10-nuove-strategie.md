# Ricerca 10 — Nuove strategie per Agents

- **Data:** 2026-12-23 (primo giro, idee A–E) e 2026-12-24 (secondo giro, idee F–Z)
- **Stato:** conclusa. Il 2026-12-24 l'utente ha scelto di provare in paper il funding fra monete:
  [ADR 0048](../adr/0048-funding-fra-monete.md), [piano](../piani/fase-agents-7.md).
- **Domanda:** quali strategie automatiche aggiungere alle tre in prova, che rendano in fasi diverse o non dipendano dalla
  direzione del mercato? Oppure nessuna?
- **Codice:** [spikes/strategies](../../spikes/strategies/README.md), solo dati pubblici.
- **Metodo:** 26 idee simulate sui prezzi dal 2020 al 2026. Regole, parametri e condizioni per passare sono stati scritti
  prima dei risultati, nel [primo giro](#regole-fissate-prima-dei-risultati) e nel
  [secondo](#secondo-giro-regole-fissate-prima-dei-risultati).

I rendimenti sono annui e netti dei costi, se non è scritto altro. **Perdita massima:** la discesa più profonda dal picco.
**Sharpe:** rendimento diviso per quanto oscilla; sotto 0,5 è debole, sopra 1 è buono. **t:** quanto il risultato si stacca
dal caso; sopra 2 è difficile che sia solo fortuna.

## In breve
1. **In paper ne metterei una sola: il funding fra monete.** Ogni lunedì compra le monete con il funding più basso e vende
   allo scoperto quelle con il più alto, per lo stesso valore. Delle 26 idee provate è l'unica che supera tutte le condizioni
   scritte prima.
2. **Fiducia medio-bassa: abbastanza per il paper, non per i soldi veri.** Dal 2024 la versione della
   [scheda](#scheda-funding-fra-monete) rende in simulazione il 10,8% con i dati di Hyperliquid e il 13,5% con quelli di
   Binance, con perdite massime del 21% e del 16%. La mia stima prudente è circa il 6%, poco sopra un deposito di USDC
   (3,6–5,2%): in un anno ha poco più di una probabilità su due di batterlo e circa una su sette di perdere oltre il 10%.
3. **Non copre le fasi laterali.** Non segue BTC giorno per giorno, ma in simulazione guadagna quasi solo quando il mercato
   sale (24–30% annuo). Il funding lo incassa in ogni fase; sono i prezzi ad aiutarla nei rialzi e a frenarla nel resto del
   tempo, dove sta intorno allo zero. Dal 2026-12-05 la regola dell'app dice ribasso: all'inizio è normale vedere poco o
   niente.
4. **Per le fasi laterali non ho trovato niente che regga.** La griglia e il rientro verso la media perdono proprio nelle
   fasi che l'app chiama laterali, tutti e due circa il 44% annuo. Il vuoto però è forse meno grave di come sembra: lì, nel
   backtest, le strategie che hai già hanno reso il 24,8% annuo, contro il 7,3% nei rialzi. Sono però gli stessi dati con cui
   sono state scelte.
5. **Le altre 25 sono bocciate.** Cinque sembravano buone e sono cadute quando le ho guardate meglio: sono nella tabella qui
   sotto.
6. **Il dubbio più grosso: il guadagno potrebbe essersi già consumato.** Nel 2025–2026 la versione della scheda ha reso il
   2,8% annuo su Binance e il 4,8% su Hyperliquid, cioè quanto un deposito. Sei mesi di paper possono bocciarla, non
   dimostrare che funziona. E con 26 idee provate un risultato come il suo può uscire anche per caso, circa 1 volta su 14.

| Bocciata, ma sembrava buona | A prima vista | Guardando meglio |
|---|---|---|
| **BTC quando l'MVRV supera la sua media** (W) | +11,8% annuo dal 2024, 6 condizioni su 7 | Perdita massima del 47%. Fa quasi la stessa cosa di tenere BTC sopra la sua media a 200 giorni: guadagna se BTC sale |
| **DCA con acquisti in discesa** (P) | +12,0% annuo dal 2024, in utile in ogni fase, 5 su 7 | Solo su BTC, ETH e SOL, che oggi sappiamo essere andate bene. Sulle dieci monete più scambiate di ogni anno: −7,2%, con una perdita massima del 47% |
| **Comprare le monete forti, vendere le deboli** (G) | +8,6% annuo dal 2023, 5 su 7 | Con i prezzi di Hyperliquid, dove lavorerebbe: +4,7%, con una perdita massima del 29% |
| **Short prima degli sblocchi di token** (X) | +38,0% annuo dal 2025, 5 su 7 | Conosce il calendario di oggi. Con quello pubblico a quel tempo, su Hyperliquid: dal 2 al 4% |
| **Vendere opzioni su BTC** (V) | +11,0% annuo dal 2024, perdita massima del 7,6%, 4 su 7 | Ai prezzi a cui si vendono davvero, e fino a dicembre 2026: +5,4%, quanto un deposito. E serve un'altra piattaforma |

I numeri completi sono nel [secondo giro](#secondo-giro-altre-21-idee).

**Deciso il 2026-12-24:** la prova in paper del funding fra monete si fa, nel Lab ([cosa va costruito](#cosa-va-costruito)).

Un'osservazione su ciò che c'è già: Breakout e Support & resistance si muovono quasi insieme (correlazione settimanale 0,86).
Conviene contarle come una scommessa sola.

## Tutte le idee valutate
Ogni fonte è stata aperta e letta, tranne dove c'è scritto *solo riassunto*. La colonna centrale riporta i numeri della
fonte; l'ultima è l'esito della mia prova, con le condizioni superate: su sei nel primo giro (A–E), su sette nel secondo
(F–Z). I nostri costi: 13 punti base fra apertura e chiusura su BTC ed ETH, 17 sulle altre monete.

| Idea | Cosa dicono le fonti | Esito e motivo |
|---|---|---|
| **Trend e momentum lenti** | | |
| Trend giornaliero su un paniere di monete | [Zarattini, Pagani, Barbon](https://concretumgroup.com/wp-content/uploads/2026/02/Catching-Crypto-Trends.pdf): 18% annuo, Sharpe 1,57, perdita massima 11% (2015–marzo 2025). [Summitward](https://summitward.com/learn/crypto-trend-following) con regole simili: 6,3%, Sharpe 0,79 | **Provata (B), bocciata:** −0,2% dopo la pubblicazione, e si muove con BTC |
| Lo stesso trend su BTC, ETH e SOL da soli | [Studio su 8 anni](https://dev.to/aiquantedge/our-8-year-crypto-futures-study-part-2-regime-survival-930-coins-and-the-150-target-39f0): su BTC ed ETH lo Sharpe scende da 1,51 (2017–2019) a 0,78 (2020–2026) | **Provata a parte, bocciata:** dopo la pubblicazione −3,4%, +2,7% e −0,2%. È un doppione di Trend following |
| Trend con parametri riscelti ogni mese | [AdaptiveTrend](https://arxiv.org/abs/2602.11708): Sharpe 2,41; con parametri fissi 1,34 e perdita massima 28,6%. Attribuisce a BTC il 12,6% annuo in tre anni in cui è raddoppiato (circa 26%, conto mio) | **Provata (F), bocciata, 1 su 7:** −21,8% annuo dal 2025. Negli stessi anni della fonte mi esce uno Sharpe di 0,29: il suo risultato non l'ho ritrovato |
| Momentum fra monete: long le forti, short le deboli | [CTREND Revisited](https://arxiv.org/pdf/2611.01951): corretti i prezzi non negoziabili, lo Sharpe scende da 2,08 a 0,01 (1,21 togliendo a posteriori una sola moneta). [BATP 2026](https://doi.org/10.15388/batp.2026.1) (*solo riassunto*): perdita massima 55% | **Provata (G), bocciata, 5 su 7:** +8,6% annuo dal 2023, ma +3,9% con i costi doppi e +4,7% con i prezzi di Hyperliquid |
| **Neutrali al mercato** | | |
| Funding fra monete diverse | A favore [Delphic Alpha](https://delphicalpha.substack.com/p/strategy-crypto-funding-carry-makes) e [Vine](https://bryanvine.github.io/alpha-research/paper2.html), contro [OctopusTakopi](https://github.com/OctopusTakopi/funding-rate-alpha): numeri nella [scheda](#scheda-funding-fra-monete) | **Provata (A), passa: è quella da mettere in paper** |
| Cash and carry: spot long, perp short | [Harvey e altri](https://arxiv.org/abs/2510.14435): Sharpe 6,45 nel 2020–2025, 4,06 dal 2024, negativo nel 2025. [Studio su 8 anni](https://dev.to/aiquantedge/our-8-year-crypto-futures-study-part-2-regime-survival-930-coins-and-the-150-target-39f0): da 34% (2021) a 2,5% (2026) | **Provata (H), bocciata, 4 su 7:** tranquilla, ma +3,2% annuo dal 2024 e +0,8% nel 2026. Meno di un deposito, con in più il rischio della piattaforma |
| Funding della stessa moneta fra piattaforme | [Delphic Alpha](https://delphicalpha.substack.com/p/strategy-crypto-funding-carry-makes): fra Hyperliquid e Binance 7,6% nel 2023, circa 1% annuo nel 2025–2026 | **Provata (I), bocciata, 4 su 7:** +1,1% annuo, −0,9% nel 2026: fra queste due piattaforme il guadagno è sparito. In paper c'è già la versione fra DEX (Agents 5) |
| Coppie di monete | [QFE 2026](https://www.aimspress.com/aimspress-data/qfe/2026/2/PDF/QFE-10-02-016.pdf): tre versioni perdono fra il 14,3 e il 16,3% in tutto. [Rigogiannis](https://github.com/Rigojohn/Pairs-Trading-Mean-Reversion): 6,2%, Sharpe 0,54, perdita massima 35,8%, non distinguibile da zero; lo [studio di partenza](https://substack.com/@quantitativo/note/c-220319975) dava 3,44. [Frontiers 2026](https://www.frontiersin.org/articles/10.3389/fams.2026.1749337/full): 1,37, ma senza costi | **Provata (J), bocciata, 1 su 7:** −11,3% annuo dal 2023, in perdita tre anni su quattro |
| Rientro lento fra monete (8–10 settimane) | [Kiefer e Nowotny](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=6703978) (*solo riassunto*): comprare le monete scese e vendere quelle salite ha reso molto. [Dobrynskaya](https://publications.hse.ru/en/articles/811744977) (*solo riassunto*), 2.000 monete nel 2014–2020: chi sale continua per 2–4 settimane, oltre il mese si inverte | **Provata (K), bocciata, 1 su 7:** −15,7% annuo dal 2023, perdita massima del 69,8% |
| **Fasi laterali** | | |
| Rimbalzo di un giorno sugli indici azionari (IBS) | [Pagonidis 2013](https://www.naaim.org/wp-content/uploads/2014/04/00V_Alexander_Pagonidis_The-IBS-Effect-Mean-Reversion-in-Equity-ETFs-1.pdf), poi [Quantpedia](https://quantpedia.com/buy-the-panic-skip-the-euphoria-the-internal-bar-strength-effect-thirteen-years-later-2013-2026/): 18,19% annuo prima del 2013 e 5,05% dopo (Sharpe 2,24 e 1,11), senza costi | **Provata (C), bocciata:** 4 condizioni su 6 |
| Rientro sulla media in poche ore | [arXiv 2608.21888](https://arxiv.org/abs/2608.21888): 1,3 punti base lordi a operazione contro 5 di costo. [Qinvia](https://qinvia.com/research/factor-residual-reversion): a 3,5 punti base di costo lo Sharpe mediano è −0,21 | **Provata (L), bocciata, 1 su 7:** i costi azzerano il conto. Anche con ordini limite, dandoli tutti per eseguiti, −61% annuo |
| Rientro sulla media con un filtro sulla fase | [Nottra](https://github.com/nottra-dev/nottra-quant): rientro +0,95% in 81 operazioni contro +5,99% di BTC; sul trend il vantaggio del filtro sparisce se lo si misura all'ingresso | **Provata (M), bocciata, 1 su 7:** −10,3% annuo dal 2024. Opera solo nelle fasi laterali, e lì perde il 43,7% annuo |
| Comprare i minimi | [Quantpedia](https://quantpedia.com/revisiting-trend-following-and-mean-reversion-strategies-in-bitcoin/): su BTC i minimi a 10 giorni non rendono più da febbraio 2022 ad agosto 2024. [Quant for Free](https://quant4free.com/analysis/rsi2-mean-reversion/): RSI a 2 giorni su 1.500 azioni, −0,7% annuo | **Provata (N), bocciata, 1 su 7:** −12,2% annuo da febbraio 2022. Tiene solo la variante RSI(2), +6,0%, poco sopra un deposito |
| Inversione fra giorno e notte su BTC ed ETH | [JRFM 2026](https://doi.org/10.3390/jrfm19090692): va in pari con costi di circa 2,1 punti base per lato su BTC e 5,6 su ETH | **Provata (O), bocciata, 1 su 7:** +101,9% nel 2025, −55,5% nel 2026, il primo anno dopo i dati della fonte |
| **Bot delle piattaforme** | | |
| Griglia (Pionex, 3Commas) | [Chen, Chen, Jang](https://arxiv.org/abs/2506.11921): prima delle commissioni il valore atteso è zero; la loro versione dinamica scende fino a circa il 50% | **Provata (E), bocciata** |
| DCA con acquisti in discesa | [Test su 7 anni di BTC](https://dev.to/tradeeon/we-backtested-dca-bot-safety-order-spacing-on-7-years-of-btc-heres-what-actually-happened-34pg): perdite massime dal 54 al 75%, posizioni aperte anche per 838 giorni. [Bitsgap](https://bitsgap.com/blog/what-is-a-dca-bot-the-averaging-ladder-explained): il 45,5% di 26.473 bot chiude in pari o in perdita | **Provata (P), bocciata, 5 su 7:** +12,0% annuo dal 2024 su BTC, ETH e SOL, −7,2% sulle dieci monete più scambiate di ogni anno. Lo stop si può mettere, ma quando scatta costa circa un terzo del capitale |
| Ribilanciamento di un paniere | [Risks 2026](https://www.mdpi.com/2227-9091/14/11/256) (*solo riassunto*): su cinque monete, tolti i costi, invita alla cautela | **Provata (Q), bocciata, 3 su 7:** resta un paniere comprato, con una perdita massima del 78,8%. Pareggiarlo ogni settimana aggiunge circa 4 punti l'anno |
| **Segnali oltre il prezzo** | | |
| Funding, open interest e modelli per prevedere BTC | [arXiv 2612.18797](https://arxiv.org/html/2612.18797v1): la capacità di prevedere scende da 0,539 a 0,503 fuori campione (0,5 è il caso); funding e open interest non aggiungono niente | **Provata (R), bocciata, 1 su 7:** −21,5% annuo dal 2024, perdita massima dell'89,8% |
| Liquidazioni | [CryptoSlate](https://cryptoslate.com/new-bitcoin-study-shows-the-strongest-recurring-liquidation-warning-signs-cannot-warn-of-an-individual-crash/) (*solo riassunto*): nessuna misura ha avvisato prima di tutte e sette le cascate | **Provata (S), bocciata, 2 su 7:** +0,6% annuo dal 2024. Comprare dopo lo stesso calo, senza guardare le liquidazioni, rende di più (+12,8%): non aggiungono niente |
| Flussi degli ETF | [DWF Labs](https://www.dwf-labs.com/research/do-etf-flows-predict-where-bitcoin-goes-next): correlazione 0,54 con i cinque giorni prima e 0,03 con i cinque dopo | **Provata (T), bocciata, 2 su 7:** +33,8% annuo, ma con una perdita massima del 40,5%; e guardando una seduta invece di cinque −3,8% |
| Flussi di stablecoin | [Studio su BTC, ETH e SOL](https://www.researchsquare.com/article/rs-9715935/v1) (*solo riassunto*): descrivono meglio quanto oscilla il mercato; sulla previsione del rendimento il vantaggio non vale per tutte le monete | **Provata (U), bocciata, 3 su 7:** +12,2% annuo dal 2024, ma prima −50% nel 2021 e −42% nel 2022 |
| Opzioni: vendere volatilità | [vrp_audit](https://github.com/allprojam/vrp_audit): il premio, misurato bene, scende da 5,49 a 0,29 punti di volatilità e dopo lo spread è una perdita | **Provata (V), bocciata, 4 su 7:** +11,0% annuo al prezzo dell'indice di volatilità, +5,4% ai prezzi a cui le opzioni si vendono davvero. E serve un'altra piattaforma |
| Dati on-chain (MVRV) | [Bitcoin Century](https://thebitcoincentury.substack.com/p/does-an-mvrv-trend-filter-beat-buy): 60 operazioni in 12 anni; fuori campione Sharpe 0,94 contro 0,82 di BTC fermo, perdita massima 47,7% | **Provata (W), bocciata, 6 su 7:** +11,8% annuo dal 2024, ma con una perdita massima del 47,0% |
| Short delle monete appena quotate | [Bakhtiev](https://github.com/Asalio123/binance-listing-study): su 470 quotazioni, dopo 7 giorni mediana −11,45% e media −6,65%. [Empirica](https://empirica.io/blog/the-binance-effect-a-7-year-analysis-for-token-founders/): −37,64% a sei mesi per quelle del 2024 | **Provata (D), bocciata** |
| Short intorno agli sblocchi di token | [Streamflow](https://streamflow.finance/blog/token-unlock-report): dopo un mese mediana −16,26% rispetto a BTC, ma −4,85% rispetto a monete simili | **Provata (X), bocciata, 5 su 7:** +38,0% annuo dal 2025 con il calendario di oggi, dal 2 al 4% con quello pubblico a quel tempo e le monete di Hyperliquid |
| **Combinazioni, machine learning, LLM** | | |
| Dividere il rischio fra strategie | [ABouns](https://github.com/ABouns/crypto-systematic-backtest), 2024–2026 fuori campione: Sharpe 0,44 il trend, 0,27 il funding, 0,45 insieme | **Utile come regola, non come strategia:** lo stesso rischio alle nostre tre porta lo Sharpe da 0,74 a 0,82; con un quarto ad A arriva a 0,99. Mettere insieme tutte le 26 idee invece non serve: Sharpe 0,17 |
| Machine learning sui prezzi | [arXiv 2606.00060](https://arxiv.org/abs/2606.00060): +73,5% annuo senza costi diventa −64,0% con 10 punti base; con un filtro sui costi torna a +65%, ma con una perdita massima del 77%. [LightGBM su più segnali](https://github.com/sheng12077/crypto-momentum-ml-factor-research): in utile tre anni su cinque, nel 2026 −10,3% con perdita massima 45% | **Provata (Y), bocciata, 1 su 7:** −32,8% annuo nel 2026, in perdita cinque anni su sei |
| Segnali proposti da un LLM | [arXiv 2604.26747](https://arxiv.org/abs/2604.26747): 44,55% annuo e Sharpe 1,55 nel 2024–2026, ma solo su monete piccole | **Provata (Z), bocciata, 3 su 7:** +12,6% annuo nel 2026, ma fra −6 e 0% nei due anni prima e perdita massima del 41,9%. Il metodo va bene: l'LLM propone, il backtest decide |
| LLM che decidono gli ordini | [Alpha Arena, ricalcolata](https://tradingagentstack.com/alpha-arena-results/): 31 conti su 38 in perdita; il migliore +20,1%, dopo una discesa del 45,3% | **Non si può provare sul passato:** qualunque modello ha già letto quegli anni. E l'[ADR 0042](../adr/0042-esecuzione-di-agents.md) la esclude |

## Scheda: funding fra monete

### Le regole
- **Mercati:** i perp del listino principale di Hyperliquid che esistono anche su Binance. Fuori stablecoin, oro e indici.
- **Quando:** ogni lunedì alle 00:00 UTC, con i dati fino alla mezzanotte.
- **Monete ammesse:** quotate da almeno 60 giorni, volume mediano degli ultimi 30 giorni di almeno 5 milioni di dollari al
  giorno; di queste, le prime 32 per volume. Se sono meno di 15, quel lunedì non si tocca niente.
- **Segnale:** somma del funding di **Binance** negli ultimi 7 giorni (almeno 7 giorni di storia). Binance e non
  Hyperliquid, come nella fonte.
- **Posizioni:** long il terzo con il funding più basso, short il terzo con il più alto (numero arrotondato per difetto).
- **Pesi:** in proporzione a 1 / volatilità giornaliera degli ultimi 30 giorni. Ogni lato vale il **40% del capitale**.
- **Ordini:** a mercato. Si saltano quelli sotto l'1% del capitale o sotto i 10 USDC (il minimo di Hyperliquid), tranne le
  chiusure.
- **Stop:** per ogni moneta, a −50% dal prezzo dell'ultimo lunedì; chi esce resta fuori fino al lunedì dopo.
- **Uscite forzate:** si chiude una moneta che viene sospesa o tolta dal listino.
- **Capitale:** 500–5.000 USDC. Sotto i 500 molte posizioni sarebbero più piccole dell'ordine minimo; a 5.000 le più grandi
  possono superare i 500 USDC per ordine e vanno divise in due.

Lo stop, l'ordine minimo e il 40% per lato (la fonte usa il 50%) li ho aggiunti **dopo** i risultati. Il primo perché l'app
lo chiede sempre, il secondo perché lo impone la piattaforma, il terzo perché con il 50% e lo stop la perdita massima arriva
al 26–28%, oltre il tuo limite. Stop e 40% abbassano il rendimento simulato, l'ordine minimo lo alza di 1–3 punti.

### Chi paga il guadagno
Chi usa la leva per stare long sulle monete di moda. Paga il funding ogni ora, e in media quelle monete poi restano indietro
rispetto alle altre. Per la fonte il 70% del guadagno lordo viene dai prezzi e il 30% dal funding; nella versione della
scheda è circa 65 e 35 con i dati di Hyperliquid, metà e metà con quelli di Binance. Dall'altra parte paga chi sta short
sulle monete che nessuno vuole.

Può continuare perché qualcuno disposto a pagare per la leva si trova sempre (da noi il funding incassato è simile in ogni
fase) e perché il rischio tiene lontani molti: una moneta venduta allo scoperto può esplodere in pochi giorni. Può finire
perché l'idea è pubblica dalla fine del 2023 ed è facile da copiare.

### Cosa dicono le fonti
**A favore**
- [Delphic Alpha](https://delphicalpha.substack.com/p/strategy-crypto-funding-carry-makes) (26 ottobre 2026): Sharpe 1,37 nel
  2019–2024 e 1,13 da gennaio 2025, su dati mai visti prima (15,7% annuo). Ma nessun nuovo massimo fra dicembre 2021 e
  dicembre 2024, con una discesa del 32%. Dichiara che la sua lista contiene solo monete ancora quotate.
- [Vine](https://bryanvine.github.io/alpha-research/paper2.html) (16 giugno 2026): tutte le 36 versioni positive, ma fuori
  campione lo Sharpe è 0,39 e la perdita massima 35%. Per l'autore ci si deve aspettare circa 0,4.
- [Fan e altri](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4666425) (*solo riassunto*): 43,4% annuo, Sharpe 0,74.
  [Keel](https://usekeel.io/strategies/funding-carry), che vende il servizio: Sharpe 1,43 da agosto 2024.

**Contro**
- [OctopusTakopi](https://github.com/OctopusTakopi/funding-rate-alpha), 791 contratti compresi quelli chiusi, un giorno alla
  volta: +228% nel 2020, −14% nel 2024, +20% nel 2025, −43% nel 2026. Dal 2024 chi ha il funding alto **continua a salire**
  nelle 24 ore dopo.
- [Berachah](https://github.com/JosephBerachah/crypto-fundingrate-alpha), prova a un giorno dichiarata prima dei risultati:
  Sharpe 0,37, non distinguibile da zero, e le monete con il funding alto non scendono.
- [ABouns](https://github.com/ABouns/crypto-systematic-backtest), 2024–2026 fuori campione: 3,8% annuo, Sharpe 0,27, perdita
  massima 39,1%.

Le prove contrarie usano gruppi piccoli ed estremi (un decimo delle monete, o due per lato) e tempi di uno o tre giorni. La
versione settimanale con gruppi larghi regge meglio, ma questa è una deduzione mia. Le due fonti a favore, poi, non sono
d'accordo sull'origine del guadagno: per Vine viene dal funding, per Delphic Alpha dai prezzi.

### Risultati
Versione della scheda, netta di commissioni, scarto di prezzo e funding. Fra parentesi la perdita massima dell'anno.

| | Dati di Hyperliquid | Dati di Binance |
|---|---:|---:|
| 2020 (da maggio) | — | +17,7% (−8,5%) |
| 2021 | — | +66,5% (−11,5%) |
| 2022 | — | −13,1% (−17,0%) |
| 2023 | — | +5,3% (−14,7%) |
| 2024 (Hyperliquid da marzo) | +21,6% (−7,1%) | +38,0% (−5,9%) |
| 2025 | +2,5% (−18,1%) | −2,0% (−15,7%) |
| 2026 | +7,1% (−14,3%) | +7,7% (−8,4%) |
| **Dal 2024, all'anno** | **+10,8% (−21,3%)** | **+13,5% (−16,3%)** |
| Sharpe e t dal 2024 | 0,73 e 1,3 | 0,96 e 1,7 |
| Tutto il periodo, all'anno | come sopra | +15,6% (−19,8%) |
| Dal 2024 con i costi raddoppiati, all'anno | +7,5% (−23,7%) | +9,4% (−19,0%) |
| Rialzo, all'anno (dal 2021) | +23,7% | +29,6% |
| Laterale, all'anno (dal 2021) | −4,1% | −0,9% |
| Ribasso, all'anno (dal 2021) | +0,7% | +2,5% |
| Dal 2024, all'anno: ordini · costi · funding incassato | 787 · 3,1% · 5,1% | 1.076 · 3,5% · 7,5% |
| Dalla pubblicazione della fonte (8 settimane) | +5,1% | −4,0% |

- **Si muove per conto suo:** correlazione settimanale con gli otto bot 0,13 (Binance) e 0,02 (Hyperliquid); con BTC 0,02 e
  −0,19.
- **Il segnale c'è:** su 150 classifiche a caso, con gli stessi pesi e costi, nessuna ha fatto meglio della versione
  principale, né sul periodo intero né dal 2024.
- **La mia stima prudente** (circa il 6%) è la metà della simulazione. Ci si arriva anche per un'altra strada: lo Sharpe 0,39
  di Vine moltiplicato per l'oscillazione della nostra versione (circa 16%).

### Quanto è fragile
La stessa regola, con piccoli cambi, dal 2024 dà risultati molto diversi (versione principale, senza stop):

| Cambio | All'anno | Perdita massima |
|---|---:|---:|
| Principale, dati di Binance | +17,8% | −24,7% |
| Principale, dati di Hyperliquid | +17,9% | −21,4% |
| Dati di Hyperliquid, un ribilanciamento per ogni giorno della settimana, insieme | +19,1% | −17,2% |
| Come sopra, ma con la classifica fatta sul funding di Hyperliquid | +2,1% | −28,1% |
| Dati di Binance, solo monete che ci sono anche su Hyperliquid | +34,5% | −16,7% |
| Dati di Binance, il quinto più alto e più basso invece del terzo | −0,9% | −55,3% |
| Dati di Binance, pesi uguali per tutte le monete | −0,5% | −55,3% |

La classifica con il funding di Binance è quella della fonte, e ha senso perché lì si muove molta più gente. Ma la differenza
fra le due classifiche non è statisticamente solida (t 0,6): può essere fortuna.

### Quando perde
- **Quando il mercato non sale.** Fuori dai rialzi sta intorno allo zero, e nel 2022 ha perso il 13%. Il funding continua a
  entrare, ma i prezzi non aiutano più o vanno contro. La fonte lo spiega così: in un lungo ribasso le folle si formano di
  rado. I nostri numeri lo confermano solo a metà, perché il funding incassato non cala.
- **Quando esplode una moneta venduta allo scoperto.** MYX è passata da 1,16 a 13,89 dollari fra il 5 e l'8 settembre 2025.
  Senza stop, chi ribilanciava di venerdì, sabato o domenica sarebbe sceso del 51–58% dal picco; con lo stop, in ogni giorno
  della settimana, del 24–26% (al 50% per lato).
- **Quando i volumi calano.** Su Hyperliquid le posizioni sono scese da 20 a 14 nelle ultime settimane. Sotto le 15 monete
  ammesse la strategia si ferma: fra maggio e settembre 2024 è successo in 18 lunedì.

Da dove viene il risultato della scheda, all'anno: dati di Hyperliquid (da marzo 2024) · dati di Binance (dal 2021).

| | Prezzi | Funding | Costi | Netto |
|---|---:|---:|---:|---:|
| Rialzo | +20,9% · +24,0% | +4,8% · +6,9% | −3,1% · −3,4% | +22,7% · +27,5% |
| Laterale | −6,3% · −4,4% | +5,8% · +8,7% | −2,8% · −3,7% | −3,3% · +0,6% |
| Ribasso | −0,3% · −4,1% | +5,3% · +10,5% | −3,1% · −3,2% | +1,9% · +3,2% |

Qui i giorni sono sommati senza interesse composto, perciò il netto è un po' diverso da quello dei [risultati](#risultati).
Che nei rialzi vada meglio è probabile, non certo: t 1,9 con i dati di Binance, 1,2 con quelli di Hyperliquid.

### Cosa va costruito
- **Per il paper: classe c** (più mercati per bot), con un dato mancante (**b**): le candele giornaliere di circa cento
  monete. Non servono né il motore né il signer. È un blocco come il 5-1 di Agents 5: regole pure in `packages/strategies`,
  un passo nel worker, tabelle, API e pagina nel Lab. Il funding di Binance che l'app salva già non basta: è quello previsto,
  e copre solo 40 monete. **Costruita il 2026-12-24** ([ADR 0048](../adr/0048-funding-fra-monete.md)): legge i dati ogni
  lunedì, senza salvarli, e sui dati di questa ricerca fa le stesse scelte del simulatore in 156 lunedì su 156.
- **Per i soldi veri: classe c piena.** Un motore con molti mercati per bot, ordini in gruppo, uno stop per moneta e mandati
  del signer che cambiano ogni settimana: in tre anni sono passate dalla classifica 196 monete diverse. **5–6 ore del mio
  lavoro,** come i blocchi 4-6 e 4-7 insieme, più le prove con soldi veri. Ne vale la pena solo dopo un paper riuscito.
- **Alternativa quasi gratis:** rilanciare gli script dello spike fra 13 e 26 settimane. Le regole sono congelate qui,
  quindi i dati nuovi valgono come prova in avanti. Si perdono i book veri e la pagina nel Lab.

### Quando si giudica
| Quando | Cosa si guarda | Cosa si fa |
|---|---|---|
| Sempre | Discesa dal picco | **Si abbandona oltre il 20%:** in simulazione, dentro un semestre, non è mai successo |
| 13 settimane (circa 200 ordini) | Costi e funding veri; differenza dallo script sulle stesse settimane | Oltre 3 punti di differenza si cerca l'errore prima di andare avanti |
| 26 settimane | Risultato netto | **Si abbandona sotto −12%:** in simulazione succede 3 volte su 100 su Binance e 7 su Hyperliquid |
| 26 settimane | Funding incassato meno costi | **Si abbandona se è negativo:** in simulazione non succede mai su Hyperliquid, 3 volte su 100 su Binance |

Un semestre fiacco non dice niente: su Hyperliquid metà dei semestri simulati chiude sotto il +2,6%, e solo il 51% batte un
deposito. Per dimostrare che funziona servirebbero 5–8 anni. Quindi il paper serve a scartarla o a trovare errori; passare ai
soldi veri resterebbe una scommessa, da fare con poco.

## Primo giro: cinque idee
Le più promettenti dopo aver letto le fonti, provate il 2026-12-23.

### Il verdetto, sulle condizioni scritte prima
| Condizione | A. Funding fra monete | B. Trend, paniere | C. Indici azionari, 2 volte il capitale | D. Short nuove quotazioni | E. Griglia |
|---|---:|---:|---:|---:|---:|
| 1. Almeno 8% annuo dopo la pubblicazione | +17,8% ✓ | −0,2% ✗ | +8,5% ✓ | −9,0% ✗ | −9,5% ✗ |
| 2. Perdita massima sotto il 25% | 24,7% ✓ | 14,9% ✓ | 55,5% ✗ | 59,0% ✗ | 87,9% ✗ |
| 3. Oltre il 5,2% con i costi raddoppiati | +12,6% ✓ | −0,6% ✗ | +6,0% ✓ | −12,1% ✗ | −14,8% ✗ |
| 4. Correlazione con gli otto bot sotto 0,3 | 0,12 ✓ | 0,33 ✗ | −0,05 ✓ | 0,00 ✓ | −0,18 ✓ |
| 5. Due terzi delle vicine oltre il 5,2% | 6 su 8 ✓ | 0 su 6 ✗ | 2 su 4 ✗ | 1 su 5 ✗ | 0 su 12 ✗ |
| 6. Positiva senza le tre migliori | +19,4% ✓ | −0,7% ✗ | +2,6% ✓ | −12,9% ✗ | ✗ |
| **Esito** | **passa** | bocciata | bocciata, 4 su 6 | bocciata | bocciata |
| Cosa serve per usarla | b e c | c | b e c | c | c |

Nel secondo giro le condizioni sono diventate sette: A supera anche l'ultima (t 2,99). La 6 è misurata dopo la pubblicazione,
togliendo le tre monete migliori (per C i tre anni migliori). Nella condizione 2 A passa di un soffio: molte monete hanno lo
stesso funding di base, e cambiando a caso l'ordine fra loro la perdita massima va dal 24,1 al 26,0%. È il motivo del 40% per
lato nella scheda.

### Per anno e per fase di mercato
Rendimento netto, fra parentesi la perdita massima. Versioni principali; le fasi sono quelle dell'app su BTC, contate dal
2021 (1.056 giorni di rialzo, 305 laterali, 821 di ribasso).

| | A. Funding fra monete | A su Hyperliquid | B. Trend, paniere | C. Indici azionari | D. Nuove quotazioni | E. Griglia | Gli otto bot | BTC fermo |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2020 | +28,6% (−10,6%) | — | — | +61,9% (−6,8%) | — | −56,3% (−57,3%) | — | +302,4% (−54,0%) |
| 2021 | +123,1% (−12,1%) | — | +7,7% (−6,8%) | +1,8% (−6,1%) | +7,4% (−8,3%) | −23,1% (−24,1%) | +5,6% (−8,1%) | +59,6% (−53,2%) |
| 2022 | −15,2% (−20,8%) | — | −5,9% (−6,1%) | +7,4% (−21,9%) | −3,1% (−13,8%) | −26,2% (−27,6%) | +12,1% (−9,4%) | −64,2% (−66,9%) |
| 2023 | +5,4% (−18,1%) | — | +12,7% (−7,3%) | +3,9% (−7,4%) | +29,4% (−8,7%) | −16,0% (−19,1%) | +15,6% (−12,7%) | +155,9% (−20,0%) |
| 2024 | +47,4% (−6,6%) | +26,0% (−12,7%) | +7,1% (−8,8%) | +26,9% (−2,5%) | +2,9% (−22,9%) | −20,6% (−20,9%) | +7,3% (−10,6%) | +121,1% (−26,3%) |
| 2025 | −1,4% (−24,7%) | +12,0% (−19,2%) | −3,2% (−5,1%) | +1,2% (−12,2%) | −14,9% (−59,0%) | −14,1% (−15,7%) | +7,5% (−9,2%) | −6,4% (−32,0%) |
| 2026 | +12,0% (−13,3%) | +12,4% (−18,5%) | −0,2% (−5,0%) | +12,7% (−9,4%) | −5,0% (−29,4%) | −11,9% (−13,2%) | +14,8% (−16,0%) | −45,2% (−55,6%) |
| Rialzo, all'anno | +43,9% (−26,6%) | +35,2% (−14,1%) | +3,8% (−14,9%) | +11,4% (−6,1%) | +15,3% (−59,0%) | −10,4% (−30,3%) | +7,3% (−11,4%) | +16,2% (−63,0%) |
| Laterale, all'anno | +5,8% (−14,3%) | −8,7% (−9,5%) | +10,0% (−3,2%) | −1,6% (−17,9%) | +1,3% (−26,3%) | −44,0% (−39,3%) | +24,8% (−7,9%) | +31,4% (−38,5%) |
| Ribasso, all'anno | +3,5% (−20,8%) | +7,8% (−18,0%) | −0,9% (−5,9%) | +9,2% (−21,9%) | −12,8% (−34,1%) | −18,1% (−36,3%) | +9,6% (−16,0%) | −6,7% (−66,7%) |

La stessa tabella con i **costi raddoppiati**:

| | A. Funding fra monete | B. Trend, paniere | C. Indici azionari | D. Nuove quotazioni | E. Griglia |
|---|---:|---:|---:|---:|---:|
| 2020 | +25,1% (−10,7%) | — | +57,6% (−7,0%) | — | −62,6% (−63,2%) |
| 2021 | +113,3% (−12,1%) | +7,5% (−7,0%) | −0,3% (−6,3%) | +6,1% (−8,6%) | −28,5% (−29,3%) |
| 2022 | −18,2% (−22,5%) | −6,1% (−6,4%) | +3,7% (−23,2%) | −3,6% (−14,0%) | −31,3% (−32,2%) |
| 2023 | +1,2% (−18,5%) | +12,2% (−7,5%) | +0,9% (−8,2%) | +26,9% (−8,7%) | −24,2% (−25,7%) |
| 2024 | +41,2% (−6,8%) | +6,8% (−8,9%) | +24,2% (−2,6%) | 0,0% (−23,9%) | −27,3% (−27,3%) |
| 2025 | −5,6% (−26,4%) | −3,5% (−5,3%) | −0,5% (−12,4%) | −19,2% (−59,6%) | −23,0% (−23,2%) |
| 2026 | +6,8% (−14,7%) | −0,5% (−5,1%) | +10,4% (−9,4%) | −6,0% (−29,7%) | −16,2% (−16,7%) |
| Rialzo, all'anno | +37,9% (−27,8%) | +3,5% (−15,2%) | +9,1% (−7,4%) | +12,2% (−59,6%) | −14,6% (−38,8%) |
| Laterale, all'anno | +0,9% (−14,8%) | +9,7% (−3,2%) | −4,3% (−18,3%) | −0,8% (−26,9%) | −57,6% (−51,4%) |
| Ribasso, all'anno | −0,7% (−22,6%) | −1,2% (−6,5%) | +6,3% (−23,2%) | −14,0% (−35,5%) | −22,4% (−43,6%) |

**Ordini · costi · funding** incassato (+) o pagato (−), in percentuale del capitale:

| | A. Funding fra monete | A su Hyperliquid | B. Trend, paniere | C. Indici azionari | D. Nuove quotazioni | E. Griglia |
|---|---:|---:|---:|---:|---:|---:|
| 2020 | 768 · 2,8% · +10,2% | — | — | 108 · 1,6% · −1,1% | — | 5.931 · 15,4% · +0,3% |
| 2021 | 1.413 · 4,6% · +14,7% | — | 1.888 · 0,2% · −3,7% | 80 · 1,2% · −0,9% | 222 · 1,2% · +1,1% | 2.334 · 7,2% · 0,0% |
| 2022 | 1.392 · 3,6% · +11,9% | — | 1.961 · 0,3% · 0,0% | 120 · 1,8% · −1,7% | 98 · 0,5% · −1,6% | 2.087 · 7,1% · 0,0% |
| 2023 | 1.401 · 4,0% · +11,2% | — | 2.183 · 0,4% · −0,4% | 110 · 1,7% · −1,3% | 384 · 2,0% · −9,7% | 3.205 · 10,2% · +0,0% |
| 2024 | 1.445 · 4,3% · +7,1% | 548 · 2,2% · +5,3% | 2.244 · 0,4% · −1,9% | 86 · 1,3% · −0,9% | 524 · 2,8% · −3,3% | 2.676 · 8,5% · +0,1% |
| 2025 | 1.418 · 4,4% · +6,1% | 1.253 · 4,3% · +6,9% | 2.101 · 0,3% · −0,3% | 58 · 0,9% · −0,8% | 946 · 5,1% · −30,1% | 3.497 · 10,9% · +0,1% |
| 2026 | 1.396 · 4,7% · +16,6% | 1.006 · 4,4% · +6,9% | 1.975 · 0,4% · −0,2% | 78 · 1,2% · −0,9% | 198 · 1,0% · −5,7% | 1.578 · 5,0% · 0,0% |
| Rialzo, all'anno | 1.404 · 4,3% · +8,7% | 1.123 · 3,9% · +6,5% | 2.181 · 0,4% · −2,2% | 82 · 1,2% · −0,9% | 510 · 2,7% · −7,7% | 1.468 · 4,8% · +0,1% |
| Laterale, all'anno | 1.446 · 4,7% · +11,2% | 869 · 3,5% · +7,5% | 1.985 · 0,3% · −0,3% | 98 · 1,5% · −1,3% | 407 · 2,1% · −10,6% | 9.059 · 27,5% · +0,1% |
| Ribasso, all'anno | 1.420 · 4,1% · +14,6% | 883 · 4,0% · +6,9% | 1.949 · 0,3% · +0,1% | 95 · 1,4% · −1,3% | 247 · 1,3% · −8,0% | 1.583 · 5,4% · 0,0% |

### Con le strategie che ci sono già
Dal 2021 al 2026. Gli «otto bot» sono le tre strategie su tutte le monete previste, rischio medio, con il motore vero; dal
2026-12-23 in paper ne girano tre, tutti su BTC. Nelle ultime due colonne un quarto del rischio va alla nuova strategia e
tutto è riportato alla stessa oscillazione (10% annuo): si parte da **Sharpe 0,74 e perdita massima 10,9%**.

| | Annuo | Oscillazione | Sharpe | Perdita massima | Correlazione con gli otto | Sharpe con l'aggiunta | Perdita massima con l'aggiunta |
|---|---:|---:|---:|---:|---:|---:|---:|
| Deposito di USDC (4,4% fisso) | +4,4% | — | — | — | — | — | — |
| BTC tenuto fermo | +8,8% | 57,3% | 0,43 | −76,7% | — | — | — |
| Trend following | +3,6% | 5,1% | 0,71 | −5,4% | — | — | — |
| Breakout | +13,9% | 17,1% | 0,84 | −21,1% | — | — | — |
| Support & resistance | +10,6% | 22,6% | 0,56 | −20,4% | — | — | — |
| Gli otto bot insieme | +10,5% | 14,9% | 0,74 | −16,0% | — | 0,74 | −10,9% |
| A, versione della scheda (Binance) | +14,3% | 15,8% | 0,93 | −19,8% | 0,13 | **0,99** | **−9,7%** |
| B. Trend, paniere | +2,9% | 7,0% | 0,44 | −14,9% | 0,33 | 0,79 | −10,3% |
| C. Indici azionari | +8,7% | 15,1% | 0,62 | −21,9% | −0,05 | 0,92 | −11,5% |
| D. Short nuove quotazioni | +1,9% | 28,5% | 0,21 | −59,0% | 0,00 | 0,77 | −11,3% |
| E. Griglia | −18,9% | 11,1% | −1,83 | −71,8% | −0,18 | 0,13 | −14,3% |

- **A migliora l'insieme,** anche contando solo il periodo dal 2024 (Sharpe da 0,65 a 0,92) e con i dati di Hyperliquid (da
  0,53 a 0,75, perdita massima da 9,8 a 8,2%). Ai tre bot accesi oggi su BTC farebbe salire lo Sharpe da 0,54 a 0,77.
- **B** migliora l'insieme sul periodo intero ma lo peggiora dopo la pubblicazione (da 0,68 a 0,59). **C** alza lo Sharpe ma
  allarga un po' la perdita massima. **D** non cambia quasi niente, **E** peggiora tutto.

### Quanto ci si può fidare dei simulatori
- Trend following riscritta sul conto dello spike coincide con il motore di `packages/strategies` su BTC ed ETH, ogni anno
  dal 2021 al 2026: rendimento, perdita massima, operazioni, commissioni e funding, entro 0,02 punti.
- A riscritta da zero in Python dà gli stessi risultati ogni anno e la stessa perdita massima (24,7%).
- La griglia coincide con due percorsi calcolati a mano, e su un prezzo casuale non guadagna.

### Perché le altre quattro no
- **B. Trend su un paniere.** Dopo la pubblicazione è ferma anche senza costi (+0,2%), e così tutte le vicine (fra −2,1 e
  +1,1%). In più segue BTC (correlazione 0,64), come le strategie che ci sono già.
- **C. Rimbalzo degli indici azionari.** La ragione c'è: chi vende in fretta a fine seduta paga chi compra. Dopo il 2013
  tiene (t 2,3) ed è indipendente da tutto. Ma con 2 volte il capitale, dal 1999, è scesa fino al 55,5% (nel 2001 −39,8%), e
  con 1 volta rende il 4,5%, cioè un deposito. Fa circa 43 operazioni l'anno. Nelle fasi laterali di BTC non aiuta (−1,6%).
  Mancano l'indicatore, le candele della seduta di New York e i mercati `xyz` di Hyperliquid, che l'app oggi non legge. **Se
  un giorno vuoi una seconda strategia indipendente, ripartirei da qui o dalle opzioni (V, nel secondo giro).**
- **D. Short delle nuove quotazioni.** Dopo la pubblicazione il caso tipico è ottimo (mediana +13,1% per operazione), ma la
  media è −0,7%: poche monete esplodono e si mangiano tutto (la peggiore, AVNT, è costata il 378% della posizione). Con uno
  stop a +50% su Binance sembrava buona (+29,7%), ma sulle quotazioni vere di Hyperliquid rende −1,1%; lì senza stop fa
  +5,4%, su 71 operazioni sole e non distinguibile da zero (t 0,6).
- **E. Griglia.** Dopo la pubblicazione perde anche senza costi (−3,8%): quando il prezzo esce dalla fascia, la perdita
  supera gli incassi raccolti dentro. Ricontrollata con candele da un minuto e con i due percorsi possibili del prezzo:
  quattro versioni, tutte negative (fra −4,1 e −17,8%).

## Secondo giro: altre 21 idee
Queste idee nel primo giro le avevo scartate leggendo le fonti. Qui sono simulate tutte, sugli stessi dati e con le
[regole scritte prima](#secondo-giro-regole-fissate-prima-dei-risultati). **Nessuna supera tutte e sette le condizioni.**

### Il verdetto del secondo giro

| | Idea | Conta dal | 1. All’anno | 2. Perdita massima | 3. Costi doppi | 4. Correlazione | 5. Vicine buone | 6. Senza le tre migliori | 7. t | Superate | Serve |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **F** | Trend con parametri riscelti ogni mese | 2025 | −21,8% ✗ | 59,3% ✗ | −25,3% ✗ | 0,46 ✗ | 0 su 3 ✗ | +24,4% ✓ | 0,01 ✗ | 1 su 7 | c |
| **G** | Momentum fra monete | 2023 | +8,6% ✓ | 22,8% ✓ | +3,9% ✗ | −0,16 ✓ | 3 su 5 ✗ | +2,5% ✓ | 2,59 ✓ | 5 su 7 | c |
| **H** | Cash and carry | 2024 | +3,2% ✗ | 8,5% ✓ | +3,0% ✗ | 0,25 ✓ | 0 su 3 ✗ | +1,8% ✓ | 2,51 ✓ | 4 su 7 | c |
| **I** | Funding della stessa moneta, due piattaforme | 2024-03 | +1,1% ✗ | 1,2% ✓ | −2,3% ✗ | 0,02 ✓ | 0 su 3 ✗ | +0,7% ✓ | 2,46 ✓ | 4 su 7 | c |
| **J** | Coppie di monete | 2023 | −11,3% ✗ | 42,0% ✗ | −12,3% ✗ | −0,14 ✓ | 0 su 3 ✗ | −12,3% ✗ | −1,81 ✗ | 1 su 7 | c |
| **K** | Rientro lento fra monete | 2023 | −15,7% ✗ | 69,8% ✗ | −18,2% ✗ | 0,11 ✓ | 0 su 4 ✗ | −14,6% ✗ | −1,13 ✗ | 1 su 7 | c |
| **L** | Rientro in 15 minuti | 2024 | −100,0% ✗ | 100,0% ✗ | — | −0,15 ✓ | 0 su 4 ✗ | −100,0% ✗ | −11,31 ✗ | 1 su 7 | b |
| **M** | Rientro nelle fasi laterali | 2024 | −10,3% ✗ | 52,4% ✗ | −11,1% ✗ | −0,36 ✓ | 0 su 4 ✗ | −13,3% ✗ | −1,23 ✗ | 1 su 7 | a |
| **N** | Comprare i minimi | 2022-02 | −12,2% ✗ | 61,8% ✗ | −15,8% ✗ | −0,30 ✓ | 1 su 4 ✗ | −21,1% ✗ | 0,54 ✗ | 1 su 7 | b |
| **O** | Giorno contro notte | 2026 | −56,4% ✗ | 65,0% ✗ | −73,2% ✗ | −0,11 ✓ | 0 su 2 ✗ | −5,6% ✗ | 1,62 ✗ | 1 su 7 | b |
| **P** | DCA in discesa | 2024 | +12,0% ✓ | 32,6% ✗ | +11,1% ✓ | −0,05 ✓ | 2 su 4 ✗ | +2,9% ✓ | 3,13 ✓ | 5 su 7 | c |
| **Q** | Ribilanciamento di un paniere | 2024 | +5,4% ✗ | 78,8% ✗ | +5,2% ✓ | 0,18 ✓ | 1 su 3 ✗ | −39,4% ✗ | 2,47 ✓ | 3 su 7 | c |
| **R** | Funding e open interest per prevedere BTC | 2024 | −21,5% ✗ | 89,8% ✗ | −33,4% ✗ | −0,31 ✓ | 0 su 4 ✗ | −55,9% ✗ | −1,77 ✗ | 1 su 7 | c |
| **S** | Rimbalzo dopo le liquidazioni | 2024 | +0,6% ✗ | 17,2% ✓ | −0,4% ✗ | −0,07 ✓ | 2 su 4 ✗ | −6,9% ✗ | 1,06 ✗ | 2 su 7 | b |
| **T** | Flussi degli ETF | 2024-01 | +33,8% ✓ | 40,5% ✗ | +29,0% ✓ | 0,43 ✗ | 1 su 3 ✗ | — | 1,48 ✗ | 2 su 7 | b |
| **U** | Stablecoin | 2024 | +12,2% ✓ | 86,4% ✗ | +11,8% ✓ | 0,09 ✓ | 1 su 3 ✗ | −36,8% ✗ | 0,02 ✗ | 3 su 7 | b |
| **V** | Vendere volatilità | 2024-02 | +11,0% ✓ | 7,6% ✓ | +4,9% ✗ | −0,53 ✓ | 2 su 2 ✓ | — | 1,98 ✗ | 4 su 7 | c |
| **W** | MVRV | 2024 | +11,8% ✓ | 47,0% ✗ | +10,5% ✓ | 0,20 ✓ | 2 su 3 ✓ | +13,7% ✓ | 3,17 ✓ | 6 su 7 | b |
| **X** | Short prima degli sblocchi | 2025 | +38,0% ✓ | 52,7% ✗ | +36,6% ✓ | 0,01 ✓ | 5 su 5 ✓ | +24,5% ✓ | 1,07 ✗ | 5 su 7 | c |
| **Y** | Machine learning sui prezzi | 2026 | −32,8% ✗ | 92,9% ✗ | −22,8% ✗ | 0,09 ✓ | 1 su 4 ✗ | −55,4% ✗ | −2,40 ✗ | 1 su 7 | c |
| **Z** | Segnali proposti da un LLM | 2026 | +12,6% ✓ | 41,9% ✗ | +9,9% ✓ | −0,05 ✓ | 2 su 4 ✗ | −6,8% ✗ | 0,48 ✗ | 3 su 7 | c |

- **Conta dal:** il primo periodo che la fonte non ha visto, oppure il 2024. Lì si misurano le condizioni 1, 3 e 5.
- **Vicine buone:** la stessa idea con un parametro cambiato; sono buone quelle sopra il 5,2% annuo.
- **Senza le tre migliori:** le tre monete, o i tre anni se le monete sono tre o meno.
- **Trattino:** non si può misurare. T e V hanno tre anni in tutto, L azzera il conto.
- **Serve:** a si scrive già con i blocchi di oggi; b manca un dato o un indicatore; c va cambiato il motore.

Dove la perdita massima è sotto il 12% ho guardato anche il doppio del capitale: H rende il 6,5% annuo, I il 2,3%, V il
22,3%. Quello di V però scende al 10,3% con i prezzi veri delle opzioni fino a dicembre 2026, e la perdita massima sale al
24,3%.

### Le cinque che sembravano buone
I controlli di questa parte li ho decisi **dopo** aver visto i risultati. Servono a capire se vale la pena tornarci, non a
cambiare il verdetto.

- **W. MVRV (6 su 7).** Tiene BTC quando l'MVRV, cioè il prezzo di mercato diviso il prezzo medio pagato, supera la sua media
  di 200 giorni. Manca una condizione sola, ma di molto: la perdita massima è del 47%. Per portarla al 25% va usata metà del
  capitale, e allora rende il 6,9% annuo. Nel 91% dei giorni sta dalla stessa parte di una regola più semplice, BTC sopra la
  sua media di 200 giorni. È una scommessa sul rialzo, non qualcosa che rende in fasi diverse.
- **P. DCA (5 su 7).** Compra, ricompra fino a otto volte mentre il prezzo scende e vende tutto al 2% sopra il prezzo medio.
  Su BTC, ETH e SOL guadagna nei rialzi, nei laterali e nei ribassi. Tre cose la tradiscono:
  - con gradini tutti uguali, dell'1 o del 2%, rende circa il 2% annuo;
  - BTC, ETH e SOL le scelgo oggi, sapendo com'è andata. Con le dieci monete più scambiate di ogni gennaio rende lo 0,8%
    annuo dal 2021 e −7,2% dal 2024, con una perdita massima del 48%;
  - ogni stop costa circa un terzo del capitale messo su quella moneta, cioè quanto incassano 400 cicli normali. Nel 2022
    LUNA da sola ne avrebbe fatti scattare 11.
- **G. Momentum fra monete (5 su 7).** Long le monete salite di più in tre settimane, short quelle salite di meno. Con i
  costi doppi scende al 3,9%, e le vicine vanno da −10 a +41%: il risultato dipende troppo dai dettagli. Con i prezzi, i
  volumi e il funding di Hyperliquid, dal 2024, rende il 4,7% con una perdita massima del 29%.
- **X. Short prima degli sblocchi (5 su 7).** Con il calendario di oggi l'effetto è forte: dal 2025, nei 30 giorni prima
  dello sblocco, quelle monete scendono di 8,6 punti più di altre della stessa età. Ma non si riesce a incassarlo:
  - nel 2021 due short senza stop, ALPHA e AVAX, si sono mangiati metà del conto. Uno stop però si può mettere, e l'app lo
    chiede sempre: al 50%, con il calendario di oggi, le condizioni superate salgono a 6 su 7;
  - è il calendario che non regge, perché DefiLlama riscrive quelli passati. Con le copie salvate da Internet Archive il
    rendimento da maggio 2023 scende dal 30 al 14% annuo, con lo stop dal 16 al 7%, e le condizioni superate sono 4 su 7;
  - su Hyperliquid, sempre con il calendario di allora, dal 2025 restano fra 8 e 29 short in due anni e dal 2 al 4% annuo.
- **V. Vendere opzioni su BTC (4 su 7).** È la più indipendente di tutte: nelle settimane in cui i bot che hai già perdono,
  lei tende a guadagnare. Un quarto del rischio a lei porterebbe lo Sharpe dell'insieme da 0,74 a 1,23. Però:
  - il prezzo che ho usato, l'indice di volatilità, è più caro del vero. Le opzioni scambiate davvero su Deribit, da novembre
    2024, stanno 2 punti sotto. A quei prezzi rende il 7,5% annuo invece dell'11,0%, e il 5,4% contando anche novembre e
    dicembre 2026 (il 2,2% con i costi doppi);
  - il guadagno si è assottigliato: 27% nel 2021, 31% nel 2022, 4,8% annuo dal 2023;
  - serve una piattaforma di opzioni. Su Deribit l'ordine più piccolo è 0,01 BTC, circa 480 dollari.

### Cosa insegnano le altre sedici
- **Il rientro verso la media perde a ogni velocità:** in un quarto d'ora (L), in qualche giorno (M e N), in due mesi (K),
  fra coppie di monete (J).
- **I guadagni tranquilli si sono consumati.** Il cash and carry (H) rendeva fra il 7 e il 9% fino al 2024, tranne il 2022, e
  lo 0,8% nel 2026. La stessa moneta fra Hyperliquid e Binance (I) il 4,0% nel 2024 e −0,9% nel 2026. È lo stesso dubbio che
  ho su A.
- **Le fonti più brillanti sono cadute peggio.** F dichiara uno Sharpe di 2,41; scegliendo i parametri sul mese prima, negli
  stessi anni, a me esce 0,29. O ha reso il 101,9% nel 2025, l'ultimo anno della fonte, e −55,5% nel 2026. Z, che per la
  fonte rende il 44,55%, ha fatto il 12,6% nel 2026 dopo due anni senza guadagno.
- **Prevedere BTC non è riuscito a nessuno:** non a funding e open interest (R), non agli alberi sui prezzi (Y), non alle
  stablecoin (U, scesa dell'86%). I flussi degli ETF (T) hanno reso bene, ma guardando una seduta invece di cinque il
  guadagno sparisce. Comprare dopo le liquidazioni (S) rende meno che comprare dopo un calo qualsiasi.
- **Comprare un paniere resta comprare il mercato** (Q). Pareggiarlo ogni settimana, dal 2024, ha reso il 5,4% annuo contro
  l'1,0% delle stesse cinque monete mai toccate, in tutti e due i casi con una discesa del 70%.

### Secondo giro, per anno e per fase di mercato
Rendimento netto, fra parentesi la perdita massima. Le fasi sono contate dal 2021.

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 | Rialzo | Laterale | Ribasso |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **F** | — | −4,0% (−36%) | −33,6% (−39%) | +44,4% (−33%) | +18,6% (−22%) | −28,2% (−35%) | −14,2% (−23%) | −22,2% (−68%) | +66,3% (−20%) | −4,1% (−39%) |
| **G** | +61,4% (−21%) | +79,8% (−23%) | +9,9% (−18%) | +9,1% (−18%) | +2,0% (−20%) | +40,5% (−17%) | −11,1% (−20%) | +40,0% (−28%) | +3,4% (−20%) | +0,4% (−21%) |
| **H** | +7,9% (0%) | +7,2% (−8%) | −2,4% (−3%) | +8,9% (−2%) | +7,0% (0%) | +1,7% (0%) | +0,8% (0%) | +8,4% (−3%) | +1,8% (−8%) | −1,1% (−4%) |
| **I** | — | — | — | — | +4,0% (0%) | +0,2% (−1%) | −0,9% (−1%) | +2,8% (0%) | −0,7% (0%) | −0,4% (−1%) |
| **J** | — | — | — | −27,9% (−31%) | +0,6% (−8%) | −5,5% (−7%) | −9,4% (−14%) | −11,6% (−29%) | −15,2% (−12%) | −8,6% (−18%) |
| **K** | −44,0% (−44%) | +2,6% (−29%) | +25,0% (−12%) | −31,8% (−43%) | +3,8% (−18%) | −22,7% (−25%) | −7,4% (−29%) | −19,0% (−62%) | −3,7% (−26%) | +9,9% (−22%) |
| **L** | −97,4% (−97%) | −99,4% (−99%) | −99,4% (−99%) | −98,6% (−99%) | −98,8% (−99%) | −100,0% (−100%) | −100,0% (−100%) | −99,9% (−100%) | −100,0% (−100%) | −100,0% (−100%) |
| **M** | −7,5% (−24%) | +3,1% (−25%) | −7,9% (−9%) | −10,6% (−13%) | +5,2% (−4%) | −14,4% (−18%) | −19,6% (−20%) | −0,1% (0%) | −43,7% (−52%) | −0,2% (0%) |
| **N** | +50,4% (−10%) | +77,6% (−22%) | −37,4% (−47%) | −7,3% (−15%) | +10,0% (−19%) | +5,0% (−15%) | −36,1% (−43%) | +5,4% (−30%) | −4,8% (−38%) | −15,6% (−47%) |
| **O** | +39,1% (−52%) | +48,6% (−44%) | −10,9% (−48%) | +45,1% (−35%) | +45,0% (−30%) | +101,9% (−23%) | −55,5% (−64%) | +25,3% (−40%) | +38,5% (−31%) | −0,4% (−46%) |
| **P** | +32,5% (−23%) | +129,7% (−21%) | −16,4% (−32%) | +54,2% (−8%) | +38,2% (−7%) | +28,2% (−9%) | −21,0% (−31%) | +33,8% (−22%) | +27,1% (−24%) | +18,3% (−32%) |
| **Q** | +34,5% (−24%) | +1.166,5% (−54%) | −70,3% (−71%) | +187,1% (−28%) | +139,4% (−27%) | −4,3% (−43%) | −49,0% (−59%) | +119,8% (−61%) | +130,9% (−33%) | −17,9% (−69%) |
| **R** | — | 0,0% (0%) | −56,1% (−59%) | −50,8% (−61%) | −3,0% (−48%) | +23,3% (−25%) | −59,4% (−60%) | −27,3% (−57%) | +6,8% (−33%) | −51,1% (−78%) |
| **S** | −1,1% (−2%) | +17,5% (−4%) | −13,1% (−15%) | +23,4% (−5%) | +10,8% (−8%) | −3,4% (−5%) | −4,9% (−5%) | +15,3% (−7%) | +4,1% (−6%) | −8,4% (−20%) |
| **T** | — | — | — | — | +66,4% (−39%) | −15,2% (−32%) | +66,2% (−20%) | +0,3% (−41%) | +294,8% (−21%) | +34,2% (−29%) |
| **U** | — | −50,2% (−70%) | −42,5% (−49%) | +47,7% (−27%) | +38,9% (−29%) | −11,8% (−25%) | +15,0% (−12%) | −12,2% (−79%) | +36,3% (−15%) | −16,2% (−43%) |
| **V** | — | — | — | — | +7,8% (−8%) | +15,1% (−7%) | +7,2% (−7%) | +9,7% (−8%) | +1,7% (−5%) | +16,5% (−5%) |
| **W** | +178,9% (−26%) | +65,7% (−27%) | 0,0% (0%) | +94,5% (−19%) | +74,7% (−23%) | −13,6% (−24%) | −7,8% (−19%) | +48,7% (−37%) | +61,2% (−8%) | −2,0% (−4%) |
| **X** | +3,8% (−1%) | −48,7% (−52%) | +3,4% (−2%) | +7,3% (−6%) | +33,7% (−13%) | +53,9% (−19%) | +22,7% (−10%) | +4,0% (−52%) | +10,0% (−14%) | +7,8% (−10%) |
| **Y** | — | −41,5% (−49%) | −72,1% (−73%) | +15,3% (−25%) | −17,1% (−42%) | −23,8% (−36%) | −32,1% (−41%) | −29,8% (−62%) | −33,3% (−41%) | −42,5% (−82%) |
| **Z** | −28,7% (−35%) | +10,8% (−33%) | +19,5% (−14%) | +11,4% (−19%) | −6,0% (−23%) | 0,0% (−18%) | +12,3% (−18%) | −12,9% (−55%) | +43,0% (−10%) | +27,3% (−14%) |

V qui è al prezzo dell'indice di volatilità, più caro del vero. Le fasi sono riportate a un anno. Dal 2024 i giorni laterali
sono solo 147, perciò le colonne «Laterale» di I, T e V dicono poco. O nel 2026, l'anno che la fonte non ha visto,
restituisce tutto il guadagno del 2025.

La stessa tabella con i **costi raddoppiati** (J e Y scelgono i parametri anche in base ai costi: per questo in qualche anno
fanno meglio):

| | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 | Rialzo | Laterale | Ribasso |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **F** | — | −8,1% | −37,3% | +41,3% | +12,7% | −31,6% | −17,9% | −26,3% | +65,3% | −8,6% |
| **G** | +57,2% | +72,1% | +5,6% | +4,6% | −2,6% | +34,7% | −15,1% | +34,1% | −1,2% | −3,9% |
| **H** | +7,6% | +6,8% | −2,6% | +8,7% | +6,8% | +1,6% | +0,7% | +8,2% | +1,5% | −1,2% |
| **I** | — | — | — | — | +1,0% | −4,0% | −3,4% | −1,4% | −4,1% | −2,8% |
| **J** | — | — | — | −31,4% | +0,2% | −4,9% | −9,1% | −11,8% | −18,8% | −9,8% |
| **K** | −45,0% | −0,4% | +21,6% | −33,7% | +0,6% | −24,8% | −10,5% | −21,3% | −6,7% | +6,5% |
| **L** | — | — | — | — | — | — | — | — | — | — |
| **M** | −8,1% | +1,6% | −8,0% | −12,0% | +4,4% | −15,4% | −20,3% | −0,2% | −47,2% | −0,3% |
| **N** | +46,3% | +70,2% | −39,8% | −10,6% | +5,9% | +0,5% | −39,2% | +1,0% | −8,5% | −19,1% |
| **O** | −11,5% | −10,2% | −45,1% | −9,9% | −12,0% | +26,3% | −72,3% | −23,9% | −11,9% | −38,5% |
| **P** | +30,5% | +121,6% | −17,5% | +52,6% | +36,8% | +27,1% | −21,3% | +31,7% | +24,9% | +17,2% |
| **Q** | +34,2% | +1.162,0% | −70,4% | +186,6% | +139,0% | −4,4% | −49,0% | +119,3% | +130,5% | −18,0% |
| **R** | — | 0,0% | −58,5% | −58,4% | −19,2% | +3,6% | −64,4% | −37,1% | −8,6% | −56,4% |
| **S** | −1,3% | +15,7% | −15,5% | +20,4% | +8,8% | −4,2% | −5,2% | +13,4% | +2,4% | −9,8% |
| **T** | — | — | — | — | +60,6% | −18,0% | +60,0% | −3,6% | +289,1% | +28,7% |
| **U** | — | −50,3% | −42,8% | +46,7% | +38,6% | −12,1% | +14,5% | −12,6% | +35,7% | −16,5% |
| **V** | — | — | — | — | +2,0% | +8,8% | +2,6% | +3,6% | −3,5% | +10,2% |
| **W** | +177,8% | +64,7% | 0,0% | +94,1% | +73,3% | −15,3% | −8,4% | +47,2% | +59,1% | −2,2% |
| **X** | +3,7% | −48,9% | +3,2% | +6,9% | +32,7% | +51,7% | +22,1% | +3,2% | +9,4% | +7,3% |
| **Y** | — | +3,5% | −64,1% | +11,1% | +55,6% | −21,3% | −22,3% | −25,0% | +5,8% | −9,3% |
| **Z** | −29,5% | +8,3% | +17,5% | +9,4% | −7,8% | −1,9% | +9,6% | −14,7% | +40,0% | +24,8% |

**Ordini · costi · funding** incassato (+) o pagato (−), all'anno e in percentuale del capitale:

| | Tutto il periodo | Rialzo | Laterale | Ribasso |
|---|---:|---:|---:|---:|
| **F** | 1.159 · 5,0% · −0,5% | 1.182 · 5,1% · −10,1% | 1.082 · 4,6% · +2,2% | 1.159 · 5,0% · +11,0% |
| **G** | 1.379 · 4,3% · +2,7% | 1.394 · 4,3% · +2,1% | 1.434 · 4,6% · +3,0% | 1.403 · 4,3% · +2,7% |
| **H** | 72 · 0,2% · +5,1% | 77 · 0,2% · +9,2% | 79 · 0,4% · +3,8% | 68 · 0,1% · −0,9% |
| **I** | 1.043 · 3,4% · +4,5% | 1.281 · 4,2% · +6,7% | 1.008 · 3,5% · +3,1% | 724 · 2,4% · +2,0% |
| **J** | 4.894 · 4,1% · −0,1% | 4.860 · 4,1% · +0,1% | 4.356 · 3,7% · −0,7% | 5.239 · 4,4% · −0,1% |
| **K** | 1.281 · 2,9% · −4,6% | 1.283 · 2,8% · −3,2% | 1.321 · 3,2% · −4,5% | 1.330 · 3,1% · −6,6% |
| **L** | 14.992 · 377,3% · +0,1% | 16.527 · 420,0% · +0,1% | 16.975 · 435,2% · +0,1% | 12.950 · 323,3% · 0,0% |
| **M** | 41 · 1,0% · +0,2% | 4 · 0,1% · 0,0% | 264 · 6,4% · +1,2% | 7 · 0,2% · 0,0% |
| **N** | 62 · 4,0% · −0,8% | 64 · 4,2% · −1,4% | 61 · 4,0% · −1,0% | 65 · 4,2% · −0,2% |
| **O** | 748 · 48,7% · −2,0% | 766 · 49,8% · −2,9% | 696 · 45,3% · −1,9% | 742 · 48,2% · −0,1% |
| **P** | 2.286 · 1,4% · −1,0% | 2.683 · 1,6% · −2,3% | 2.811 · 1,8% · −1,3% | 1.482 · 1,0% · +0,9% |
| **Q** | 261 · 0,2% · 0,0% | 259 · 0,2% · 0,0% | 263 · 0,2% · 0,0% | 262 · 0,1% · 0,0% |
| **R** | 102 · 13,3% · −1,0% | 110 · 14,4% · −0,3% | 120 · 15,5% · −1,0% | 87 · 11,3% · −1,9% |
| **S** | 64 · 1,6% · 0,0% | 71 · 1,7% · −0,4% | 68 · 1,7% · −0,1% | 60 · 1,5% · +0,5% |
| **T** | 29 · 3,7% · −2,9% | 30 · 3,9% · −5,6% | 12 · 1,6% · −2,3% | 33 · 4,2% · +0,9% |
| **U** | 6 · 0,4% · −7,8% | 7 · 0,4% · −15,0% | 6 · 0,4% · −2,1% | 5 · 0,3% · −0,6% |
| **V** | 1.095 · 5,7% · −2,2% | 1.095 · 5,8% · −3,8% | 1.095 · 5,3% · −1,6% | 1.095 · 5,6% · +0,1% |
| **W** | 7 · 0,6% · 0,0% | 12 · 1,0% · 0,0% | 16 · 1,3% · 0,0% | 2 · 0,2% · 0,0% |
| **X** | 141 · 0,5% · −2,9% | 188 · 0,7% · −1,5% | 156 · 0,6% · −5,0% | 124 · 0,4% · −5,0% |
| **Y** | 532 · 34,5% · −4,7% | 424 · 27,5% · −7,5% | 724 · 46,9% · −4,3% | 588 · 38,1% · −1,6% |
| **Z** | 3.513 · 2,1% · +0,6% | 3.938 · 2,1% · −1,2% | 3.603 · 2,2% · +3,6% | 3.453 · 2,0% · +1,8% |

### Il secondo giro accanto alle strategie che ci sono già
Come nel primo giro: un quarto del rischio all'idea nuova, il resto agli otto bot, tutto alla stessa oscillazione. Prima e
dopo l'aggiunta, sugli anni che ogni idea ha:

| | Correlazione | Sharpe | Perdita massima |
|---|---:|---:|---:|
| **F** | 0,46 | 0,74 → 0,64 | 10,9% → 10,2% |
| **G** | −0,16 | 0,74 → 0,95 | 10,9% → 10,0% |
| **H** | 0,25 | 0,74 → 0,92 | 10,9% → 10,3% |
| **I** | 0,02 | 0,53 → 1,04 | 9,8% → 11,0% |
| **J** | −0,14 | 0,75 → 0,40 | 10,3% → 10,9% |
| **K** | 0,11 | 0,74 → 0,65 | 10,9% → 11,0% |
| **L** | −0,15 | 0,74 → −0,87 | 10,9% → 44,8% |
| **M** | −0,36 | 0,74 → 0,60 | 10,9% → 11,3% |
| **N** | −0,30 | 0,74 → 0,80 | 10,9% → 9,9% |
| **O** | −0,11 | 0,74 → 0,95 | 10,9% → 11,5% |
| **P** | −0,05 | 0,74 → 1,10 | 10,9% → 8,3% |
| **Q** | 0,18 | 0,74 → 1,01 | 10,9% → 9,6% |
| **R** | −0,31 | 0,74 → 0,59 | 10,8% → 11,7% |
| **S** | −0,07 | 0,74 → 0,86 | 10,9% → 11,1% |
| **T** | 0,43 | 0,71 → 0,86 | 9,8% → 8,3% |
| **U** | 0,09 | 0,74 → 0,70 | 10,9% → 9,6% |
| **V** | −0,53 | 0,64 → 1,24 | 9,7% → 8,0% |
| **W** | 0,20 | 0,74 → 0,94 | 10,9% → 10,2% |
| **X** | 0,01 | 0,74 → 0,83 | 10,9% → 13,8% |
| **Y** | 0,09 | 0,74 → 0,42 | 10,9% → 11,4% |
| **Z** | −0,05 | 0,74 → 0,85 | 10,9% → 9,8% |

- **V e P migliorano di più l'insieme,** ma con i dubbi scritti sopra: V con i prezzi veri porta lo Sharpe a 1,23, P vale
  solo per tre monete scelte oggi.
- **Metterle tutte insieme non risolve niente.** Le 26 idee con lo stesso rischio, senza sceglierne nessuna, dal 2021 rendono
  l'1,2% annuo: Sharpe 0,17 e perdita massima del 27%. Prendendo solo A, P, G e W lo Sharpe sarebbe 1,73, ma è un numero
  falso: le ho scelte guardando i risultati.

### Quanto ci si può fidare dei simulatori del secondo giro
- Usano lo stesso conto del primo giro, già confrontato con il motore vero. Dieci percorsi di prezzo fatti a mano danno il
  risultato atteso.
- Il DCA riscritto in Python dà gli stessi cicli e gli stessi stop. Il rientro nelle fasi laterali, riscritto a parte, dà gli
  stessi anni: 139 operazioni, in perdita sia i long sia gli short.
- Le coppie somigliano alla fonte negli stessi periodi: −27,9% contro −24,6% nel 2023, −6,5% contro −8,7% fra agosto 2025 e
  febbraio 2026.
- Il machine learning ritrova un segnale nascosto in dati finti e non trova niente nel rumore.
- In F, scegliendo i parametri sul mese stesso, cioè barando, lo Sharpe sale a 6,8: basta poco futuro per falsare tutto.
- Dati: archivio di Binance (prezzi, funding, open interest), [DefiLlama](https://defillama.com) (stablecoin e sblocchi),
  [Coin Metrics](https://coinmetrics.io) (MVRV), [TFTC](https://www.tftc.io/bitcoin-etf-flows) (flussi degli ETF),
  [vrp_audit](https://github.com/allprojam/vrp_audit) e
  [CryptoDataDownload](https://www.cryptodatadownload.com/data/deribit/) (indice di volatilità),
  [Deribit](https://docs.deribit.com) (opzioni scambiate), [Internet Archive](https://web.archive.org) (vecchi calendari
  degli sblocchi).

## Quante prove ho fatto in tutto
138 versioni dichiarate prima, 43 nel primo giro e 95 nel secondo, su 26 idee. Altre 140 circa aggiunte dopo come controlli.

Il risultato di A sul periodo intero (t 2,99) uscirebbe per caso circa 1 volta su 360 in una prova sola, 1 su 14 contando le
26 idee, 1 su 3 contando tutte le versioni dichiarate (stima severa: si somigliano molto). Dal 2024 in poi, da solo, l'8%
delle volte. Le ricerche 06–08 avevano già provato molte altre idee sugli stessi dati di BTC, ETH e SOL.

## Limiti e cosa non ho verificato
- **Dal 2024 il guadagno di A non è separabile con sicurezza dal caso** (t fra 1,3 e 1,7).
- **I costi sono ipotesi.** Non esistono book storici gratuiti: ho usato 8,5 punti base per lato sulle monete. Il
  2026-12-23, sulle prime trenta di Hyperliquid, commissione e metà dello spread fanno circa 5–7,5; nei giorni di panico di
  più. Il 2026-12-24, sui book veri, le 14 posizioni della prova con 1.000 USDC di capitale sono
  costate 5,6 punti base.
- **Lo stop simulato** scatta sul prezzo del giorno e si chiude l'1% peggio del livello. In un'esplosione vera può andare
  molto peggio.
- **Alcune serie sono la versione di oggi.** MVRV, stablecoin e flussi degli ETF possono essere stati corretti dopo: chi li
  avesse usati a quel tempo avrebbe visto numeri un po' diversi. Per gli sblocchi l'ho misurato, e cambia molto.
- **I prezzi veri delle opzioni** li ho solo da novembre 2024. Prima uso lo stesso scarto dall'indice. Non ho verificato se
  Deribit accetta chi risiede in Italia.
- **Gli LLM che decidono gli ordini** non sono provati: sul passato non si può.
- **Le nostre tre strategie partono avvantaggiate** nel confronto: sono state scelte su questi stessi anni.
- **Alcune fonti non si sono aperte** (SSRN e altri siti rifiutano le letture automatiche): sono quelle segnate *solo
  riassunto*.
- **Fuori dai conti:** tasse, blocco o perdita della piattaforma, sganciamento di USDC. Il capitale fermo non rende niente.
- **Lo spike è fuori dai test e dal linter del repository,** come tutti i prototipi. Il codice della prova no.

## Scostamenti dalle regole scritte prima

**Primo giro**
- Nell'archivio di Binance mancavano 5 giorni (2022-02-26/28 e 2022-04-01/02) per circa 49 monete: li ho presi dall'API.
- Due sigle passate a un altro token (LIT e PUMP) contano come monete nuove dal giorno del cambio.
- SPY e QQQ si fermano al 2026-12-21: alla fonte manca la seduta del 22.
- Aggiunti dopo aver visto i risultati, solo come controlli: stop per moneta, ordine minimo, 40% per lato, i singoli giorni
  della settimana, le classifiche a caso, la divisione fra prezzi e funding, tutte le prove di A su Hyperliquid, lo stop di
  D su Hyperliquid, la griglia su candele da un minuto. Il verdetto usa solo le versioni dichiarate prima.
- Il funding di Hyperliquid fino al 2026-04-03 viene dal suo file di statistiche giornaliero (identico all'API sui 103 giorni
  confrontati), dopo dall'API ora per ora. Resta sconosciuto per 2 posizioni su 2.108.

**Secondo giro,** scelte fatte scrivendo il codice, prima dei risultati, dove la regola non bastava:
- **H:** lo short è liquidato quando il margine scende sotto il 3% della posizione; si chiudono tutte e due le gambe fino al
  mese dopo. A SOL è successo 7 volte fra il 2021 e il 2023.
- **I:** stesso volume minimo di A. Senza, rende il 7,5% annuo, ma su monete dove i nostri costi non sono realistici.
- **J:** funding del giorno diviso per ora; niente stop di emergenza al 35% né limite al 20% del conto, che la fonte ha; in
  10 casi mancano le candele orarie di una moneta scelta.
- **L:** nella vicina sullo scarto dal mercato, lo scarto di ogni moneta è confrontato con la sua media di 30 giorni.
- **Q e W:** dal 2020 usano i prezzi dei perp, senza funding, al posto di quelli a pronti.
- **R:** opera da ottobre 2021: l'open interest comincia nel 2020 e serve un anno per allenare il modello.
- **V:** commissione dello 0,03% su ogni opzione, una sola volatilità per tutti i prezzi di esercizio.
- **X:** una posizione per moneta alla volta; esclusi il primo sblocco, i token bruciati o fuori circolazione e le
  migrazioni.
- **Y:** una finestra per ognuno dei dieci indicatori, scelta sui dati di allenamento.
- **Condizione 6:** con tre monete o meno è misurata su tutto il periodo, non solo sulla parte che conta.

**Secondo giro,** controlli aggiunti dopo aver visto i risultati: DCA su altre monete, momentum su Hyperliquid, calendari di
allora e stop per X, prezzi veri e storia dal 2021 per V, confronto fra W e la media del prezzo, tutte le idee insieme. Il
verdetto usa solo le versioni dichiarate prima.

## Regole fissate prima dei risultati

Scritte il 2026-12-23 alle 22:45, prima di scaricare i dati e di lanciare qualsiasi prova. Da qui in poi non si cambiano:
ogni scostamento va dichiarato a parte.

### Convenzioni comuni
- Dati fino al 2026-12-22. Giorni e candele in UTC (per gli indici azionari, la seduta di New York).
- Decisione alla chiusura della candela, esecuzione al prezzo di apertura della successiva.
- Costi per lato: 6,5 punti base su BTC ed ETH, 8,5 sulle altre monete (13 e 17 fra apertura e chiusura), 15 sulle monete
  appena quotate, 1,5 sui perp degli indici. Ordini limite: 1,5 (commissione maker). Più il funding vero, o quello dichiarato.
- Prova con i costi raddoppiati: raddoppiano commissioni e scarto di prezzo, non il funding.
- Fasi di mercato: la regola dell'app (ADR 0034) su BTC, nota alla chiusura del giorno prima.
- Il capitale fermo non rende niente.
- La versione **principale** decide. Le **vicine** servono solo a capire se il risultato è stabile: non si sceglie la migliore.

### Le cinque candidate

**A. Funding fra monete, settimanale** (long le monete con il funding più basso, short quelle con il più alto)
- Fonte: Delphic Alpha (26 ottobre 2026) e Vine (16 giugno 2026). L'idea è pubblica da fine 2023 (Fan e altri, SSRN 4666425).
- Mercati: perp USDT di Binance, compresi quelli tolti dal listino; niente stablecoin, oro, indici, azioni. Ogni lunedì alle
  00:00: almeno 60 giorni di storia, volume mediano a 30 giorni di almeno 5 milioni di dollari, le prime 32 per volume.
- Segnale: funding medio degli ultimi 7 giorni. Long il terzo più basso, short il terzo più alto.
- Pesi: 1 / volatilità a 30 giorni, 50% del capitale long e 50% short. Ribilanciamento ogni lunedì.
- Dopo la pubblicazione: dal 2024-01-01.
- Vicine (8): 3 e 14 giorni di funding; ribilanciamento ogni giorno; quinti invece di terzi; 20 e 50 monete; pesi uguali;
  media degli altri sei giorni della settimana.

**B. Trend giornaliero su un paniere** (Zarattini, Pagani, Barbon, prima versione 4 aprile 2025)
- Regole della fonte: per n in 5, 10, 20, 30, 60, 90, 150, 250, 360 giorni si entra long quando la chiusura è la più alta
  degli ultimi n giorni; stop mobile = il più alto fra lo stop precedente e il punto medio fra massimo e minimo delle
  chiusure a n giorni; si esce sotto lo stop. Peso = min(25% / volatilità annua a 90 giorni, 200%). La posizione è la media
  dei nove modelli; per la sola volatilità si ribilancia oltre il 20% di differenza.
- Paniere: ogni mese, perp USDT di Binance quotati da almeno 365 giorni, volume mediano a 30 giorni di almeno 2 milioni,
  le prime 20 per volume, 1/20 del capitale ciascuna.
- Principale: solo long, come la fonte. Dopo la pubblicazione: dal 2025-04-04.
- Vicine (6): long e short (appendice della fonte); 10 e 30 monete; solo n fino a 60; solo n da 60 in su; volatilità a 30 giorni.
- A parte, le stesse regole su BTC, ETH e SOL da soli.

**C. Rimbalzo di un giorno sugli indici azionari** (Internal Bar Strength; Pagonidis 2013, verificato da Quantpedia il 21–22
dicembre 2026)
- IBS = (chiusura − minimo) / (massimo − minimo) della seduta di New York. Se è sotto 0,10 si compra alla chiusura e si
  vende alla chiusura dopo. Solo long.
- Mercati: S&P 500 e Nasdaq 100, che su Hyperliquid sono i perp `xyz:SP500` e `xyz:XYZ100`. Storia: SPY e QQQ.
- Costi: 1,5 punti base per lato più un funding fisso del 5,5% annuo sui giorni di calendario tenuti; nella prova dura il
  doppio di entrambi.
- Principale: media dei due mercati, posizione pari a 2 volte il capitale; riportate anche 1 e 3 volte.
- Dopo la pubblicazione: dal 2013-05-13.
- Vicine (4): soglia 0,05, 0,15 e 0,20; solo sopra la media a 200 giorni.

**D. Short delle monete appena quotate, coperto con BTC** (Empirica, 8 novembre 2024; Bakhtiev, settembre 2026)
- Ogni nuovo perp USDT di Binance dal 2021, comprese le monete poi tolte: short alla prima chiusura giornaliera, long BTC per
  lo stesso valore, si chiude dopo 7 giorni.
- 5% del capitale per moneta, al massimo 10 insieme (le altre si saltano). Nessuno stop, come nella fonte.
- Dopo la pubblicazione: dal 2024-11-09.
- Vicine (5): 14 e 30 giorni; senza copertura; ingresso alla terza chiusura; con uno stop a +50%.
- Controllo sul mercato vero: tutti i perp quotati da Hyperliquid, con i suoi prezzi e il suo funding.

**E. Griglia di ordini limite nelle fasi laterali** (Chen, Chen, Jang, 13 giugno 2025)
- BTC, ETH e SOL, candele da 5 minuti. Attiva solo se la fase di quella moneta (ADR 0034) è laterale.
- Griglia neutrale: ordini di vendita sopra e di acquisto sotto il prezzo di partenza, passo 1%, 3 livelli per lato, ogni
  ordine 1/3 del capitale. Oltre l'ultimo livello più un passo si chiude tutto a mercato e la griglia riparte da lì.
- Un ordine limite è eseguito solo se il prezzo lo supera. Dentro la candela si suppone il percorso apertura, estremo più
  vicino, estremo opposto, chiusura.
- Dopo la pubblicazione: dal 2025-06-13.
- Vicine (12): le altre 11 combinazioni della fonte (passo 0,5, 1, 1,5, 2%; livelli 2, 3, 5) e la griglia senza filtro.

### Quando una candidata passa
Tutte e sei, sulla versione principale e tolti i costi:
1. dopo la pubblicazione rende almeno l'8% annuo, cioè circa il doppio di un deposito di USDC (3,6–5,2%);
2. la perdita massima su tutto il periodo resta sotto il 25%;
3. con i costi raddoppiati rende ancora più del 5,2% annuo dopo la pubblicazione;
4. la correlazione settimanale con l'insieme delle tre strategie attuali è sotto 0,3;
5. almeno due terzi delle vicine rendono più del 5,2% annuo dopo la pubblicazione;
6. resta positiva togliendo le tre monete (o i tre periodi, se il mercato è uno solo) che hanno reso di più.

Cinque su sei: in bilico, si decide spiegando quale manca. Meno: bocciata.

Confronti: BTC tenuto fermo, un deposito di USDC al 4,4% annuo (metà dell'intervallo), le tre strategie attuali con il motore
vero (rischio medio, 1.000 USDC, media semplice degli otto bot: Trend su BTC ed ETH, Breakout e Support & resistance su BTC,
ETH e SOL). «Migliora l'insieme» vuol dire: con un quarto del rischio alla nuova strategia, lo Sharpe dell'insieme sale e la
perdita massima non peggiora.

## Secondo giro: regole fissate prima dei risultati

Scritte il 2026-12-24 alle 11:25. L'utente ha chiesto di provare anche le idee che avevo scartato solo leggendo le fonti.
Quando scrivo ho scaricato i dati, ma non ho lanciato nessuna prova. Da qui in poi non si cambiano: ogni scostamento va
dichiarato a parte.

### Cosa vale per tutte
- Convenzioni, costi e fasi di mercato sono quelli del primo giro.
- **Periodo che conta:** dal giorno dopo gli ultimi dati usati dalla fonte, se sono almeno 11 mesi; altrimenti dal
  2024-01-01.
- **Per passare** servono le sei condizioni del primo giro più una settima: t di almeno 2 su tutto il periodo. Con 26 idee
  provate, qualcuna supera le altre sei per caso.
- **Capitale:** posizioni pari al 100% del capitale, salvo dove è scritto altro. Se la perdita massima resta sotto il 12% si
  guarda anche la versione con 2 volte il capitale, come per C.
- **«Senza le tre migliori»:** le tre monete; con tre monete o meno, i tre anni.
- «Come A» vuol dire: stesse 32 monete più scambiate, ogni lunedì, un terzo long e un terzo short, pesi 1 / volatilità, 50%
  del capitale per lato.

### Le prove
- **F. Trend con parametri riscelti ogni mese.** Candele da 6 ore. Long fra le 15 monete più scambiate, short fra quelle dal
  26° al 40° posto (la fonte usa la capitalizzazione, che non ho). Si entra se il rendimento delle ultime 4, 12 o 28 candele
  supera il 2, 5 o 10%; si esce con uno stop che segue il prezzo a 2, 2,5, 3 o 3,5 ATR(14). Ogni mese, per ogni moneta, si
  tengono i parametri con lo Sharpe migliore del mese prima, solo se è almeno 1,3 (long) o 1,7 (short). 70% del capitale ai
  long, 30% agli short. Conta dal 2025-01-01. Vicine: 50 e 50; scelta su tre mesi; parametri fissi (12 candele, 5%, 2,5
  ATR).
- **G. Momentum fra monete.** Come A, ma long il terzo salito di più negli ultimi 21 giorni e short il terzo salito di meno.
  Conta dal 2023-01-01. Vicine: 14 giorni; 28 giorni; pesi uguali; quinti; la regola di BATP 2026 (8 monete, medie mobili, 3
  contro 3, ogni giorno).
- **H. Cash and carry.** BTC, ETH e SOL: metà del capitale compra la moneta a pronti, l'altra metà fa da garanzia a uno short
  dello stesso valore. Si pareggia ogni mese; a pronti 8,5 punti base per lato. Conta dal 2024-01-01. Vicine: solo BTC; 67% a
  pronti e 33% di garanzia; aperta solo se il funding degli ultimi 7 giorni è positivo.
- **I. Funding della stessa moneta, Hyperliquid contro Binance.** Ogni lunedì le 10 monete con la differenza di funding a 7
  giorni più grande, se supera lo 0,17%; ogni gamba il 5% del capitale. Dal 2024-03. Vicine: 5 monete al 10%; soglia zero;
  soglia 0,34%.
- **J. Coppie di monete.** La versione con costi veri di Rigogiannis, con la regressione semplice al posto del filtro di
  Kalman e senza il filtro sulla blockchain. Ogni mese, fra le 40 monete più scambiate con almeno 1.000 giorni di storia:
  correlazione dei prezzi sopra 0,9 e dei rendimenti orari sopra 0,5 su 800 giorni, poi le 100 coppie che rientrano di più.
  Finestra di 7, 15, 30, 90 o 180 giorni, ingresso a 0,8–3 deviazioni, uscita a 0 o 0,5: i migliori dei 730 giorni prima.
  Stop al 20%, pausa di 120 ore, leva 2, un centesimo del capitale a coppia. Dal 2023; ogni mese è già fuori campione.
  Vicine: leva 1; 50 coppie; parametri fissi (30 giorni, 2, 0).
- **K. Rientro lento fra monete.** Come A, ma long il terzo salito di meno negli ultimi 63 giorni e short il terzo salito di
  più. Conta dal 2023-01-01. Vicine: 56 giorni; 70 giorni; ogni 28 giorni; pesi uguali.
- **L. Rientro in poche ore.** BTC, ETH e SOL a 15 minuti: dopo una candela fra il 10% più ampio degli ultimi 30 giorni,
  posizione contraria per la candela dopo. Conta dal 2024-01-01. Vicine: 4 candele; solo l'1% più ampio; costi da ordine
  limite (1,5 punti base, dando per eseguito ogni ordine); lo scarto di ogni moneta dal mercato, a un'ora (ricetta finale di
  Qinvia).
- **M. Rientro sulla media solo nelle fasi laterali.** BTC, ETH e SOL a 4 ore, solo quando la regola dell'app dice
  «laterale». Long sotto la banda inferiore (20, 2) con RSI(14) sotto 30, short sopra la superiore con RSI sopra 70; uscita
  alla media, a fine fase o con uno stop a 3 ATR(14). Conta dal 2024-01-01. Vicine: a 1 ora; senza RSI; la regola esatta di
  Nottra (solo long, ADX sotto 25, prezzo sopra la media a 200, uscita a RSI 55) a 1 ora e a 4 ore.
- **N. Comprare i minimi.** BTC: long il giorno dopo una chiusura che è la più bassa degli ultimi 10 giorni. Conta dal
  2022-02-04. Vicine: 20 giorni; anche ETH e SOL; minimi e massimi insieme; RSI(2) sotto 5 con prezzo sopra la media a 200
  giorni, uscita sopra la media a 5, su BTC, ETH e SOL.
- **O. Giorno contro notte.** Metà BTC (posizione contraria alla stessa mezza giornata del giorno prima, dalle 08:00 UTC),
  metà ETH (long di notte, contraria di giorno, dalle 05:00 UTC). Conta dal 2026-01-01. Vicine: solo ETH; costi da ordine
  limite.
- **P. DCA con acquisti in discesa.** BTC, ETH e SOL: primo ordine a mercato, 8 ordini sotto (2%, poi ogni gradino 1,3 volte
  più largo e 1,3 volte più grande), vendita al 2% sopra il prezzo medio, stop 10% sotto l'ultimo ordine. Conta dal
  2024-01-01. Vicine: senza stop; gradini fissi dell'1%; gradini fissi del 2%; solo BTC.
- **Q. Ribilanciamento di un paniere.** BTC, ETH, BNB, XRP e SOL a pronti in parti uguali, ogni settimana. Conta dal
  2024-01-01. Vicine: ogni giorno; ogni mese; le 10 monete più scambiate, riscelte ogni mese. Confronto: le stesse cinque
  mai toccate.
- **R. Funding e open interest per prevedere BTC.** Regressione logistica con penalità (C = 0,01), riallenata ogni trimestre
  su tutto il passato: rendimenti a 1, 3, 7, 14 e 30 giorni, volatilità a 7 e 30, funding a 1, 7 e 30, variazione dell'open
  interest a 1, 7 e 30. Ogni giorno long se prevede salita, short se prevede discesa. Conta dal 2024-01-01. Vicine: C = 1;
  si muove solo oltre 52 o sotto 48 su 100; solo long; regola semplice contro il funding estremo (decimo più alto o più
  basso dell'ultimo anno).
- **S. Rimbalzo dopo le liquidazioni.** Regola mia, perché la fonte non ne dà una. BTC, ETH e SOL: se in 4 ore il prezzo e
  l'open interest scendono entrambi di almeno il 5%, long per 24 ore con stop al 5%. Conta dal 2024-01-01. Vicine: 3% in
  un'ora; 72 ore; anche il contrario dopo una salita; senza guardare l'open interest.
- **T. Flussi degli ETF.** BTC: long se la somma delle ultime 5 sedute note (due giorni di ritardo) è positiva, short se è
  negativa. Dal 2024-01. Vicine: solo long; una seduta sola; il contrario.
- **U. Flussi di stablecoin.** BTC: long se la crescita dell'offerta a 30 giorni supera la sua media di 180 giorni,
  altrimenti fuori; ogni lunedì, con un giorno di ritardo. Conta dal 2024-01-01. Vicine: crescita a 7 giorni; a 90 giorni;
  long o short.
- **V. Vendere volatilità.** BTC: ogni giorno un trentesimo di uno straddle a 30 giorni al prezzo corrente, al prezzo di
  Black-Scholes con l'indice DVOL, coperto una volta al giorno con il perp, per un valore pari al capitale. Costi: metà
  dello spread della fonte (1,925% del premio), 0,03% del valore, 6,5 punti base sulla copertura. Da febbraio 2024. Vicine:
  metà del valore; senza costi.
- **W. MVRV.** BTC a pronti: long quando l'MVRV supera la sua media di 200 giorni, altrimenti fuori, con un giorno di
  ritardo. Conta dal 2024-01-01. Vicine: media di 100 giorni; di 365; esponenziale di 200.
- **X. Short prima degli sblocchi.** Sblocchi in un giorno solo di almeno il 5% dei token già in circolazione: short da 30
  giorni prima al giorno dello sblocco, con altrettanto BTC long; 5% del capitale per lato, al massimo 20 insieme; volume
  mediano di almeno 5 milioni. Conta dal 2025-01-01. Vicine: da 14 giorni prima; i 30 giorni dopo; almeno l'1%; almeno il
  10%; copertura con le 32 monete più scambiate.
- **Y. Machine learning sui prezzi.** BTC a un'ora: alberi in sequenza (200, profondità 4, passo 0,03) allenati su 12 mesi,
  3 mesi per scegliere il filtro sui costi (0,5–2 volte il costo dell'operazione), 3 mesi di prova. Solo long. Conta dal
  2026-01-01. Vicine: long o short; ETH; SOL; senza filtro.
- **Z. Segnali proposti da un LLM.** Fra tutti i perp con almeno 180 giorni di storia e 5 milioni di volume: long il quinto
  con volume basso ed escursione giornaliera ampia (medie a 20 giorni), short il quinto opposto, pesi uguali, ogni lunedì.
  Conta dal 2026-01-01. Vicine: ogni giorno; solo il volume; solo l'escursione; volume basso e volatilità bassa.

Restano fuori **gli LLM che decidono gli ordini**: non si possono provare sul passato, perché qualunque modello ha già letto
quegli anni. Dividere il rischio fra strategie non è una prova a parte: si rifà il conto se qualcosa passa.
