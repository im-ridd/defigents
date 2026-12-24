# Agents 6 — piano punti per gli airdrop dei perp DEX — piano breve

- **Stato:** confermato dall'utente il 2026-12-24, con Pacifica e Arch insieme nel blocco 6-1. **6-1 e 6-1b in produzione dallo
  stesso giorno.** L'utente ha fermato i due piani della 6-1 e avviato quello automatico (Pacifica e Arch, 2.000 dollari ogni 7
  giorni su ognuna fino al 2027-01-31, al massimo 30 USDC, tutti e tre i DEX opposti). **6-2 in produzione dal 2026-12-24.**
- **Base:** [ADR 0047](../adr/0047-piano-punti.md) (le regole del piano), [Agents 5](fase-agents-5.md) e
  [ADR 0045](../adr/0045-funding-fra-piattaforme.md) (prove di funding), [ADR 0038](../adr/0038-schede-curate-e-radar-degli-airdrop.md)
  (schede), [ADR 0040](../adr/0040-sezione-agents-e-motore-delle-strategie.md) (niente volume finto).
- **Obiettivo:** fare da soli il volume che serve per una campagna, ogni tot giorni, spendendo poco e mai oltre un massimo.
- **Regola:** prima in paper. In paper si misura **il costo**: i punti non arrivano.

## Le campagne oggi (controllate il 2026-12-24)
Servono tre cose insieme: punti in corso, API per gli ordini, regole che ammettono un bot.

