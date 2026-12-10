# 0037 — Airdrop da un canale curato, con un modello di linguaggio gratuito

- **Stato:** Accettato (2026-12-09; catalogo realizzato nel blocco A1, inbox dal canale nel blocco A2, fatti del
  progetto nel blocco A3 il 2026-12-10, proposte raggruppate per progetto e attività dai wallet nel blocco A4 il
  2026-12-10, trading su Pacifica e costo per punto nel blocco A5 il 2026-12-10, avvisi e ricompense Merkl nel
  blocco A6 il 2026-12-10, riordino della lettura e della pagina nel blocco A7 il 2026-12-10)
- **Data:** 2026-12-09
- **Base:** [ADR 0002](0002-capacita-e-registro-fornitori.md) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) ·
  [ADR 0031](0031-pagina-operatore.md) · [piano della Fase 2](../piani/fase-2.md)

## Contesto
Non esiste una fonte gratuita e strutturata degli airdrop: le liste dei siti sono piene di rumore, le fonti buone sono
a pagamento (CryptoRank) e i round di finanziamento di DefiLlama (`/raises`) sono passati al piano a pagamento (HTTP
402 il 2026-12-09). L'utente segue un canale Telegram pubblico, [Taverna Cacciatori](https://t.me/tavernacacciatori),
che seleziona gli airdrop per soldi raccolti, team e sviluppo, e vuole un catalogo condiviso fra tutti i workspace.

Spike A0 del 2026-12-09 (`spikes/airdrops`), su 6 mesi del canale:
- **Il canale:** l'anteprima `t.me/s/<canale>` si legge senza login, circa 20 post per pagina, i più vecchi con
  `?before=<id>`. 174 post in 6 mesi (circa uno al giorno): 92 su airdrop (39 nuovi, 28 aggiornamenti, 25 claim o
  TGE), 41 su mercato e trading, 38 altro. 24 post rispondono a un post precedente e molti linkano i post vecchi:
  servono a collegare un aggiornamento alla sua scheda. 3 post sono solo video; molti rimandano a un post su X per
  i dettagli (non letto: X è a pagamento). Il testo del post sta in `js-message_text`; `js-message_reply_text` è la
  citazione del post a cui risponde.
- **Modelli gratuiti di Google AI Studio**, con uscita JSON vincolata a uno schema:
  - `gemini-3.5-flash-lite`: 171 post in 25 minuti senza esaurire la quota, circa 480 token e 7 secondi a post,
    12 risposte 503 o 429 temporanee superate ritentando. Nomi, categorie, soldi raccolti e investitori quasi sempre
    giusti; errori tipici: una parola del titolo presa per nome ("ABBIAMO", "Altro"), uno stato sbagliato, una data
    stimata da "fra 2-3 mesi", un progetto citato solo come paragone segnato come aggiornamento, post senza nome del
    progetto lasciati senza scheda.
  - `gemini-3.5-flash`: qualità simile (d'accordo con Flash-Lite su 10 post di 22, con errori diversi), ma la quota
    gratuita si è esaurita dopo circa 20 richieste.
  - `gemini-3.8-flash` (il più nuovo): risposte 503 "high demand" e richieste rimaste appese per minuti.
  - `gemma-4-31b-it`: lento (decine di secondi a post) e JSON non valido in un post su tre.
- **Perp DEX seguiti dall'utente:** Pacifica ha un'API pubblica senza chiave per conto, storico dei trade e portafoglio
  (`api.pacifica.fi/api/v1`), ma l'endpoint dei punti risponde solo al suo sito (HTTP 403 "Unauthorized request
  origin"): i punti si scrivono a mano. Variational non rilascia chiavi API e il TGE è atteso a giorni; Imperial non ha
  un'API documentata.

## Decisione
1. **Fonte curata:** il canale si legge dall'anteprima pubblica, ogni 30 minuti, dentro un adapter (capacità
   `CuratedFeedProvider`, con fixture registrate). Si salvano testo, data, link, post a cui risponde e post linkati.
2. **Capacità `TextExtractor`** (modello di linguaggio) con contract test: prompt e schema JSON fissi, risposta
   validata con Zod. Primo adapter: Gemini `gemini-3.5-flash-lite` sulla chiave gratuita `GOOGLE_AI_API_KEY` (solo
   nel worker). Riserva: un modello a pagamento economico (Claude Haiku), aggiunto quando serve. Se nessun modello
   risponde, i post restano in coda e si riprovano: l'app funziona anche senza.
