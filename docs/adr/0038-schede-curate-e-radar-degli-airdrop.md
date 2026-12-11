# 0038 — Schede curate e radar degli airdrop

- **Stato:** Accettato (2026-12-10; la scheda completa e il caricamento nel blocco A8a, il radar nel blocco A8c, il
  2026-12-10; referral, account sul progetto e pagina centrata sul farming nel blocco A9, il 2026-12-10; punti
  letti per indirizzo nel blocco A10, il 2026-12-11)
- **Data:** 2026-12-10
- **Base:** [ADR 0037](0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md) (ne cambia il flusso: dal canale non
  nascono più schede, ma candidati) · [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) (tabelle globali) ·
  [ADR 0031](0031-pagina-operatore.md) (operatore)

## Contesto
Con l'ADR 0037 ogni post del canale poteva diventare una proposta di scheda. In produzione (2026-12-10) ne sono
uscite 73 proposte aperte, molte su notizie, promozioni o progetti citati di passaggio, e schede povere di
informazioni: il modello gratuito legge bene un post, ma non sa fare una ricerca su un progetto. Gli airdrop che
valgono davvero sono pochi al mese.

L'utente (2026-12-10) vuole:
- che gli utenti vedano **solo gli airdrop scelti da noi**, ognuno con una **scheda completa**: informazioni
  incrociate fra i post del canale e una ricerca sul progetto, immagine del progetto, dati;
- per sé una **panoramica dei possibili airdrop nuovi** da analizzare; per ora l'unica fonte utile è il canale
  Taverna Cacciatori;
- una scheda che vada bene per **tutti i tipi di airdrop**, anche quelli che non si farmano con un indirizzo sulla
  chain (account sul sito, social, quest, testnet, nodi, app).

## Decisione
Il lavoro si divide in tre ruoli.

1. **Il modello gratuito smista** (come in A7, solo testo pubblico): per ogni post dice di quali progetti parla, se
   sono opportunità o notizie, e ne estrae i fatti. Non crea schede.
2. **Il radar raccoglie**, visibile solo all'operatore: ogni progetto citato diventa un **candidato** (uno per
   progetto, riconosciuto con le regole di identità di A4 e A7) che accumula i **segnali** (post, prima e ultima
   volta, quante volte). L'operatore lo segna "da analizzare", "da tenere d'occhio" o "da ignorare". Le notizie su
   una scheda che esiste già restano proposte di aggiornamento da approvare, come oggi.
3. **La scheda la scriviamo noi**: Claude, in una sessione con l'utente, analizza i candidati "da analizzare"
   (post del canale, sito e documentazione, tokenomics, round e investitori, come si farma, rischi), scrive la
   scheda su un modello fisso e la carica in produzione **come bozza** con uno script che usa le stesse validazioni
   dell'API. L'utente la vede nell'app e la pubblica con un pulsante. La procedura e il modello stanno in una skill
   del repository, così restano uguali fra una sessione e l'altra.

### La scheda, uguale per ogni airdrop
- **Identità:** nome, ticker, logo, categoria, reti (facoltative), link con il tipo (sito, app, documentazione, X,
  Discord, Telegram, articolo).