| Campagna | Punti | API, regole e accesso | Nel piano |
|---|---|---|---|
| **Pacifica** | [10 milioni a settimana](https://pacifica.gitbook.io/docs/programs/points-program), formula segreta, nessuna fine annunciata | Premia il trading "organico", anche via API; i [termini](https://app.pacifica.fi/term) non vietano i bot | **Sì, 6-1** |
| **Arch** | [Season 1](https://app.arch.network/rewards) dal 2026-12-19: 250.000 a settimana, formula pubblica, nessuna fine annunciata | [API aperta ai bot](https://www.arch.network/docs/perps-api); nessun divieto trovato | **Sì, 6-1, solo in paper** |
| **Imperial** | [Season 1](https://docs.imperial.trade/imperial/points-and-referrals) dal 2026-05-20: 15.000 a settimana per il trading, nessuna fine annunciata | API sì; i [termini](https://docs.imperial.trade/legal/terms-of-service.md) ammettono i bot per iscritto | **Sì, 6-2b** (piano da confermare) |
| **RISEx** | [Season 1](https://docs.risechain.com/docs/risex/rewards/points) fino al secondo trimestre 2027 al più tardi: 200.000 a settimana, conta anche quanto si tengono le posizioni | API sì, ma i [termini](https://rise.trade/en/terms) vietano i bot non autorizzati e serve un codice d'accesso | No |
| **Reya** | [Season 2](https://docs.reya.xyz/reya-token/reya-chain-points-faqs) dal 2026-09-28: volume e posizioni aperte | API sì; accesso a ondate, secondo fonti terze | Candidata, 6-5 |
| **TxFlow** | [Season 1](https://docs.txflow.com/points/how-points-work.md) fino al primo trimestre 2027 al più tardi | API sì, ma i [termini](https://txflow.com/terms) vietano i bot senza permesso scritto | No: task a mano nella scheda |
| **Bulk** | [1 milione a settimana](https://docs.bulk.trade/bulk-exchange/aura-points) | API sì, ma i [termini](https://bulk.trade/terms) vietano i bot non autorizzati; si entra su invito | No, per ora |
| **Paradex** | [Season 3](https://docs.paradex.trade/docs/xp-referrals/xp): 4 milioni di XP a settimana | API sì; il token c'è già e nessuna conversione è promessa | No, per ora |

- **Escluse dalle loro regole**, con le frasi esatte nella [ricerca 11](../research/11-regole-sui-bot-dei-perp-dex.md): Arcus (niente
  posizioni coperte fatte per i punti), Decibel (niente automazione per gonfiare i punti), Lighter su Robinhood Chain (niente bot né
  attività fatta soprattutto per i punti), PERPTools, Ondo Perps, Antarctic e Meridian (niente bot).
- **Guardate e lasciate fuori:** GMTrade (nessun divieto, ma i punti pagano solo le commissioni spese), LeverUp (il token c'è già),
  Vest (nessun programma a punti trovato), Ethereal (chiuso, ora è Meridian).
- **Finite o ferme:** Perpl (scambi chiusi il 2026-12-17), Nado (2026-11-13), [Extended](https://docs.extended.exchange/extended-resources/points)
  (2026-11-06), [Aster](https://airdropalert.com/airdrops/aster-dex-stage-6/) (2026-03-29, fonte terza), Variational (finisce
  entro l'anno, API in accesso anticipato).

**Quanto pesa il nostro volume.** 2.000 dollari a settimana su Arch valgono circa 25 punti su 250.000 (stima dalla classifica
pubblica). Su Pacifica la nostra quota del volume è circa 100 volte più piccola. Quanto vale un punto non si sa per nessuna
delle due. Arch pubblica anche una soglia in cifre: da 1.000 dollari a settimana il moltiplicatore cresce. Pacifica no: lì il
volume è un **obiettivo nostro**, e la scheda lo dirà.

## Come funziona il piano
- **Si imposta:** le campagne (una o tutte e due), i DEX su cui possono andare le posizioni opposte, il volume a giro su ogni
  campagna, ogni quanti giorni, fino a quando, il costo massimo in tutto. Il capitale simulato lo calcola il piano: con leva 2 e il
  20% di riserva è il volume diviso 1,6, per ogni campagna.
- **Sceglie da solo i DEX (6-1b).** A ogni giro confronta tutti i DEX, coin per coin: commissioni, book e funding. Prende le coppie
  che fanno il volume richiesto al costo più basso. Può anche mettere Pacifica contro Arch: una coppia sola fa volume per tutte e
  due, con metà del denaro.
- **Cambia DEX solo se conviene:** il risparmio deve coprire lo spostamento del denaro (1 dollaro).
- **Ogni giro:** apre fino a 3 posizioni per campagna, short su un DEX e long sull'altro, e le tiene fino al giro dopo; poi le chiude
  e apre le migliori di quel momento, **su altre coin**. Chiusura e apertura fanno insieme il volume; il primo giro ne fa metà.
- **Il volume è un obiettivo, non un obbligo:** se nessuna coppia sta nella quota di costo del giro, il piano aspetta e lo scrive.
- **Costo** = tutto ciò che si è perso: commissioni, book, funding, prezzi e spostamenti, più quanto costerebbe chiudere
  adesso. Al massimo, o alla data di fine, chiude tutto e si ferma. Il controllo è ogni ora: può sforare di poco.
- **Mai** le due gambe sullo stesso DEX, la stessa coin chiusa e riaperta subito, una coppia aperta quando al giro dopo manca meno di un
  quarto di giro, o due piani sulla stessa campagna.
- **Cosa non può decidere:** se i punti valgono la spesa, perché nessuno sa quanto vale un punto; e se aggiungere un DEX nuovo, perché
  prima vanno lette le sue regole e la sua API.

**Quanto costa** un giro con 2.000 dollari di volume ogni 7 giorni (1.000 per lato, 1.250 USDC di capitale), solo commissioni a
mercato. Fra parentesi la differenza di funding annua che le copre:

| DEX opposto | Campagna Pacifica | Campagna Arch |
|---|---:|---:|
| Hyperliquid | 1,70 $ (8,8%) | 1,30 $ (6,8%) |
| Extended | 1,50 $ (7,8%) | 1,10 $ (5,7%) |
| Lighter | 0,80 $ (4,2%) | 0,40 $ (2,1%) |

Su Arch si aggiunge lo spread: 1,7 punti base su BTC ed ETH, fino a 10 sulle altre 17 coin usabili con Hyperliquid. Oggi il
funding dei due è quasi uguale sulle coin principali, quindi conviene contare su **1,5–2,5 dollari a giro** non coperti.

**Misurato con il codice** sui prezzi del 2026-12-24, book compresi e senza contare il funding: 1,7 dollari a giro fra Pacifica e
Hyperliquid, 2,3 fra Arch e Hyperliquid, 1,5 fra Arch e Lighter.

**Le due campagne insieme**, con 2.000 dollari di volume a giro su ognuna:

| Posizioni opposte | Costo di un giro | Denaro |
|---|---:|---:|
| Tutte su Hyperliquid | 3,4 $ | 2.500 USDC |
| Tutte su Extended | 3,0 $ | 2.500 USDC |
| Tutte su Lighter | 1,7 $ | 2.500 USDC |
| Pacifica contro Arch | 1,4 $ | 1.250 USDC |

**La leva** resta a 2. Con più leva serve meno denaro per lo stesso volume, ma il volume costa uguale: commissioni e book si pagano su
quanto si scambia, non sul denaro messo. Cambia il rischio: con 2x una coin deve muoversi di circa il 40% prima che si debba
chiudere, con 5x di circa il 9%.

## Blocchi
### Subito, in paper
1. **6-1 — Il piano nel Lab.** ✅ In produzione dal 2026-12-24 ([ADR 0047](../adr/0047-piano-punti.md)).
   - Regole in `packages/strategies/src/funding` accanto a quelle delle prove, passo orario dello stesso job del worker,
     avvio e pagina nel Lab: volume fatto e mancante, costo speso su massimo, coppie aperte, giri saltati, diario.
   - **Il DEX della campagna si sceglie all'avvio:** Pacifica o Arch. Per Arch c'è un lettore nuovo dei suoi dati pubblici, con
     fixture e contract test. La profondità si giudica dai prezzi del suo market maker: con il volume minimo delle prove
     (250.000 dollari al giorno) passerebbero una o due coin.
   - Stesse tabelle delle prove, nessuna migrazione. Niente signer, chiavi o fondi.
   - **Le prove in corso non cambiano:** le loro regole, i loro DEX e l'elenco di quelli a punti restano com'è, e un test lo
     dimostra. Le coppie del piano restano fuori dalla misura degli ordini limite (5-2), che altrimenti cambierebbe campione.
2. **6-1b — Il piano sceglie da solo i DEX.** ✅ In produzione dal 2026-12-24.
   - Un piano solo per tutte le campagne, contro il DEX che costa meno a ogni giro, o una campagna contro l'altra.
   - Il modulo di avvio ha le caselle dei DEX, tutte già scelte, e dice quanto denaro serve. La pagina mostra il volume su ogni
     campagna, il denaro usato, cosa ha confrontato e cosa ha scelto.
   - Nessuna migrazione. Le prove di funding non cambiano, e i due piani della 6-1 li ha fermati l'utente.
3. **6-2 — Le schede degli airdrop.** ✅ In produzione dal 2026-12-24.
   - Un task di trading può dire volume, ogni quanti giorni, fino a quando, e se lo chiede la campagna o è un obiettivo nostro
     (una migrazione; aggiornati anche il modulo della scheda e la skill `airdrop-card`).
   - Se la campagna si può automatizzare c'è **Create plan**, che apre l'avvio già compilato. Poi la scheda mostra volume e costo
     del piano, segnati *Paper* e separati dalla spesa vera.
   - Le altre campagne tengono i task da spuntare, con il motivo per cui non c'è il piano.
   - **Create plan** apre il modulo di avvio direttamente nella scheda, solo per l'operatore. Se un piano fa già volume per quella
     campagna, al suo posto ci sono volume, costo e il link al piano.
   - Scheda di **Arch**: bozza senza referral, la pubblica l'utente. Quella di **Imperial** è giusto che risulti in corso: la settimana
     di punti è aperta (il "nessuna settimana attiva" letto prima era la pagina non ancora caricata). Corretta il 2026-12-24
     con l'ok dell'utente (priorità media, bot ammessi, volume nei task), insieme al volume nei task di Pacifica e TxFlow.
   - **Dove il bot è vietato** non si aggira e non si chiede il permesso: si usano gli altri DEX (deciso dall'utente il 2026-12-24,
     [ricerca 11](../research/11-regole-sui-bot-dei-perp-dex.md)).
4. **6-2b — Imperial, terza campagna del piano.** ⏳ Voluta dall'utente il 2026-12-24; questo piano è da confermare.
   - **Lettore nuovo** dei dati pubblici di Imperial (mercati, funding, book), senza chiave, con fixture e contract test. Nessuna
     migrazione, niente signer o fondi.
   - **Quali coin:** 94 mercati su 342 sono aperti e hanno un funding; 82 hanno una controparte liquida su Hyperliquid o Lighter.
     Imperial prende i prezzi dai book di quei due, quindi la liquidità si giudica dal volume del mercato di riferimento (65 coin
     sopra i 250.000 dollari al giorno): con il volume suo ne passerebbero 7.
   - **Costo** di un giro da 2.000 dollari, solo commissioni: 0,20 $ contro Lighter, 0,90 contro Extended, 1,10 contro Hyperliquid.
     Lo spread, per ordini da 333 dollari, è 2,8 punti base in mediana e sotto 1 sulle coin principali.
   - **Le tre campagne in un piano solo:** 3.750 USDC simulati, massimo proposto 45 dollari. Le regole del piano non cambiano; i
     test coprono tre campagne insieme e che prove e piani già avviati diano lo stesso risultato di prima.
   - **Scheda:** il task da 1.000 dollari a settimana prende **Create plan**; quello da 100 dollari al giorno resta a mano, perché
     il piano tiene le coppie per giorni. Si aggiorna in produzione dopo l'ok dell'utente.
   - **Il funding di Imperial si salva dal rilascio:** le prime coppie arrivano circa tre giorni dopo.
   - **Il piano in corso non si tocca:** per avere le tre campagne insieme l'utente lo ferma e ne avvia uno nuovo.
   - **Quanto vale:** nella settimana in corso 2.000 dollari di volume valgono in media 0,24 punti su 13.200, circa 1 su 55.000 (su
     Arch 1 su 10.000).

### Dopo la verifica
5. **6-3 — Verifica del piano**, insieme a quella di Agents 5 (circa il 2027-01-20) e dopo almeno tre giri completi. Si guarda:
   costo per 1.000 dollari di volume, giri saltati, quante volte è mancato margine, quante volte ha cambiato DEX; per Arch anche i
   punti che avrebbe dato, con la formula pubblica. Decide l'utente se il costo vale i punti.
6. **6-4 — Piano con fondi veri su Pacifica.** Solo dopo 5-3 (Pacifica con fondi veri) e 5-4 (motore a due gambe), con un
   piano suo: costo massimo dentro il mandato, chiusura d'emergenza se resta una gamba sola. Qui serve il signer.
7. **6-5 — Altre campagne con fondi veri, una alla volta.**
   - **Arch**, solo se la controparte sarà più solida (vedi Rischi). Nel signer servono un tipo di firma nuovo e una chiave da
     rinnovare ogni 30 giorni.
   - **Imperial**, dopo aver chiarito i Paesi esclusi. **Reya**, se l'utente ottiene l'accesso e le regole sono chiarite.

## Il piano in paper
- **Il piano automatico è avviato** dal 2026-12-24. I due di prima li ha fermati l'utente prima che aprissero coppie. Un altro si avvia
  da **Lab → Airdrop points → New plan**, o da **Create plan** nella scheda della campagna.
- Il modulo propone 2.000 dollari a giro su ogni campagna, ogni 7 giorni, fino al 2027-01-31, al massimo 30 dollari in tutto (15 per
  campagna). Prima di partire dice quanti giri vengono, quanto volume fanno, quanto denaro serve e quanto costano le sole
  commissioni.
- **Le prime coppie arrivano quando il funding è noto da 72 ore** su tutti e due i DEX: per Pacifica dal 26–27 dicembre, per Arch dal
  27–28, perché il suo funding si salva dal rilascio della 6-1. Se è pronta una campagna sola, il piano comincia da quella. Fino ad
  allora la pagina dice *Waiting*. I giri si contano dall'avvio: con un giro ogni 7 giorni l'attesa sta dentro il primo.
- Da guardare: *Cost so far* contro il massimo, *Skipped rounds*, e nel diario perché manca una coppia.

## Scelte
**Confermate:**
1. Conta solo il volume sui DEX delle campagne.
2. Un giro ogni N giorni, cambiando coin.
3. Il piano lo vede solo l'operatore; gli altri utenti vedono nella scheda cosa chiede la campagna.
4. Il DEX opposto lo sceglie il bot a ogni giro (2026-12-24). Prima era fisso: Hyperliquid, l'unico con ordini veri già oggi. Con fondi
   veri si potrà scegliere solo fra i DEX collegati.
5. Leva fissa a 2.
6. La prova *Points* in corso resta com'è; alla verifica si legge solo il volume di Pacifica.
7. Arch insieme a Pacifica.
8. Nessun permesso chiesto ai DEX che vietano i bot; Imperial nel piano automatico (2026-12-24).

**Da fare:**
1. **Pubblicare la scheda di Arch** (l'utente). Il link referral si aggiunge quando c'è.
2. **Confermare il piano della 6-2b** (Imperial).
3. **Accesso a Reya**, facoltativo.

## Rischi
- **Punti a zero:** quasi nessuna campagna dice come tratta posizioni opposte su due DEX. Pacifica esclude le attività
  "manipolative" e tiene segreta la formula; tenere le posizioni a lungo riduce il rischio, non lo toglie.
- **Arch è fragile:** dall'altra parte c'è un solo market maker, con circa 38.000 dollari di capitale contro 428.000 di
  posizione netta, e il fondo assicurativo ne ha circa 800 (2026-12-24). I validatori sono gestiti da Arch.
- **Un DEX piccolo può chiudere:** Perpl ha annunciato la chiusura il 2026-12-10 e fermato gli scambi una settimana dopo.
- **Liquidazione di una gamba:** la simulazione chiude sotto il 15% di margine, ma non simula una liquidazione vera, né una
  gamba eseguita e l'altra no.
- **Valore ignoto:** Pacifica non ha annunciato un token, e nessuna fonte ufficiale dice che i punti di Arch lo diventeranno. Il
  costo massimo è quanto si accetta di perdere.
- **Il massimo si può superare.** Di solito di 1–2 dollari, perché il controllo è ogni ora. Di più se i prezzi dei due DEX si
  staccano: oltre il 5% la coppia si chiude, e con 333 dollari per lato sono circa 17 dollari persi in una volta.

## Non verificato
- **Imperial:** i termini escludono i residenti di alcuni Paesi, ma nelle pagine lette l'elenco non c'è. Vietano anche il wash trading.
- **Il piano nel tempo:** provato su mercati inventati e con pochi passi su prezzi veri, mai per giorni interi. È ciò che misura il
  paper.
- **Se scegliere il DEX a ogni giro conviene davvero:** dipende dal funding, e quello di Arch si conosce da poche ore.
- **Arch:** termini d'uso e Paesi esclusi non sono pubblicati.
- **Reya:** termini d'uso e Paesi esclusi non trovati; il modo di entrare viene da fonti terze.
- **Pacifica:** i termini vietano wash trading e scambi coordinati, e non dicono come trattano posizioni opposte su un altro DEX.
  Vanno riletti prima della 6-4.