3. **Ai modelli gratuiti solo testo pubblico.** Google può usare i dati del piano gratuito per migliorare i suoi
   prodotti: i post del canale sono già pubblici; indirizzi, saldi e qualsiasi dato dell'utente non vanno mai a un
   modello gratuito.
4. **Il modello propone, l'operatore decide.** Ogni post diventa una proposta (scheda nuova, aggiornamento, niente)
   con il link al post; risposte e link ai post vecchi collegano gli aggiornamenti alle schede senza chiederlo al
   modello. L'operatore approva o corregge; la pubblicazione automatica si accende solo dopo, per le proposte sicure.
5. **Catalogo globale, seguito del workspace:** progetti e cronologia in tabelle globali scritte da funzioni
   `SECURITY DEFINER` di un ruolo dedicato; ciò che l'utente farma (wallet, task, costi) in tabelle del tenant con RLS.
6. **Perp DEX a mano**, con un adapter solo dove i dati sono pubblici: Pacifica per volume, commissioni e PnL.

### Come è fatto il catalogo (blocco A1, 2026-12-09)
- **Tabelle globali** `airdrop_projects` (nome unico senza distinzione di maiuscole, ticker, categoria, stato
  `farming`/`snapshot`/`claim`/`ended`, reti, fondi raccolti in decimale esatto, backer, costo, perché, link
  https, scadenze `{what, date}`, post di origine), `airdrop_tasks` (titolo, link, `once`/`daily`/`weekly`, in
  ordine) e `airdrop_updates` (cronologia). `defigents_app` le legge soltanto.
- **Scrittura:** quattro funzioni `SECURITY DEFINER` del ruolo NOLOGIN `defigents_curator` (`airdrop_save`,
  `airdrop_delete`, `airdrop_add_update`, `airdrop_delete_update`) che non fanno nulla se chi chiama non è
  l'account della piattaforma (`app.invite_allowed()`, ADR 0031). Salvando una scheda, i task rimandati con il loro
  id restano gli stessi (e restano spuntati nei workspace), quelli senza id sono nuovi, gli altri si tolgono.
  Per chiunque altro l'API risponde 404.
- **Seguito del workspace:** `airdrop_tracking` (RLS forzata): stato mio (`watching`/`farming`/`done`/`skipped`),
  wallet del workspace usati, task fatti con l'istante in cui sono stati fatti, speso, note. Lo cambiano owner e
  admin; gli altri membri leggono. Un task giornaliero conta come fatto solo nel giorno UTC in cui è stato
  spuntato, uno settimanale per sette giorni. Cancellare una scheda cancella anche il seguito di ogni workspace.
- Le modifiche al seguito non vanno nell'audit log: si spuntano task ogni giorno e la catena si riempirebbe di
  rumore; le schede sono dati pubblici, non del tenant.

### Come è fatta l'inbox (blocco A2, 2026-12-09)
- **Post e proposte globali:** `airdrop_posts` (fonte `telegram:<canale>` o `manual`, numero del post, data, testo,
  link, post a cui risponde, stato `pending`/`read`/`failed`/`skipped`, tentativi, tipo e riassunto letti dal
  modello) e `airdrop_proposals` (nome, scheda che aggiorna o null, progetto come l'ha letto il modello, stato
  `open`/`approved`/`dismissed`). `defigents_app` le legge soltanto.
- **Scrittura:** cinque funzioni `SECURITY DEFINER` di `defigents_curator` (migrazione 0078). Tre per il worker
  (`airdrop_record_posts`, `airdrop_save_reading`, `airdrop_record_reading_failure`): ricevono solo testo pubblico
  del canale, come i prezzi dell'ADR 0008. Due per l'operatore (`airdrop_decide_proposal`, `airdrop_add_post`),
  che non fanno nulla per chiunque altro.
