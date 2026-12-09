# 0037 — Airdrop da un canale curato, con un modello di linguaggio gratuito

- **Stato:** Accettato (2026-12-09; catalogo realizzato nel blocco A1)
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

## Alternative scartate
- **CryptoRank** (da $149 al mese per l'elenco): troppo caro per uso personale; da rivalutare per il SaaS.
- **Leggere il canale con un account Telegram (MTProto):** serve solo per i canali privati; questo è pubblico.
- **Gemma o i modelli più nuovi:** lenti, JSON non valido o congestionati.
- **Flash invece di Flash-Lite:** qualità non migliore in modo evidente e quota gratuita di circa 20 richieste al
  giorno.
- **Chiamare l'endpoint dei punti di Pacifica imitando il suo sito:** aggirerebbe una protezione voluta.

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
