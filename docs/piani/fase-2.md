# Fase 2 — Airdrop

- **Stato:** piano rifatto il 2026-12-09 dopo lo studio ([ricerca 02](../research/02-fonti-airdrop.md), non nel
  repository); **da confermare**. Il piano del 2026-12-02 (sospeso) è superato; ne restano i claim Merkl e la firma
  dal wallet esterno, spostati in fondo.
- **Riferimenti:** [brief §8.3](../PROJECT_BRIEF.md) · [ADR 0002](../adr/0002-capacita-e-registro-fornitori.md)
  (capacità e fornitori) · [ADR 0007](../adr/0007-esecuzione-ibrida.md) (esecuzione ibrida) ·
  [ADR 0031](../adr/0031-pagina-operatore.md) (operatore).

## Decisioni dell'utente (2026-12-09)
- **Fonte curata:** il canale Telegram pubblico [Taverna Cacciatori](https://t.me/tavernacacciatori), che seleziona
  gli airdrop per soldi raccolti, team e sviluppo. I siti con liste di airdrop non sono una fonte: troppo rumore.
- **Catalogo condiviso** fra tutti i workspace. Cosa entra lo decide l'automatismo o, al massimo, l'approvazione
  dell'utente operatore. Il seguito personale (cosa farmo, con quali wallet, task fatti, costi) resta del workspace.
- **Modello di linguaggio:** sì, anche in futuro per il trading automatico; per i compiti piccoli meglio uno gratuito.
- **In corso oggi:** Variational (TGE atteso a metà dicembre), Imperial e Pacifica su Solana.

## Cosa si è verificato
- L'anteprima pubblica `t.me/s/tavernacacciatori` si legge senza login: circa 20 post per pagina, i più vecchi con
  `?before=<id>`; post in italiano, misti (novità di airdrop, aggiornamenti, claim, opinioni di mercato).
- Nessuna fonte gratuita e strutturata degli airdrop; i round di finanziamento di DefiLlama (`/raises`) sono ora a
  pagamento (HTTP 402): soldi raccolti e investitori si leggono dai post o si scrivono a mano.
- Modelli gratuiti (limiti da confermare nelle console, le fonti non concordano): Gemini Flash-Lite di Google AI
  Studio (centinaia di richieste al giorno) e Groq (circa 1.000 al giorno sui modelli di testo). Il canale pubblica
  pochi post al giorno: bastano largamente.

## Principi
- **Una scheda generica, moduli per tipo.** Ogni airdrop ha lo stesso scheletro (stato, perché è interessante,
  cronologia, task, scadenze, link); i tipi (perp DEX, testnet, quest, liquidità e punti, nodi, altro) aggiungono
  campi propri. Un perp DEX funziona a mano dal primo giorno; un adapter arriva solo per le venue usate davvero e
  con dati pubblici.
- **Il modello archivia, non decide.** Classifica il post (nuovo airdrop, aggiornamento di uno noto, claim o TGE,
  altro da ignorare) ed estrae i campi in JSON validato con Zod. Ogni scheda tiene il link al post originale.
- **Capacità, non fornitori:** il modello sta dietro una capacità con contract test (gratuito prima, a pagamento
  come riserva). Ai modelli gratuiti va **solo testo pubblico** (i post), mai indirizzi o dati dell'utente.
- **Fatti, non punteggi:** come in Discover, la scheda mostra i fatti che giustificano la scelta.

## Blocchi, uno alla volta

### A0 — Verifiche e ADR (fatto, 2026-12-09)
- Spike (fuori dal workspace) su 30–50 post reali: qualità di classificazione ed estrazione con Gemini Flash-Lite e
  con Groq, in italiano; quanto indietro leggere il canale per il primo catalogo (proposta: 6 mesi).
- API pubbliche di Pacifica, Imperial e Variational (volume, commissioni, punti per indirizzo).
- ADR: fonte curata da Telegram, capacità del modello di linguaggio, catalogo globale con seguito del workspace.
- **Serve all'utente:** una chiave gratuita di Google AI Studio (ed eventualmente di Groq).

### A1 — Catalogo e schede (fatto, 2026-12-09)
- Tabelle globali del catalogo (progetti, cronologia degli aggiornamenti, task), scritte solo da funzioni
  `SECURITY DEFINER` chiamate per conto dell'operatore; tabella del workspace per il seguito personale (stato mio,
  wallet usati, task fatti, costi, note) con RLS.