- **Worker**, coda `airdrops`, ogni 30 minuti: legge le pagine nuove del canale fino all'ultimo post salvato (la
  prima volta 6 mesi, al massimo 40 pagine) e le salva solo se le ha lette tutte, così nessun post si perde; poi fa
  leggere al modello fino a 20 post in attesa, dal più vecchio (una risposta dopo il post a cui risponde). Il gate
  di Gemini distanzia le chiamate di 6,5 secondi e ne concede 500 al giorno. Un errore sul post (risposta fuori
  schema, rifiuto) conta un tentativo e dopo 3 il post resta `failed`; un errore del servizio (limite, rete) ferma
  il giro senza colpa del post. Senza chiave i post si salvano e si leggono quando la chiave c'è.
- **Proposte** (`proposalsOf` in `packages/core`): nessuna per i post di mercato o di altro; un progetto il cui
  nome (senza maiuscole, spazi, punteggiatura) corrisponde a una scheda la aggiorna; una risposta che nomina un
  solo progetto, o nessuno, aggiorna la scheda del post a cui risponde. Restano solo i link che il post contiene
  davvero: un link inventato potrebbe portare a un sito di phishing.
- **Revisione** (`/airdrops/inbox`, `/airdrops/review`): il modulo della scheda parte dalla scheda esistente con
  ciò che il post aggiunge (o dal progetto letto, per una nuova) e una riga di cronologia datata e collegata al
  post. Approvare salva scheda, riga e decisione in una sola transazione. "Add from text" salva un post `manual`
  e chiede subito al worker di leggerlo.
- **Raggruppate per progetto** (2026-12-10, dopo aver visto in produzione molte proposte per gli stessi progetti):
  l'inbox mostra un gruppo per progetto, non un post per riga (`groupProposals` in `packages/core`). Due proposte
  sono dello stesso progetto se hanno la stessa scheda, lo stesso nome ridotto (senza parentesi e parole generiche
  finali: "Pacifica Exchange", "Linea (Season 2)" e "Linea S2" diventano "pacifica" e "linea"), un sito proprio il
  cui nome sta nel nome del progetto (variational.io per "Variational Omni"; un sito condiviso come x.com, galxe.com
  o un exchange non sta nel nome e non unisce nulla) o se una risponde al post dell'altra (quando ognuno dei due
  parla di un solo progetto). La stessa regola collega una proposta a una scheda esistente (`matchingCard`): il
  nome identico prima, poi l'unica scheda con una chiave in comune; con più candidate non si indovina. Il
  raggruppamento si fa in lettura, quindi vale anche per le proposte già salvate. In revisione il modulo unisce i
  post dal più vecchio (lo stato più recente vince, le liste si sommano), ogni post ha la sua riga di cronologia e
  si può scartare da solo se non è del progetto; approvare o scartare vale per tutto il gruppo, in una transazione.
  Al modello si passano anche i nomi dei progetti nuovi in attesa (fino a 300, e quelli letti nello stesso giro),
  così i post successivi usano lo stesso nome.
- **Rimandato:** la pubblicazione automatica delle proposte sicure. Si accende solo dopo aver visto per qualche
  settimana quanto è affidabile l'estrazione (nella prima prova il modello ha chiamato un progetto "PUNTI").

### Come sono fatti i fatti del progetto (blocco A3, 2026-12-10)
- **Fonte:** la pagina dati di un progetto su DefiLlama (`api.llama.fi/protocol/<id>`, gratuita e senza chiave):
  storico del TVL (anche dei progetti "genitore", come Pacifica con i suoi prodotti), round di finanziamento con
  investitori e valutazione, hack, token su CoinGecko e capitalizzazione. Il prezzo del token viene dall'API dei
  prezzi di DefiLlama (`coins.llama.fi`, id `coingecko:<id>`): nessuna chiamata a CoinGecko, la cui quota mensile
  serve già ai prezzi del portfolio. L'elenco dei round (`/raises`) è a pagamento, ma i round di un progetto stanno
  nella sua pagina.
- **Collegamento della scheda:** la scheda può nominare l'id DefiLlama (o incollarne la pagina); se non lo nomina, il
  worker prova l'id ricavato dal nome (`Hyper Lend` → `hyper-lend`) e tiene i fatti solo se DefiLlama chiama il
  progetto allo stesso modo, perché un id indovinato può essere di un altro progetto. La pagina dice "found by name"
  e l'operatore corregge l'id nella scheda. Un id CoinGecko nella scheda serve per i token che DefiLlama non lega al
  progetto.