- **Il nostro giudizio:** priorità (alta, media, da tenere d'occhio), perché vale in poche righe, rischi in elenco,
  data dell'ultima revisione e fonti usate. È un giudizio editoriale firmato, non un punteggio calcolato: i fatti che
  lo giustificano stanno nella scheda.
- **Come si farma:** i task, ognuno con un **tipo** (sulla chain, account sul sito, social, quest, testnet, nodo,
  deposito o stake, trading, invito) e la ripetizione; i **requisiti** (wallet, email, X, Discord, KYC) e un'idea di
  capitale e tempo.
- **Fatti chiave:** coppie etichetta e valore con la fonte e la data (raccolto, investitori, supply, quota
  dell'airdrop, sblocco al TGE, conversione dei punti, stagione). Una lista libera invece di colonne fisse, perché
  ogni airdrop ha fatti diversi; quelli calcolati (DefiLlama, A3) restano nella loro card.
- **Stato, scadenze, cronologia:** come oggi.
- **Moduli facoltativi:** contratti (A4) e venue (A5) solo se il progetto si farma sulla chain o su una venue con
  API pubblica.

### Il mio seguito, anche fuori dalla chain
Il seguito del workspace resta com'è (stato, task fatti, speso, punti, note) e vale per ogni tipo di airdrop. Si
aggiunge lo **storico dei punti** scritti a mano (data e valore), così il costo per punto e l'andamento valgono
anche per i programmi a punti di un sito. La lettura automatica (attività sui contratti, trading sulla venue) è un
di più dei progetti che la permettono.

### Il logo
Scaricato una volta durante l'analisi (CoinGecko, DefiLlama o il sito del progetto), solo PNG, JPEG o WebP (niente
SVG, che può contenere script), al massimo 256 KB, salvato nel database e servito dall'API con una cache lunga. Il
browser dell'utente non chiama siti di terzi.

### Come è fatta la scheda (blocco A8a, 2026-12-10)
- **Dati:** nuove colonne di `airdrop_projects` (riga, priorità, rischi, requisiti, capitale, tempo, fatti chiave,
  data di revisione, `published`), il tipo dei task e dei link (migrazione 0087). Le schede di prima restano
  pubblicate; quelle nuove, anche approvate dall'inbox, nascono bozze. `app.airdrop_save` salva i campi nuovi; le
  funzioni `airdrop_publish`, `airdrop_set_logo` e `airdrop_delete_logo` (proprietario `defigents_curator`,
  migrazione 0088) rispondono solo all'account della piattaforma.
- **Logo:** tabella globale `airdrop_logos` (solo lettura per `defigents_app`). L'API controlla che i byte siano
  davvero PNG, JPEG o WebP (le firme dei file, non solo il tipo dichiarato) e li serve su
  `GET /airdrops/:id/logo?v=<versione>` con cache di un anno e `default-src 'none'`.
- **Bozze:** l'elenco e la scheda nascondono le bozze a chi non è l'operatore; il pulsante "Publish" sulla scheda
  le pubblica (o le riporta in bozza).
- **Storico dei punti:** `airdrop_points`, tabella del tenant con RLS forzata: salvando il seguito con i punti si
  scrive il valore del giorno (UTC); la card "Cost" mostra gli ultimi giorni con la differenza.
- **Caricamento:** `apps/api/src/cli/airdrop-card.ts` legge da stdin un JSON (scheda, logo in base64, righe di
  cronologia), lo valida con gli schemi dell'API, crea la scheda o sostituisce quella con lo stesso nome (i task
  con lo stesso titolo tengono l'id, così restano spuntati) e aggiunge solo le righe che mancano. In produzione:
  `deploy/airdrop-card.sh <id dell'account della piattaforma> < scheda.json`, nel container dell'API.

## Come è fatto il radar (blocco A8c, 2026-12-10)
- **Dati:** tabella globale `airdrop_candidates` (nome, stato `new`/`analyze`/`watch`/`ignored`/`card`, data
  dell'ultimo cambio di stato, nota, scheda scritta da lui) e `airdrop_proposals.candidate_id` (migrazione 0089). I
  segnali di un candidato sono le proposte che puntano a lui.
- **Lettura dei post:** dopo le schede, il worker cerca il progetto fra i candidati con le stesse regole di identità
  (nome, chiave, sito proprio). Un candidato riceve un segnale da qualunque post che lo nomina, anche una notizia o
  un riassunto; un candidato nuovo nasce solo dalle regole di A7 (opportunità, non in un riassunto, non un claim
  vecchio). Al modello si passano i nomi dei candidati invece di quelli delle proposte aperte.
- **Proposte di prima:** il worker, a ogni giro, raggruppa le proposte aperte per una scheda nuova senza candidato
  come le raggruppava l'inbox e le attacca al candidato uguale o a uno nuovo (`airdrop_adopt_proposals`). Dopo il
  primo giro non ce ne sono più.
- **Decisioni** (funzioni della migrazione 0090, solo per l'account della piattaforma): stato e nota
  (`airdrop_set_candidate`); unione con un altro candidato, che ne eredita post e nota, o con una scheda, dove i post
  diventano notizie da rivedere (`airdrop_merge_candidate`); chiusura sulla scheda scritta da lui
  (`airdrop_candidate_to_card`, usata dallo script di caricamento con `candidateId`), che approva i suoi post nella
  scheda così le risposte a quei post la aggiornano.
- **Pagina Radar** (`/airdrops/radar`, al posto dell'Inbox): notizie per le schede in cima, poi "To analyze", "New"
  (nominati negli ultimi 30 giorni, prima quelli scoperti da poco; "First named N months ago" oltre i 90 giorni),
  "Watching" (prima quelli con post nuovi dopo la decisione), e ripiegati i silenziosi, gli ignorati e quelli con la
  scheda. Pagina del candidato con i post, la decisione, la nota e l'unione.

## La skill (blocco A8b, 2026-12-10)
La procedura sta in `.claude/skills/airdrop-card/SKILL.md`: scelta dei candidati (con la query dei post), ricerca
(documentazione ufficiale, DefiLlama per slug e logo, raccolte, token, incrocio con il canale), decisione con la
regola dei soli airdrop recenti, modello del JSON con le regole di ogni campo, validazione con gli schemi dell'API,
caricamento in produzione con `candidateId`. Le prime schede scritte così: TxFlow e Metric (A8d).

## Farming prima di tutto, referral e account sul progetto (blocco A9, 2026-12-10)
Richiesta dell'utente dopo aver pubblicato le prime quattro schede: troppi dati, si deve puntare sul tracciamento
di punti, interazioni e di ciò che serve per farmare; il suo link referral su ogni airdrop; un posto per i wallet
interni che alcuni protocolli danno.
- **Referral** (`airdrop_projects.referral`, jsonb: link https, codice, vantaggio): il referral è dell'utente che
  cura il catalogo. La pagina lo offre come pulsante "Join with our link" e lo dichiara sotto ("Our referral link ·
  code … · +5% points"); senza referral il pulsante apre l'app del progetto. Il task di iscrizione usa lo stesso
  link. `airdrop_save` sostituita in modo da salvarlo; una scheda salvata **senza `published`** mantiene lo stato
  (una nuova nasce bozza), così ricaricare una scheda pubblicata non la riporta in bozza.
- **Account sul progetto** (`airdrop_tracking.accounts`, al massimo 10, etichetta + indirizzo o id): per i wallet
  interni, gli indirizzi di deposito, gli id utente. Solo identificativi pubblici: l'API rifiuta ciò che sembra una
  chiave privata (64 cifre esadecimali) o una frase di più parole. Non si leggono da soli: se l'indirizzo è su una
  chain supportata si aggiunge anche come wallet in sola lettura e lo legge il portafoglio; un lettore per ogni
  protocollo costerebbe troppo per pochi casi.
- **Storico delle interazioni** (`airdrop_task_log`, tabella del tenant con RLS forzata: giorno, task, titolo):
  ogni task spuntato lascia una riga col giorno, toglierlo la cancella; il titolo resta com'era anche se il task
  cambia. Con i giorni dei punti dà i giorni e le settimane di farming e la cronologia "History" della scheda. I
  punti si salvano solo quando cambiano (salvare il seguito di nuovo non è una lettura).
- **Punti in un gesto**: `POST /tenants/:id/airdrops/:id/points` li salva come di oggi (e segue la scheda se non la
  seguiva), dalla scheda e dalla lista. La lista riceve punti, giorno dell'ultima nota, punti di sette giorni prima
  e ultimo giorno di farming.
- **Pagina**: in cima "My farming" (punti, variazione della settimana, nota dei punti, ultima attività, giorni e
  settimane, speso e costo per punto, grafico), poi i task, "Our take" corto (tre righe, tre rischi, "Read more") e
  la cronologia; a lato scadenze, cosa serve, attività letta e "My setup" (stato, wallet, account, spesa, note); il
  resto (fatti chiave, dettagli e link, dati pubblici, notizie) ripiegato in "More about the project". Nella lista,
  per le schede seguite: punti e variazione, task fatti, giorni dall'ultima attività, "Note points" e l'avviso
  quando i punti non si annotano da più di 7 giorni.
- **Regole di scrittura** (skill): perché in tre frasi, da 3 a 5 rischi, circa 6 fatti chiave.

## Punti letti per indirizzo (blocco A10, 2026-12-11)
Domanda dell'utente: i punti si possono ricevere dalle piattaforme invece di annotarli? La ricerca
([03-lettura-dei-punti.md](../research/03-lettura-dei-punti.md)) dice di sì solo per Imperial: Pacifica blocca le
chiamate fuori dal suo sito, TxFlow e Metric vogliono una sessione firmata dal wallet. La lettura è fatta per
crescere un programma alla volta:
- **Capacità** `AirdropPointsProvider` (core): `source` (il programma) e `points(address)` → punti esatti
  (`DecimalString`) o `null` se l'indirizzo non ha punti o non è della sua famiglia. Contract test
  `describeAirdropPointsContract`. L'elenco dei programmi (`AIRDROP_POINT_SOURCES`, con la famiglia dei wallet in
  `POINT_SOURCE_WALLETS`) è ripetuto nel contratto dell'API e nel vincolo del database, come per le venue.
- **Imperial** (`ImperialPoints`, `packages/adapters-airdrops`): la classifica della stagione cercata per wallet,
  senza chiave; i punti arrivano in milionesimi come interi JSON (client con interi esatti, ADR 0009). Conta solo la
  riga con lo stesso indirizzo (la ricerca trova anche parti di nomi). API non documentata: una risposta diversa fa
  fallire la lettura invece di salvare punti sbagliati.
- **Scheda**: `airdrop_projects.points_source` (null = punti annotati a mano), nel modulo di cura "Points read from"
  e nel JSON della skill (`pointsSource`). `airdrop_save` sostituita in modo da salvarlo.
- **Worker**: il job `refresh-airdrop-points` ogni 6 ore, e subito quando un workspace segue una scheda con un
  programma (non "skipped"). Per ogni scheda seguita legge i wallet della famiglia del programma (tutti, se il
  seguito non ne sceglie) e gli **account sul progetto** (A9; l'adapter scarta gli indirizzi non suoi), ogni
  indirizzo una volta per giro anche se più workspace lo usano, e salva la somma come punti del giorno
  (`airdrop_points.source = 'read'`) e come punti della scheda. Un indirizzo che non si legge lascia la scheda com'era
  e fa fallire il job alla fine (gli altri si salvano). Nessun punto trovato (account anonimo) = resta la nota a mano.
- **Pagina e lista**: `pointsSource` e `pointsRead` (l'ultima riga dei punti è letta). Con i punti letti la scheda
  dice "Read from Imperial <giorno>", non mostra il campo per annotarli, la lista non mostra "Note points" né
  l'avviso dei 7 giorni. Punti annotati a mano sopra una lettura valgono fino alla lettura successiva. Una lettura
  non è farming: non conta nei giorni farmati né nell'ultima attività, e in "History" riempie solo i punti dei giorni
  in cui si è fatto qualcosa (il grafico le mostra tutte).

## Alternative scartate
- **Schede create dal modello gratuito** (ADR 0037): schede povere e rumore; il modello non sa fare ricerca.
- **Pubblicare subito dopo l'OK in chat:** una scheda con immagine e dati si giudica meglio vista nell'app; la bozza
  costa un campo.
- **Colonne fisse per tokenomics e punti:** ogni airdrop ha fatti diversi; le colonne resterebbero quasi sempre vuote.
- **Logo linkato al sito del progetto:** il browser dell'utente chiamerebbe un sito di terzi a ogni apertura, e il
  link può cambiare o sparire.
- **Scrivere le schede con SQL a mano in produzione:** salterebbe le validazioni dell'API.
- **Leggere da soli i wallet interni dei protocolli** (A9): un adapter per protocollo, spesso senza API pubblica;
  per ora si annotano e, se sono su una chain supportata, si aggiungono al portafoglio.
- **Referral come semplice link tra gli altri** (A9): non si vedrebbe, e non sarebbe dichiarato come nostro.
- **Leggere i punti di Pacifica imitando il sito** (A10, `Origin` finto) o **conservare le sessioni di TxFlow e
  Metric**: aggirerebbe i controlli delle piattaforme, o terrebbe credenziali dell'utente. Per i wallet creati
  nell'app (Fase 7) il signer potrebbe firmare il login: da decidere nell'ADR sulla custodia.
- **Campo libero "URL dei punti" sulla scheda** (A10): ogni API risponde in modo diverso; senza un adapter con
  contract test non si sa cosa si salva.
- **Altre fonti subito** (siti di liste, X a pagamento): l'utente trova utile solo il canale; il radar ha già il
  campo della fonte per aggiungerne.

## Conseguenze
- Le schede nuove dipendono da una sessione con Claude: arrivano quando l'utente la chiede, non da sole. Va bene
  per pochi airdrop al mese.
- Le 73 proposte aperte di produzione diventano candidati del radar; le schede di oggi (Imperial, Pacifica) si
  riscrivono con il modello nuovo.
- Il principio "fatti, non punteggi" della fase 2 cambia per le schede: c'è un giudizio, dichiarato come tale.

## Quando rivederla
- Se le analisi da fare diventano troppe per le sessioni: un agente a pagamento che prepara le bozze.
- Con il SaaS: chi firma il giudizio, e il consenso dell'autore del canale (già nell'ADR 0037).
- Se l'utente aggiunge fonti (altri canali, X).
