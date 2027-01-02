# Architecture Decision Records

Ogni scelta architetturale importante ha un ADR: contesto, decisione, alternative scartate, conseguenze e **quando rivederla**.
Un ADR non si modifica dopo l'accettazione: se la decisione cambia se ne scrive uno nuovo che lo sostituisce.

| # | Titolo | Stato |
|---|---|---|
| [0001](0001-monorepo-e-tooling.md) | Monorepo e tooling | Accettato |
| [0002](0002-capacita-e-registro-fornitori.md) | Capacità e registro dei fornitori | Accettato |
| [0003](0003-identificativi-e-importi.md) | Identificativi CAIP e importi | Accettato |
| [0004](0004-multi-tenancy-rls.md) | Multi-tenancy con Row Level Security | Accettato |
| [0005](0005-fornitori-dati-v1.md) | Fornitori di dati, prima scelta | Accettato |
| [0006](0006-autenticazione-passkey.md) | Autenticazione con passkey e sessioni server-side | Accettato |
| [0007](0007-esecuzione-ibrida.md) | Esecuzione delle operazioni: modello ibrido | Accettato |
| [0008](0008-wallet-per-famiglia-worker-e-code.md) | Wallet per famiglia di reti, scoperta delle chain, worker e code | Accettato |
| [0009](0009-solana-steem-hive.md) | Solana, Steem e Hive: identificativi, verità e precisione | Accettato |
| [0010](0010-bitcoin-tron.md) | Bitcoin e Tron (e perché TON aspetta) | Accettato |
| [0011](0011-ton.md) | TON: identificativi e fornitore | Accettato |
| [0012](0012-viste-portafoglio.md) | Viste del portafoglio: valori, storico e interfaccia | Accettato |
| [0013](0013-deploy-vps-e-backup.md) | Deploy sul VPS condiviso e backup (dal 2026-12-17 attivi, scaricabili dalla pagina operatore) | Accettato |
| [0014](0014-inviti.md) | Inviti dal sito | Accettato |
| [0015](0015-aggiungere-un-dispositivo.md) | Aggiungere un dispositivo con un QR | Accettato |
| [0016](0016-nomi-e-account.md) | Nomi (ENS, SNS, TON DNS) e account Steem/Hive nell'aggiunta dei wallet | Accettato |
| [0017](0017-storico-transazioni.md) | Storico delle transazioni (EVM) | Accettato |
| [0018](0018-earn-e-posizioni.md) | Earn e posizioni | Accettato |
| [0019](0019-rendimenti-dei-pool.md) | Rendimenti dei pool DeFi (DefiLlama Yields) | Accettato |
| [0020](0020-ricerca-dei-rendimenti.md) | Ricerca dei rendimenti: coin, distanze e livelli di rischio | Accettato |
| [0021](0021-grafici-di-prezzo.md) | Grafici di prezzo dai fornitori (Binance, DefiLlama) | Accettato |
| [0022](0022-saldi-manuali.md) | Saldi inseriti a mano (Monero) | Accettato |
| [0023](0023-dogecoin.md) | Dogecoin (BlockCypher, famiglia bip122) | Accettato |
| [0024](0024-cosmos-thorchain.md) | Cosmos Hub e THORChain (LCD pubblici, staking e bond) | Accettato |
| [0025](0025-kaspa.md) | Kaspa (API della community) | Accettato |
| [0026](0026-staking-nativo-tron-solana-ton.md) | Staking nativo di Tron, Solana e TON | Accettato |
| [0027](0027-custodia-chiavi-exchange.md) | Custodia delle chiavi API degli exchange (sealed box per il worker) | Accettato |
| [0028](0028-profitti-e-perdite.md) | Profitti e perdite delle coin (costo medio, valori in dollari, euro e bitcoin) | Accettato |
| [0029](0029-litecoin.md) | Litecoin (famiglia bip122, litecoinspace.org, chiavi Ltub/Mtub) | Accettato |
| [0030](0030-cronos.md) | Cronos (dRPC per i saldi, storico dall'explorer in formato Etherscan) | Accettato |
| [0031](0031-pagina-operatore.md) | Pagina admin per l'account della piattaforma (funzione definer, senza indirizzi) | Accettato |
| [0032](0032-wallet-seguiti-smart-money.md) | Wallet seguiti e scoperta (Smart Money): Hyperliquid ed EVM, dati globali per indirizzo | Accettato |
| [0033](0033-smart-money-storie-posizionamento-contesto.md) | Smart Money: storie al posto degli ordini, posizionamento, contesto di mercato da fonti pubbliche | Accettato |
| [0034](0034-contesto-di-mercato.md) | Contesto di mercato: una serie unica da fonti pubbliche (Hyperliquid, Binance, Bybit, Deribit, Fear & Greed, stablecoin, Polymarket) | Accettato |
| [0035](0035-flussi-sempre-aperti-liquidazioni.md) | Flussi sempre aperti nel worker: le liquidazioni (Binance, Bybit, OKX) in totali orari | Accettato |
| [0036](0036-link-di-deposito-dei-pool.md) | Link di deposito dei pool (Earn): dettaglio del pool da DefiLlama, una tabella a parte controllata ogni 30 giorni | Accettato |
| [0037](0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md) | Airdrop da un canale Telegram curato, estratti da un modello di linguaggio gratuito (Gemini Flash-Lite) e approvati dall'operatore | Accettato |
| [0038](0038-schede-curate-e-radar-degli-airdrop.md) | Schede degli airdrop scritte da noi dopo una ricerca, su un modello uguale per ogni tipo; il canale alimenta un radar di candidati | Accettato |
| [0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) | Wallet gestiti dall'app per obiettivo: una frase per wallet, cifrata con la passphrase dell'utente, signer isolato con policy | Accettato (sblocco sostituito da 0041) |
| [0040](0040-sezione-agents-e-motore-delle-strategie.md) | Sezione Agents per tutti gli utenti (senza tetti della beta); strategie pronte collaudate dall'operatore, costruite da blocchi (indicatori, condizioni, ordini avanzati) in un motore a sé | Accettato |
| [0041](0041-sblocco-del-signer-della-piattaforma.md) | Signer sbloccato dall'operatore con una passphrase della piattaforma, al posto delle passphrase degli utenti | Accettato |
| [0042](0042-esecuzione-di-agents.md) | Esecuzione di Agents: libro degli ordini e swap sotto un solo gestore, chiavi di sola operatività nel signer, mandati di firma, pausa che lascia ridurre il rischio, motore con lease e riconciliazione | Accettato |
| [0043](0043-avvisi-telegram.md) | Avvisi su Telegram: un bot della piattaforma, chat legata all'utente con un codice monouso, long polling dal worker, coda nel database con anti-doppione, comandi che leggono o mettono in pausa e mai sbloccano | Accettato |
| [0044](0044-strategie-e-bot.md) | Strategie e bot: pacchetto `strategies`, bot a candela chiusa su un wallet e un mercato, mandato del bot dentro i mandati di oggi (±50%, 30 giorni), candele di Hyperliquid e Binance, backtest con periodo di verifica e per fase di mercato | Accettato |
| [0045](0045-funding-fra-piattaforme.md) | Funding fra piattaforme: due gambe opposte su cinque DEX di perpetual, prima in paper dal worker su prezzi e book veri, per reddito o per punti airdrop | Accettato |
| [0046](0046-posizioni-defi-su-solana.md) | Posizioni DeFi su Solana dalle API pubbliche dei protocolli (Kamino, Jupiter Lend), con i tassi e la salute del loro mercato; più lettori per la stessa rete, un guasto lascia stare solo i suoi protocolli | Accettato |
| [0047](0047-piano-punti.md) | Piano punti: il volume per una o più campagne airdrop (Pacifica, Arch), fatto ogni tot giorni con coppie opposte sui DEX che costano meno, scelti dal bot, entro un costo massimo; prima in paper, sulle tabelle delle prove di funding | Accettato |
| [0048](0048-funding-fra-monete.md) | Funding fra monete: ogni lunedì long le monete con il funding più basso su Binance e short quelle con il più alto, in paper su Hyperliquid con le regole congelate della ricerca 10, un job suo nel worker, sulle tabelle delle prove di funding | Accettato |
| [0049](0049-motore-e-api-per-piu-dex.md) | Più DEX nella stessa app: un banco per DEX nel motore (adapter, prezzi, limiti), un lavoratore per ogni coppia wallet-DEX, il DEX nell'indirizzo dell'API; Hyperliquid resta identico | Accettato |
| [0050](0050-conto-pacifica-nel-signer.md) | Pacifica nel signer: un pezzo per DEX, chiave per gli ordini attiva solo dopo che il limite sull'indirizzo del server è acceso e riletto, nessun invio ad altri conti, deposito controllato pezzo per pezzo | Accettato |
| [0051](0051-ordini-su-pacifica.md) | Ordini su Pacifica: ogni adapter dichiara come si comporta il suo DEX, gli stop scattati si seguono sotto il nuovo numero, un ordine senza risposta ferma il wallet e avvisa, tetto di 20 USDC finché la ricerca non è verificata | Accettato |
| [0052](0052-wallet-di-agents-dal-vivo.md) | Wallet di Agents dal vivo: mentre la pagina è aperta un controllo leggero ogni 10 secondi confronta le reti con i saldi salvati e rilegge solo quelle cambiate; freccia ↻ solo per l'operatore | Accettato |
| [0053](0053-ordini-in-attesa-a-un-altro-prezzo.md) | Ordini in attesa a un altro prezzo: spostare vuol dire sostituire, uno stop si mette prima di togliere il vecchio, gli altri ordini dopo; stop e take profit in parti, con l'ultimo stop che copre tutto fin dall'ingresso | Accettato |
| [0054](0054-bot-su-piu-dex.md) | Bot su più DEX: il DEX si sceglie all'avvio, i segnali restano sulle candele di Hyperliquid, ordini, stop e costi sono del DEX dove si opera, nessun ingresso se i due prezzi distano più dell'1%; su Pacifica solo in paper per ora | Accettato |
| [0055](0055-avvisi-su-tutto-quello-che-succede.md) | Avvisi Telegram su tutto quello che succede in Agents: posizioni aperte e chiuse con il risultato, ordini finiti male, versamenti e prelievi arrivati, fondi mossi senza l'app; bot simulati e prove del Lab in una categoria a parte | Accettato |
| [0056](0056-swap-con-indirizzo-di-deposito.md) | Swap con indirizzo di deposito: lo genera il servizio scelto e i fondi non passano mai da noi, vince chi fa arrivare di più, solo per l'operatore e senza commissione fino al parere legale | Accettato |
| [0057](0057-accesso-a-imperial.md) | Imperial: codice d'accesso di 24 ore al massimo, solo nella memoria del motore e mai quello da 30 giorni; depositi e prelievi scritti da noi e firmati solo dal signer; una posizione si chiude tutta o in parte, e un ordine contro di lei è rifiutato; il motore chiude ciò che uno stop ha lasciato aperto | Accettato |
| [0058](0058-trailing-della-piattaforma.md) | Trailing stop: lo tiene il DEX quando lo sa fare (Hyperliquid, Pacifica, Imperial), un ordine solo invece di tanti stop spostati; resta del motore per i bot e quando il DEX lo rifiuta o lo toglie | Accettato |
| [0059](0059-ichimoku-su-molte-monete.md) | Ichimoku su molte monete, solo in paper: ogni notte le 30 più scambiate, si apre il primo giorno in cui valgono tutte le condizioni e si chiude oltre la Kijun, stop di sicurezza fisso; conto e letture in comune con Crowded coins | Accettato |
| [0060](0060-arch-nell-app.md) | Arch nell'app: terzo indirizzo (Taproot) dalla stessa frase, il denaro esce solo verso lo stesso wallet o la rubrica dei prelievi, deposito dal ponte con indirizzo salvato e confrontato, ARCH procurato prima di versare; prima si prova a entrare e uscire, poi gli ordini, con la chiave rinnovata dal motore | Accettato |
| [0061](0061-prova-dell-occhio.md) | Eye test nel Lab: decisioni su grafici del passato senza moneta né data, mazzi che non cambiano più, risposte solo aggiunte, cinque condizioni lette dopo l'ultima domanda | Accettato |
| [0062](0062-filtro-bitcoin-calmo.md) | Filtro «Bitcoin calmo»: oscillazione di 30 giorni contro la mediana di 3 anni, letta una volta al giorno e solo per gli ingressi; due strategie a sé (`breakout-calm`, `support-resistance-calm`), solo in paper, accanto a quelle di oggi | Accettato |
| [0063](0063-swap-con-indirizzo-nostro.md) | Swap con indirizzo di deposito nostro: firma il signer, la strada si sceglie all'apertura e di nuovo all'arrivo del deposito, gli indirizzi dei servizi restano dove convengono, fornitori sostituibili, commissione da 0 a 10% e referral; solo operatore fino al parere legale | Accettato |
| [0064](0064-avvisi-di-trading.md) | Avvisi di trading: tre segnali con le regole della ricerca, piano scritto una volta e seguito fino alla fine allo stesso modo, preso o saltato; decide l'utente, nessun ordine | Accettato |
| [0065](0065-elenco-delle-coin-di-swap.md) | Elenco delle coin di Swap letto ogni giorno dai servizi: una coin si riconosce da rete e contratto, i suoi decimali non cambiano mai, una coin tolta resta per gli scambi già fatti; solo reti di cui si controlla l'indirizzo | Accettato |
| [0066](0066-notizie-dai-canali-telegram.md) | Notizie dai canali Telegram scelti dall'utente: un modello gratuito dice che cos'è ogni post, una regola nostra decide se tenerlo (crypto, o di grandissima importanza per il mondo); una notizia sola con più fonti, ogni scarto con il suo motivo | Accettato |
| [0067](0067-regole-grafiche.md) | Regole grafiche: ogni colore ha un nome e un solo significato in un unico file, verde solo per guadagni e long, carattere Geist, testo da 13 px; ESLint rifiuta i colori scritti a mano | Accettato |
| [0068](0068-thorchain-senza-messaggio.md) | THORChain come servizio in più: lo scambio si registra prima e si riconosce dalle ultime cifre dell'importo; niente indirizzo finché la rete non riconosce quell'importo come nostro; per tutti i conti, con la commissione pagata in RUNE al wallet dell'operatore | Accettato |

Stati: *Proposto* → *Accettato* → eventualmente *Sostituito da NNNN*.
