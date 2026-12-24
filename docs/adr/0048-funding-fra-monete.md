# 0048 — Funding fra monete: un paniere che cambia ogni lunedì, prima in paper

- **Stato:** Accettato (scelta dall'utente il 2026-12-24, dopo la [ricerca 10](../research/10-nuove-strategie.md)). Vale solo per la
  prova con soldi finti: i fondi veri avranno la loro decisione, se ci si arriva.
- **Data:** 2026-12-24
- **Base:** [ricerca 10](../research/10-nuove-strategie.md) (26 idee simulate, questa è l'unica che passa) ·
  [ADR 0045](0045-funding-fra-piattaforme.md) (prove di funding) · [ADR 0047](0047-piano-punti.md) (piani punti) · piano:
  [Agents 7](../piani/fase-agents-7.md)

## Contesto
Le tre strategie in prova seguono il trend, quindi guadagnano e perdono insieme. Questa no: compra le monete con il funding più
basso e vende allo scoperto quelle con il più alto, per la stessa cifra. Incassa il funding di chi compra a leva le monete di
moda, e guadagna se quelle poi vanno peggio delle altre.

In simulazione, dal 2024, rende il 10,8% l'anno con i dati di Hyperliquid e il 13,5% con quelli di Binance. È una stima fragile, e la
ricerca dice perché: quella prudente è circa il 6%. La prova serve a **scartarla o a trovare errori**; sei mesi non bastano a
dimostrare che funziona.

## Decisione
- **Un bot simulato a sé, con le regole della simulazione congelate.** Chi avvia sceglie solo il capitale (500–5.000 USDC). Cambiare
  una regola vuol dire una prova nuova.

  | | Regola |
  |---|---|
  | Quando | Lunedì alle 00:00 UTC |
  | Quali monete | Le 32 più scambiate su Hyperliquid che sono anche su Binance: quotate da 60 giorni, 5 milioni di dollari al giorno (mediana di 30 giorni). Fuori oro e stablecoin |
  | Classifica | Funding pagato su Binance nei 7 giorni prima |
  | Cosa tiene | Il terzo più basso long e il terzo più alto short, 40% del capitale per lato |
  | Quanto per moneta | Meno a quelle che oscillano di più (inverso della volatilità a 30 giorni) |
  | Stop | 50% contro, contato dal prezzo dell'ultimo lunedì |
  | Meno di 15 monete ammesse | Non tocca niente fino al lunedì dopo |

- **Un conto simulato su Hyperliquid, con prezzi veri.** Ogni ordine si riempie nel book letto in quel momento e paga lo 0,045% di
  commissione. Il funding è quello che Hyperliquid ha pagato davvero, ora per ora. Niente fondi, chiavi o signer.
- **Le regole sono pure**, in `packages/strategies/src/basket`: classifica, conto, revisione, stop. Il worker legge e salva
  (`coin-baskets.ts`, `basket-market.ts`), l'API registra avvio e stop, la pagina sta nel Lab.
- **Un passo ogni ora, quattro minuti dopo l'ora,** in un job suo: il funding dell'ora prima è già pubblicato, e una revisione che
  dura qualche minuto non ferma le altre prove. In ordine: prezzi, funding, stop, poi la revisione se è lunedì.
- **Gli stop si controllano sugli scambi veri** minuto per minuto dall'ultimo passo, non solo sul prezzo del momento. Si riempiono
  all'1% peggio del livello, o al prezzo del mercato se è peggio ancora.
- **I dati della revisione si leggono sul momento:** le candele giornaliere di un centinaio di monete da Hyperliquid e il funding
  pagato da Binance. Durante la settimana non si salva niente. Dopo la lettura i prezzi si rileggono, e gli ordini si calcolano su
  quelli.
- **Se manca un dato, aspetta.** La revisione si riprova ogni ora. Dopo sei ore si fa senza le monete che mancano, purché ne restino
  15. Con una fonte ferma si interrompe dopo sei letture fallite. Un lunedì saltato si recupera nella stessa settimana.
- **Ordini troppo piccoli non si fanno:** sotto i 10 USDC, il minimo di Hyperliquid, o sotto l'1% del capitale. Le chiusure si fanno
  sempre. In simulazione gli ordini diventano circa un quarto in meno e il risultato quasi non cambia (dal 10,1% al 10,8% l'anno).
- **Una moneta tolta da Hyperliquid** si chiude all'ultimo prezzo dopo circa tre ore senza quotazione.
- **Le stesse tabelle delle prove** (`funding_trials` e le sue due), con `kind: "coin-basket"`. Una sola migrazione: il diario
  accetta l'evento `reviewed`, che tiene tutta la classifica. Prove, piani e panieri non si vedono fra loro.
- **Una prova alla volta:** due terrebbero le stesse monete.
- **La pagina dice quando lasciar perdere, non lo fa da sola.** Soglie della ricerca, decise prima di partire:

  | Quando | Cosa si guarda | Si abbandona |
  |---|---|---|
  | Sempre | Discesa dal picco | Oltre il 20% |
  | 26 settimane | Risultato | Sotto −12% |
  | 26 settimane | Funding meno costi | Se è negativo |

## Verificato prima del rilascio
- **Le regole danno gli stessi numeri della ricerca.** Rilanciate sui suoi dati (`spikes/strategies/src/check-lab.ts`), in tutti i 156
  lunedì dal 2024 scelgono le stesse monete con gli stessi pesi. Il risultato è +10,9% l'anno contro +10,8%, con una perdita massima
  del 21,2% contro 21,3% e 42 stop contro 42. In un giorno la differenza più grande è dello 0,07%.
- **Un passo vero** il 2026-12-24, senza salvare niente, con la revisione di lunedì 21 dicembre: 21 monete ammesse e 14 posizioni, con
  pesi e funding uguali a quelli del simulatore. La lettura dura circa due minuti. Costo degli ordini: 0,56 dollari ogni 1.000
  scambiati, contro gli 0,85 della simulazione. Provati allo stesso modo tre ore di funding e lo stop.
- **Le prove, i piani e i bot in corso** non cambiano: le loro regole e i loro job non sono toccati, e i loro test passano com'erano.

## Alternative scartate
- **Il motore dei bot (`apps/engine`):** un bot lavora su un mercato solo; qui servono ordini in gruppo su una ventina. Ha senso solo
  per i fondi veri.
- **Rilanciare gli script fra qualche mese:** quasi gratis, ma senza book veri né pagina.
- **Salvare ogni giorno le candele di cento monete:** servono una volta a settimana, e si leggono in due minuti.
- **Il funding di Binance che l'app salva già:** è quello previsto, non quello pagato, e copre solo le 40 monete più scambiate su
  Hyperliquid.
- **La classifica sul funding di Hyperliquid:** in simulazione rende il 2% l'anno.
- **Fermarsi da sola oltre il 20%:** una soglia scattata per un dato sbagliato chiuderebbe la prova. Decide l'utente.

## Limiti della simulazione
- **Niente lotti minimi né liquidazione.** Le posizioni valgono l'80% del capitale, quindi il margine non è vicino.
- **Con 5.000 USDC qualche posizione supera i 500 USDC,** il tetto degli ordini veri: qui si riempie in un ordine solo.
- **Lo stop è una stima:** fra un passo e l'altro si vede il minuto in cui è stato toccato, non l'ordine.
- **Fra la mezzanotte e gli ordini passano sei o sette minuti;** la simulazione comprava al prezzo di apertura del giorno.

## Conseguenze
- Una volta a settimana il worker usa per circa due minuti quasi tutto il suo limite di chiamate a Hyperliquid: le altre letture
  aspettano il loro turno.
- La prova dura almeno sei mesi. La curva salvata ha un punto ogni ora; la pagina ne riceve al massimo 500.

## Quando rivederla
- **A 13 settimane** dalle prime posizioni: si rilancia lo script della ricerca sulle stesse settimane. Oltre 3 punti di differenza si
  cerca l'errore prima di andare avanti.
- **A 26 settimane,** o prima se scende più del 20%: decide l'utente.
- Prima di qualunque ordine vero: motore a più mercati, mandato che cambia ogni settimana, stop sull'exchange per ogni moneta.