- **Dati:** tabella globale `airdrop_facts`, una riga per scheda, sostituita a ogni lettura e tolta quando non si sa
  nulla; scritta solo da `app.airdrop_save_facts` (`defigents_curator`, migrazione 0080), chiamata dal worker con
  dati pubblici, come i prezzi dell'ADR 0008. `app.airdrop_save` tiene anche i due id della scheda.
- **Worker:** job `refresh-airdrop-facts` sulla coda `airdrops` ogni 6 ore, e subito quando l'operatore salva o
  approva una scheda. Una scheda che non si riesce a leggere tiene i fatti di prima; se mancano i prezzi, le schede
  con un token tengono i loro; il primo errore fa fallire il job dopo aver salvato il resto.
- **Pagina:** card "Project data" con token (o "Not launched"), TVL e variazione a 30 giorni, da quanto esiste (primo
  TVL o primo round), raccolto e round, hack. I soldi raccolti e i backer scritti dal canale restano nei "Details"
  della scheda.

### Come è fatta l'attività dai miei wallet (blocco A4, 2026-12-10)
- **Contratti della scheda:** l'operatore scrive i contratti (EVM, salvati in minuscolo) e i programmi (Solana) del
  progetto, o incolla le loro pagine sull'explorer; `airdrop_projects.contracts`, al massimo 20 (migrazioni
  0081-0082, `app.airdrop_save` sostituita sul posto).
- **Dallo storico già letto (ADR 0017):** contano le transazioni che un wallet del workspace ha mandato (ha pagato
  la commissione) a uno di quei contratti, solo dai wallet che il workspace usa per la scheda o da tutti se non ne
  indica. Su EVM il contratto chiamato è già la controparte. Su Solana una transazione chiama più programmi e la
  controparte di chi firma era vuota: lo storico ora salva i **programmi chiamati** (`wallet_transactions.programs`,
  senza quelli che chiama quasi ogni transazione: sistema, token, commissioni, memo). Le transazioni salvate prima
  si rileggono una volta, 50 per passo dello storico, che resta "incompleto" finché non ha finito; una che il nodo
  non restituisce più si salva senza programmi.
- **Pagina:** card "My activity" con ultima volta usato, transazioni (e da quanti wallet), commissioni al prezzo del
  loro giorno e costo finora (commissioni più lo speso scritto nel seguito). Se il workspace sta farmando il
  progetto e non lo usa da 7 giorni o più, la card lo dice e la scheda nell'elenco ha il badge "Idle".
- **Limite:** i perp DEX come Pacifica, Imperial e Variational registrano gli ordini fuori dalla chain: qui si vedono
  depositi e prelievi, non i trade (arrivano con l'A5, dove l'API è pubblica).

### Come è fatto il trading sulle venue (blocco A5, 2026-12-10)
- **Venue della scheda:** l'operatore sceglie la venue su cui il trading conta per la scheda
  (`airdrop_projects.venue`, per ora solo `pacifica`; migrazioni 0083-0084, `app.airdrop_save` sostituita sul
  posto). Capacità `VenueActivityProvider` in core: i fill di un account, una pagina alla volta dal più recente
  andando indietro, e l'equity con il PnL dell'account; un indirizzo senza account dà `null`.
- **Pacifica:** API REST pubblica senza chiave (`/trades/history`, `/portfolio`), indirizzo = wallet Solana. Il
  volume è taglia × prezzo di ogni fill (coincide con il volume della classifica pubblica, verificato su un account
  di 1574 fill); il PnL di un fill è già al netto della sua commissione. 100 crediti al minuto per IP e circa dieci
  a chiamata: gate di 7 secondi. `end_time` esclude il millisecondo dato, quindi si chiede quello dopo e i fill letti
  due volte si scartano per id.
- **Dati del workspace:** `venue_accounts` (equity, PnL, fin dove sono stati letti i fill) e `venue_fills`, tabelle
  del tenant con RLS forzata, per wallet. Il worker (job `refresh-airdrop-venues` ogni ora, e subito quando un
  workspace segue una scheda con una venue) legge i wallet della famiglia della venue (Solana) che il workspace usa
  per le schede seguite, o tutti se non ne indica: prima l'account, poi i fill nuovi fino a quelli già salvati, poi
  quelli più vecchi ancora da leggere, al massimo 20 pagine per wallet a giro. Se i nuovi sono più delle pagine, il
  giro dopo riprende da dove si è fermato e rilegge il tratto mancante: nulla si salta.