- Sezione **Airdrops** (anche nella barra in basso su telefono): elenco per stato (in farming, snapshot vicino,
  claim aperto, finito) con le prossime scadenze in cima; pagina del progetto con il perché, la cronologia dal
  canale, i task e il mio seguito.
- L'operatore crea e corregge le schede a mano.

### A2 — Inbox dal canale (fatto, 2026-12-09; senza pubblicazione automatica)
- Job del worker ogni 30 minuti: legge le pagine nuove del canale, salva i post (tabella globale), li fa classificare
  ed estrarre dal modello e prepara una **proposta**: scheda nuova, aggiornamento di una scheda esistente (nuova
  stagione, snapshot, claim aperto, TGE) o niente.
- Coda delle proposte per l'operatore: approva, corregge o scarta. Interruttore per la pubblicazione automatica
  delle proposte sicure, da accendere quando l'estrazione si è dimostrata affidabile.
- "Aggiungi da testo o link" per l'operatore, con la stessa estrazione, per airdrop arrivati da altrove.
- Fatto tutto tranne l'interruttore della pubblicazione automatica, rimandato finché l'estrazione non si è vista
  all'opera per qualche settimana (dettagli nell'ADR 0037). Il link da solo non si legge: si incolla il testo.

### A3 — Fatti del progetto (fatto, 2026-12-10)
- Token già quotato (CoinGecko), TVL e hack (DefiLlama, già letti per Earn), soldi raccolti e investitori dai post
  o a mano, età del progetto.
- Fatto leggendo la pagina dati di ogni progetto su DefiLlama, che contiene anche i round con gli investitori (non
  serve l'elenco `/raises`, a pagamento); scheda collegata per id o, in mancanza, per nome. Dettagli nell'ADR 0037.

### A4 — Attività dai miei wallet (fatto, 2026-12-10)
- Contratti o programmi del progetto sulla scheda; dallo storico già letto: ultima interazione, commissioni spese,
  costo finora, promemoria "non lo usi da N giorni".
- Fatto con 7 giorni per il promemoria; su Solana lo storico salva ora i programmi chiamati e rilegge una volta le
  transazioni salvate prima. Nello stesso blocco l'inbox raggruppa le proposte per progetto (richiesta dell'utente
  del 2026-12-10). Dettagli nell'ADR 0037.

### A5 — Perp DEX (fatto, 2026-12-10)
- Adapter per le venue usate e con API pubblica (prima Pacifica, se A0 lo conferma): volume, commissioni, PnL,
  punti; costo per punto. Variational solo come scheda, visto il TGE vicino.
- Fatto per Pacifica dalla sua API pubblica, per indirizzo, ogni ora. I punti non hanno un'API pubblica: si
  scrivono a mano nel seguito della scheda, e il costo per punto si calcola da quelli. Dettagli nell'ADR 0037.

### A6 — Claim e avvisi (fatto, 2026-12-10)
- Claim aperti segnalati dal canale e claim Merkl per indirizzo; avvisi nell'app su scadenze, snapshot e claim. Il
  canale esterno (Telegram o push) arriva con la fase degli alert. La firma dei claim dal wallet esterno
  (ADR 0007) è un passo successivo.
- Fatto: avvisi sulle schede seguite (claim, snapshot, scadenze dei prossimi 7 giorni), chiudibili, in cima alla
  pagina Airdrops e in una riga sulla home; ricompense Merkl dei wallet EVM ogni 6 ore, con il link alla pagina di
  Merkl per riscuoterle. Dettagli nell'ADR 0037.