- **Punti e costo per punto:** nessuna venue pubblica i punti (Pacifica li dà solo al suo sito): si scrivono a mano
  nel seguito (`airdrop_tracking.points`). Costo = commissioni di rete (A4) + commissioni della venue + speso scritto;
  costo per punto = costo / punti.
- **Pagina:** card "My trading on Pacifica" con ultimo trade, volume (totale e 7 giorni), trade, commissioni, PnL
  realizzato, equity e PnL dell'account; card "Cost" con speso, punti e costo per punto. L'ultimo trade conta per il
  promemoria "Idle". Variational resta solo una scheda (TGE vicino, nessuna API pubblica per indirizzo).

### Come sono fatti avvisi e claim (blocco A6, 2026-12-10)
- **Claim segnalati dal canale:** non serve altro che lo stato della scheda. Un post "claim o TGE" diventa una
  proposta che porta la scheda a `claim` (A2); l'avviso nasce da lì.
- **Avvisi nell'app:** calcolati alla lettura (`GET /tenants/:id/airdrops/alerts`), solo sulle schede che il
  workspace segue e non ha saltato: claim aperto, snapshot annunciato, scadenze da oggi a 7 giorni (giorno UTC).
  Ogni avviso ha una chiave stabile (`claim:<scheda>`, `deadline:<scheda>:<giorno>:<cosa>`); proprietari e
  amministratori lo chiudono per tutto il workspace (`airdrop_alert_dismissals`, tabella del tenant con RLS forzata;
  migrazioni 0085-0086). Una scadenza spostata o rinominata ha una chiave nuova e torna.
- **Ricompense Merkl:** capacità `RewardClaimsProvider` in core; adapter `MerklRewards` su
  `/v4/users/{indirizzo}/rewards` (gratis, senza chiave, gate condiviso con le campagne di Earn). Per token:
  claimable = maturato − già riscosso, più il pending della prossima distribuzione; importi interi in unità del token
  (ADR 0003), prezzo di Merkl. Merkl rifiuta tutta la richiesta se una rete non è servita (Blast, Cronos): allora
  chiede una rete alla volta e non richiede più quelle rifiutate; se le rifiuta tutte, fallisce. Il worker (job
  `refresh-airdrop-rewards` ogni 6 ore) legge tutti i wallet EVM di ogni workspace e sostituisce le righe in
  `claimable_rewards` (tabella del tenant con RLS forzata); un wallet che fallisce tiene i dati di prima.
- **Pagine:** sulla pagina Airdrops la card "Alerts" (con "Dismiss") e la card "Rewards to claim" (importo, valore,
  wallet e rete; il link apre la pagina dell'indirizzo su Merkl, dove si riscuote col proprio wallet). Sulla home una
  riga con il numero di avvisi e il valore delle ricompense, solo se c'è un avviso o le ricompense valgono almeno un
  dollaro. La firma del claim dall'app resta un passo successivo (ADR 0007); il canale esterno (Telegram, push) arriva
  con la fase degli alert.

### Come è fatto il riordino (blocco A7, 2026-12-10)
L'analisi della produzione ha trovato notizie attaccate alla scheda sbagliata (il modello riusava un nome dell'elenco
delle schede note anche quando il post parlava d'altro), doppioni non riconosciuti, cose che non sono airdrop e
claim finiti da mesi proposti come nuovi.
- **Regola:** una scheda è un progetto dove c'è qualcosa da fare (farmare o riscuotere). Una notizia diventa al più
  una riga della cronologia di una scheda esistente; il resto non diventa una proposta.
- **Ruolo:** per ogni progetto il modello dice `opportunity`, `news` o `not_an_airdrop` (cashback, gare di trading,
  rimborsi, strumenti dell'autore del canale); un ruolo non valido vale `news`, il caso più prudente. I
  `not_an_airdrop` si scartano; una scheda nuova nasce solo da un'`opportunity`. L'elenco delle schede note serve
  al modello solo per scrivere il nome giusto.
- **Nome nel post:** una proposta si attacca a una scheda solo se il post nomina il progetto (nome, nome ridotto,
  ticker, nome del sito proprio, nome della scheda; i nomi corti solo come parole intere) oppure risponde o rimanda
  (link `t.me/<canale>/<id>`) a un post già attribuito a quella scheda, e parla di un solo progetto.
- **Riassunti e eventi vecchi:** un post con 3 o più progetti aggiorna solo schede esistenti; un claim o un TGE
  passato da più di 30 giorni rispetto al post non crea una scheda.
- **Doppioni:** non si uniscono da soli (vedi le alternative). L'inbox mostra "Maybe the same as X" quando il nome
  di un gruppo nuovo assomiglia a una scheda (singolare e plurale, uno prefisso dell'altro); la revisione offre
  "Review as news about X", che apre lo stesso gruppo come aggiornamento di quella scheda.
- **Pagina:** "My airdrops" (le schede seguite), "Opportunities" (non seguite e non finite, per stato), "Ended or
  skipped" (le prime 3, poi "Show more") e il riquadro "How this section works": cosa è una scheda, cosa legge l'app
  da sola, e che non può sapere l'idoneità né l'importo e non riscuote mai al posto dell'utente.

## Alternative scartate
- **CryptoRank** (da $149 al mese per l'elenco): troppo caro per uso personale; da rivalutare per il SaaS.
- **Leggere il canale con un account Telegram (MTProto):** serve solo per i canali privati; questo è pubblico.
- **Gemma o i modelli più nuovi:** lenti, JSON non valido o congestionati.
- **Flash invece di Flash-Lite:** qualità non migliore in modo evidente e quota gratuita di circa 20 richieste al
  giorno.
- **Chiamare l'endpoint dei punti di Pacifica imitando il suo sito:** aggirerebbe una protezione voluta.
- **Unire le proposte con nomi solo simili** (distanza fra stringhe, prefissi): "Base" e "Base Camp" sono progetti
  diversi; meglio un gruppo in più che due progetti fusi.
- **Leggere i trade di Pacifica dalla chain:** gli ordini stanno fuori dalla chain; sulla chain ci sono solo depositi
  e prelievi.
- **Paginare i fill con il cursore di Pacifica fra un giro e l'altro:** un cursore salvato può scadere; il tempo del
  fill più vecchio letto no.
- **Lasciare decidere al modello se il post nomina il progetto:** è proprio l'errore trovato in produzione; il
  controllo sul testo è deterministico e si testa.
- **Togliere al modello l'elenco delle schede note:** i nomi tornerebbero scritti in modi diversi (più doppioni).
- **Unire da sole le schede con nomi simili** (Tx e TxFlow, xSTOCK e xStocks): stessa ragione di sopra; il
  suggerimento costa un clic e non fonde progetti diversi.
- **Avvisi salvati da un job** invece che calcolati alla lettura: servirebbero solo per mandarli fuori dall'app, che
  arriva con la fase degli alert; calcolarli dalle schede e dalle chiusure non può dare avvisi vecchi.
- **Chiudere le ricompense come gli avvisi:** sono un saldo, non una notizia; spariscono quando si riscuotono.
- **Elenco delle reti servite da `/v4/chains`:** contiene anche reti che l'endpoint delle ricompense rifiuta (Blast).
- **Rileggere tutto lo storico Solana** per avere i programmi: stesse chiamate, ma rifarebbe anche saldi e controlli;
  si rileggono solo le transazioni senza programmi.

## Conseguenze
- Costo zero finché la quota gratuita basta (uno o due post al giorno, più la lettura iniziale una tantum).
- Le quote gratuite cambiano senza preavviso (a dicembre 2025 Google le ha ridotte): la riserva a pagamento e la coda
  dei post rendono il problema un ritardo, non un guasto.
- I post che rimandano a X o a un video hanno meno dettagli: la scheda tiene il link e l'operatore completa.
- Il canale è di un'altra persona: prima di mostrarlo ad altri utenti del SaaS serve il suo consenso, o si mostrano
  solo i fatti estratti con il link al post.

## Quando rivederla
- Se la quota gratuita non basta più o la qualità peggiora con un modello nuovo.
- Con il SaaS: consenso dell'autore del canale, altre fonti curate, CryptoRank.
- Se Pacifica, Variational o Imperial pubblicano un'API dei punti.