### A7 — Riordino (richiesta dell'utente del 2026-12-10; fatto il 2026-12-10, pulizia della produzione da fare)
L'analisi della produzione ha trovato notizie attaccate alla scheda sbagliata (il modello riusava i nomi delle schede
note), doppioni non riconosciuti (Tx/TxFlow, xSTOCK/xStocks, VAR/Variational), cose che non sono airdrop (cashback,
gare di trading, rimborsi, strumenti dell'autore) ed eventi già finiti proposti come nuovi.
- **Regola:** una scheda è un progetto dove c'è qualcosa da fare (farmare o riscuotere). Una notizia diventa al più
  una riga della cronologia di una scheda esistente, mai una scheda nuova; il resto si archivia senza proposta.
- **Lettura più severa:** il modello dice per ogni progetto se è un'opportunità, una notizia o non un airdrop; il
  nome deve comparire nel post (nome, ticker o sito) o il post deve rispondere o rimandare a un post della scheda; i
  post riassuntivi aggiornano solo le schede esistenti; claim e TGE passati da più di 30 giorni non diventano schede.
- **Doppioni:** nella revisione il suggerimento "probabilmente è X" (ticker, prefisso, singolare/plurale) con il
  passaggio all'aggiornamento di quella scheda; nell'inbox l'indicazione dei gruppi simili.
- **Pagina:** "I miei airdrop", "Opportunità", "Finiti", e un riquadro su cosa l'app fa e non fa.
- **Produzione:** righe sbagliate tolte dalla cronologia e proposte aperte rilette con le regole nuove, dopo l'OK
  dell'utente sull'elenco.
- Fatto tutto tranne la pulizia della produzione, che si fa dopo il deploy; la pagina è "My airdrops",
  "Opportunities", "Ended or skipped". Dettagli nell'ADR 0037.

### A8 — Schede curate e radar (richiesta dell'utente del 2026-12-10; confermato, fatto il 2026-12-10)
Dal canale non nascono più schede: il modello gratuito smista, il radar raccoglie i candidati, le schede le scriviamo
noi dopo una ricerca, per ogni tipo di airdrop ([ADR 0038](../adr/0038-schede-curate-e-radar-degli-airdrop.md)).
- **A8a — Scheda completa.** Campi nuovi: logo, link con il tipo, priorità, rischi, data di revisione e fonti, fatti
  chiave (etichetta, valore, fonte, data), tipo dei task, requisiti (wallet, email, X, Discord, KYC), capitale e
  tempo, bozza o pubblicata (le bozze le vede solo l'operatore). Pagina della scheda rifatta attorno a questi
  blocchi; contratti e venue restano moduli facoltativi. Storico dei punti scritti a mano nel seguito.
  Fatto insieme al comando di caricamento (anticipato da A8b) e alle prime schede, Imperial e Pacifica, come bozze.
- **A8b — Caricamento delle schede.** Script che carica una scheda (JSON con il logo) come bozza con le validazioni
  dell'API, da eseguire nel container dell'API in produzione; skill del repository con la procedura di analisi e il
  modello della scheda. Prima prova: riscrivere Imperial e Pacifica.
  Fatto: lo script in A8a, la skill in `.claude/skills/airdrop-card` (scelta, ricerca, decisione, modello del JSON,
  controllo, caricamento).
- **A8c — Radar.** Candidati (uno per progetto) con i segnali dei post, stato (nuovo, da analizzare, da tenere
  d'occhio, ignorato, scheda) e note; la pagina Inbox diventa Radar, con le proposte di aggiornamento delle schede
  esistenti in cima. Le 73 proposte aperte di produzione diventano candidati.
  **Solo airdrop recenti** (richiesta dell'utente del 2026-12-10): si parte da quelli partiti da poco o con ancora
  buone possibilità di farming; quelli vecchi di mesi, già farmati da molti o con claim e TGE passati si scartano.
  Fatto: in vista i candidati nominati negli ultimi 30 giorni, quelli nominati per la prima volta da più di 90 giorni
  segnati e messi in fondo; unione con un doppione o con una scheda; lo script di caricamento chiude il candidato da
  cui nasce la scheda. Le proposte aperte diventano candidati alla prima lettura del worker dopo il deploy.
- **A8d — Prime analisi.** I candidati che l'utente segna "da analizzare" diventano bozze di scheda.
  Fatto: dopo il riordino del radar approvato dall'utente (4 unioni, 11 ignorati), TxFlow e Metric caricate come
  bozze (TxFlow ha sostituito la scheda automatica di prima, che nessuno seguiva); RE in "Watching" perché la
  stagione 2 finisce a dicembre.

### A9 — Farming prima di tutto, referral, account sul progetto (richiesta dell'utente del 2026-12-10; confermato)
Dopo la pubblicazione delle prime quattro schede: meno dati, più tracciamento di punti e interazioni; il referral
dell'utente su ogni airdrop; un posto per i wallet interni dei protocolli
([ADR 0038](../adr/0038-schede-curate-e-radar-degli-airdrop.md), sezione A9).
- **A9a — Referral e account.** Campo referral della scheda (link, codice, vantaggio) mostrato come "Join with our
  link" e usato nel task di iscrizione; account sul progetto nel seguito (etichetta + indirizzo pubblico, mai
  chiavi); il caricamento mantiene lo stato di pubblicazione quando il JSON non lo dice.
- **A9b — Pagina e lista riordinate.** "My farming" in cima (punti, settimana, nota rapida, ultima attività, giorni
  e settimane, speso, costo per punto, grafico), "Our take" corto, il resto ripiegato; nella lista i progressi e la
  nota dei punti senza aprire la scheda; avviso dopo 7 giorni senza punti annotati.
- **A9c — Storico delle interazioni.** Ogni task spuntato salvato col giorno; giorni e settimane di farming;
  cronologia "History".
- Regole di scrittura nella skill (tre frasi di perché, 3–5 rischi, circa 6 fatti) e le quattro schede ricaricate
  accorciate, con i link referral dell'utente, restando pubblicate.

### A10 — Punti letti dalle piattaforme (richiesta dell'utente del 2026-12-11; confermato)
Ricerca su Imperial, Pacifica, TxFlow e Metric ([03-lettura-dei-punti.md](../research/03-lettura-dei-punti.md)):
solo Imperial dà i punti per indirizzo senza login. Implementato in modo generico, un programma alla volta
([ADR 0038](../adr/0038-schede-curate-e-radar-degli-airdrop.md), sezione A10).
- Capacità `AirdropPointsProvider` con contract test, adapter `ImperialPoints` con fixture registrate.
- `points_source` sulla scheda, `source` ('noted' / 'read') sui punti; job del worker ogni 6 ore e subito dopo aver
  seguito la scheda, su wallet della famiglia del programma e account sul progetto.
- Pagina e lista: "Read from Imperial", niente nota a mano né avviso quando i punti sono letti.
- Skill: passo 6 della ricerca e campo `pointsSource`. Da fare dopo il deploy: ricaricare la scheda di Imperial con
  `pointsSource: "imperial"`.

- Lettura di X (a pagamento) e di altri canali; agente che cerca airdrop da solo.
- Firma dal wallet esterno e signer interno.

## Da valutare prima del SaaS
- Il canale è di un'altra persona: per mostrarne i contenuti ad altri utenti serve il suo consenso (o solo i fatti
  estratti con il link al post).

## Criteri di completamento
- Il catalogo contiene gli airdrop del canale degli ultimi mesi, con la cronologia e i link ai post.
- Un post nuovo del canale diventa una proposta entro un'ora; l'operatore la approva dal telefono a 390 px.
- Pacifica e Imperial seguiti dall'utente con task, wallet e costi.
- `pnpm check` verde, README e STATO aggiornati.
