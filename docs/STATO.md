# Stato del progetto (2026-12-27)

Riepilogo di cosa c'è e di cosa resta, per riprendere il lavoro (anche in una nuova sessione). Le decisioni
motivate stanno negli [ADR](adr/README.md), i piani delle fasi in [piani/](piani/), le convenzioni in
[CLAUDE.md](../CLAUDE.md).

## Dove gira
- **Online** sul VPS condiviso con altri servizi ([ADR 0013](adr/0013-deploy-vps-e-backup.md),
  [procedura](deploy.md)). Ogni push su `main` passa la CI e viene messo online da GitHub Actions in circa 9 minuti.
  Se il deploy non parte da solo dopo una CI verde (è successo una volta), si avvia a mano da Actions → Deploy.
- Servizi: web (Next.js), API (Fastify), worker (BullMQ), signer (chiavi dei wallet gestiti, rete interna senza
  porte), engine (motore degli ordini di Agents), Postgres + TimescaleDB, Valkey.

## Cosa c'è

### Accesso e sicurezza
- Accesso con passkey, sessioni lato server, codici di recupero, riautenticazione per le azioni sensibili
  ([ADR 0006](adr/0006-autenticazione-passkey.md)); aggiungere un dispositivo con un QR ([ADR 0015](adr/0015-aggiungere-un-dispositivo.md)).
- Inviti dal sito ([ADR 0014](adr/0014-inviti.md)); audit log; multi-tenancy con RLS su ogni tabella del tenant
  ([ADR 0004](adr/0004-multi-tenancy-rls.md)).

### Wallet e reti
- Reti lette: EVM (Ethereum, Arbitrum, Base, Optimism, BNB, Polygon, Avalanche, Linea, Scroll, zkSync, Unichain,
  Cronos e altre), Solana, Steem, Hive, Bitcoin e Litecoin (indirizzi e chiavi estese, tutti i tipi di indirizzo),
  Dogecoin, Tron, TON, Cosmos Hub, Cronos POS, THORChain, Kaspa (anche kpub). Staking nativo di Tron, Solana, TON,
  Cosmos Hub e Cronos POS e bond di THORChain contati nei saldi ([piano della Fase 1b](piani/fase-1b.md)).
- Aggiunta per indirizzo o per nome: ENS, SNS, TON DNS e account Steem/Hive; se un nome vale per più famiglie si
  sceglie quale ([ADR 0016](adr/0016-nomi-e-account.md)).
- Snapshot dei saldi ogni ora; spam e token senza prezzo nascosti. Mentre un wallet nuovo viene letto, un avviso
  sotto l'intestazione dice quali reti mancano ancora.
- **Exchange in sola lettura** ([piano](piani/fase-8a-exchange.md), [ADR 0027](adr/0027-custodia-chiavi-exchange.md)):
  HTX, Binance, Bybit e OKX con chiavi API cifrate (solo il worker le apre); al momento dell'inserimento si
  rifiuta la chiave che può prelevare e avvisa se può fare trading. Le coin degli exchange prendono nome e logo da
  CoinGecko e si uniscono alle stesse coin dei wallet.
- **Saldi inseriti a mano** (Monero; [ADR 0022](adr/0022-saldi-manuali.md)): quantità e giorno di acquisto in
  "Wallets"; formano il wallet "Manual entries" e il valore nel tempo li conta da quel giorno.
- **Aggiornamento manuale** (freccia nell'intestazione, 2026-12-03; dal 2026-12-25 solo per l'operatore): chiede subito al worker saldi, prezzi e nuove
  transazioni del workspace (o del wallet scelto), poi la pagina ricarica i dati dopo 15 e 45 secondi. Al massimo
  una richiesta al minuto per workspace. Restano ai loro tempi le letture pesanti o a quota: rendimenti dei pool,
  protocolli, prezzi passati, posizioni Zerion (al massimo ogni 6 ore per wallet), scoperta delle reti (ogni giorno).
- **Tempi automatici del worker:** prezzi ogni 15 minuti, saldi ogni ora, nuove transazioni ogni 15 minuti, reti
  attive ogni giorno, posizioni ogni 6 ore, prezzi passati ogni 6 ore, rendimenti ogni ora, protocolli ogni giorno,
  candele dei grafici delle coin ogni 15 minuti, candela aperta di Binance ogni minuto.

### Agents (rilasci 1a, 1b, 2, 3 e 4, piani [1a](piani/fase-agents-1a.md), [1b](piani/fase-agents-1b.md), [2](piani/fase-agents-2.md), [3](piani/fase-agents-3.md) e [4](piani/fase-agents-4.md))
- Wallet gestiti dalla piattaforma ([ADR 0039](adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md),
  [0040](adr/0040-sezione-agents-e-motore-delle-strategie.md), [0041](adr/0041-sblocco-del-signer-della-piattaforma.md)):
  un workspace attiva Agents dopo l'avviso sui rischi, poi crea un wallet (EVM + Solana da una frase di 24 parole,
  mostrata una volta, con copia e download facoltativi, confermata riscrivendo due parole) o ne importa uno (frase o
  chiave singola). Esportazione con passkey, sfocata finché non si tocca. Nome e obiettivo (trading, airdrop,
  arbitraggio, funding, altro) modificabili; un wallet si elimina con passkey e nome riscritto, e solo quando
  i suoi bot sono fermi.
- Le chiavi stanno cifrate in `managed_keys`, che solo il ruolo del signer legge; il signer tiene in memoria solo la
  chiave della piattaforma, da quando l'operatore lo sblocca dalla pagina Admin (passkey + passphrase) finché lo
  blocca o il signer riparte. Bloccato, gli utenti vedono "Paused by the platform".
- Il deploy ricrea il signer solo quando cambia il suo codice (hash del contenuto), così non va sbloccato a ogni
  aggiornamento: verificato nei deploy del 2026-12-11.
- **Saldi (1b):** un wallet gestito attivo ha un wallet di lettura per rete (EVM, Solana) in `wallets`, collegato con
  `managed_wallet_id`: il worker lo legge come gli altri (saldi, storico, posizioni). Le letture dell'API prendono
  `group=portfolio|agents` oltre a `walletId`: la home e le altre viste contano solo i wallet che non sono di Agents.
  In Agents: valore totale con la variazione di 24 ore, valore per wallet, link al portafoglio di
  ogni rete; nel selettore e in "Wallets" un gruppo a parte, in sola lettura (si rinominano ed eliminano da
  Agents). Il riquadro Agents della home è stato tolto il 2026-12-17.
- **Wallet dal vivo ([ADR 0052](adr/0052-wallet-di-agents-dal-vivo.md), in produzione dal 2026-12-25, provato con un deposito vero):**
  mentre la pagina di un wallet è aperta il worker confronta ogni 10 secondi le sue reti con i saldi salvati e rilegge subito
  quelle cambiate; prezzi ogni minuto. Etichetta "Live" (o "Updated hourly" se le reti non rispondono) e avviso di quello che
  arriva, anche dentro "Receive".
- **Versamenti e prelievi dai DEX passo per passo** (ADR 0052, aggiornamento del 2026-12-25; in produzione dal 2026-12-25, da provare
  con un versamento e un prelievo veri): la pagina del wallet mostra "partito, confermato dalla rete, accreditato dal DEX" e "accettato dal
  DEX, arrivato nel wallet". L'arrivo lo vede il worker, anche a pagina chiusa, e resta in `agent_operations.arrived_at`.
- Un indirizzo già seguito in sola lettura, importato in Agents, passa al wallet gestito con lo storico e il suo nome;
  eliminato il wallet gestito, i suoi indirizzi tornano wallet in sola lettura della home, con lo storico.
- **Invii e prelievi (2):** rubrica degli indirizzi di prelievo (attivi dopo 24 ore), pausa del wallet e di tutto
  Agents, "Send" di coin native e token (EVM e Solana) verso un indirizzo della rubrica, confermato con la passkey:
  il worker costruisce e simula, il signer firma, il worker trasmette e segue la conferma; le ultime
  operazioni sono nella Overview. Una pagina per ogni wallet gestito (valore, coin, "Send", "Receive" con il codice QR, operazioni).
  Provato dall'utente con un invio vero il 2026-12-12.
- **Esecuzione (3, [ADR 0042](adr/0042-esecuzione-di-agents.md), fatto il 2026-12-17):**
  - **Pagina del wallet** con il valore intero (on chain + conto perp, anche nel grafico), due riquadri Spot e
    Perp che scelgono la sezione e il menu ⋯ del wallet (pausa, modifica, esportazione, eliminazione). Spot: Send,
    Receive, Swap e le schede Holdings e Activity (con dentro invii e scambi). Perp: Trade, Deposit, Withdraw, Spot ↔ Perp e le
    schede Positions, Orders, History. Le schede scorrono col dito e tengono l'altezza.
  - **Hyperliquid** (sulla mainnet): abilitazione del trading con una chiave di sola operatività che sta nel
    signer, deposito da Arbitrum e prelievo verso il wallet, ordini market e limit con leva, take profit (anche a
    scalini) e stop nativi; uscite gestite dal motore (trailing, stop a pareggio, chiusura a un'ora), Protect su
    una posizione aperta, Close di tutta la posizione o di una parte (in percentuale), rapporto rendimento/rischio
    della posizione dalle sue uscite, Cancel, Flatten del wallet e "Flatten all", guardia della liquidazione (avviso al
    10%, riduzione del 25% al 5%). Posizioni, PnL e prezzi si aggiornano ogni 5 s mentre la sezione è aperta;
    History ricostruisce le posizioni chiuse dai fill.
  - **Swap** su EVM (KyberSwap, Velora) e Solana (Jupiter): preventivo mentre si scrive, dettagli dopo Review,
    passkey; limit buy, limit sell e stop loss su qualsiasi coppia, eseguiti dal motore entro il prezzo peggiore.
  - **Firme:** ogni ordine che apre rischio sta dentro un mandato monouso scritto dopo la passkey; il signer
    controlla mandato, tetti (500 USDC per ordine, 2.000 per wallet nelle 24 ore, 20 ordini al minuto) e
    destinatari; chiudere, cancellare e ridurre passano sempre, anche in pausa.
  - **Motore** (`apps/engine`): un lease per wallet, riconciliazione con Hyperliquid, pausa e avviso se qualcun
    altro opera sul conto, riavvii senza ordini doppi.
  - **Avvisi su Telegram** ([ADR 0043](adr/0043-avvisi-telegram.md), [0055](adr/0055-avvisi-su-tutto-quello-che-succede.md)):
    collegamento dalla pagina Telegram alerts; comandi `/status` e `/pause`. Tutto quello che succede in Agents: ordini, posizioni
    aperte e chiuse con il risultato, stop e take profit, ordini rifiutati o scaduti, invii, versamenti e prelievi arrivati, fondi
    ricevuti o usciti senza l'app, swap, pause, bot live; in una categoria a parte bot simulati e prove del Lab. Per l'operatore
    signer bloccato, job che falliscono, quote dei fornitori, backup. Gli avvisi dell'ADR 0055 sono in produzione dal
    2026-12-26, da vedere con un'operazione vera.
  - Provati dall'utente in produzione con pochi dollari: perp con stop, take profit, trailing e Flatten, deposito,
    uno swap immediato su EVM. Poi, entro il 2026-12-27, il prelievo da Hyperliquid e tre swap su Solana. Da provare: limit e stop loss su uno swap.
- **Strategie e bot (4, [ADR 0044](adr/0044-strategie-e-bot.md), sviluppo finito il 2026-12-23):**
  - **Fatto:** strategie a blocchi nel pacchetto `strategies` (indicatori, condizioni, passo puro), backtest con i costi
    sulle candele di Hyperliquid e Binance, bot in paper e live nel motore, mandato del bot (±50% dal prezzo, 30 giorni) con
    rinnovo, pausa, ripresa e stop che chiude o lascia la posizione, avvisi. **Lab** (quarta scheda di Agents, solo operatore) con
    una pagina per ogni prova: a che punto è, bot, backtest; **scheda Bots** di Agents con catalogo, avvio e pagina di ogni bot.
  - **In prova, solo per l'operatore:** Trend following (4h, BTC ed ETH), Breakout e Support & resistance (1h, BTC, ETH e
    SOL, solo in paper; dal 2026-12-28 si leggono **Breakout, 3-day high** e **Breakout, nearest level**, perché comprano
    tutte e due una rottura). Bot in paper accesi al 2026-12-23: uno per strategia, su BTC. Come seguirle:
    [piano, "Le prove"](piani/fase-agents-4.md). Nessun bot live è mai partito: la prova con pochi fondi la decide
    l'utente (possibile dal 2026-12-30). Dal 2026-12-24 lo stop che segue il prezzo si muove in paper e nei backtest come nel
    live, solo a favore: **i backtest salvati prima vanno rifatti dal Lab**.
  - **Rimandato, senza data:** pubblicare una strategia. Il pulsante c'è (Lab, con la passkey, dopo 7 giorni live e
    un'operazione chiusa), ma nessuna strategia è pubblicata: nella scheda Bots gli utenti vedono solo la spiegazione delle
    prove in corso.
- **Funding fra piattaforme (5, [piano](piani/fase-agents-5.md), [ADR 0045](adr/0045-funding-fra-piattaforme.md)):** 5-1
  in produzione dal 2026-12-23, due prove avviate. Prova in paper su Hyperliquid, Pacifica, Extended, Lighter e Aster, per reddito o per punti
  airdrop: il worker fa un passo l'ora sui prezzi e book veri; una pagina per prova nel **Lab**, solo operatore. Niente
  fondi, chiavi o signer. 5-2 sviluppata il 2026-12-23: ogni mezz'ora le stesse coppie si provano anche con ordini limite
  simulati, e gli scambi veri dicono quanti si eseguirebbero (pagina **Same coin, limit orders** del Lab).
- **Piano punti per gli airdrop (6, [piano](piani/fase-agents-6.md), [ADR 0047](adr/0047-piano-punti.md)):** 6-1 e 6-1b in
  produzione dal 2026-12-24. Dal 2026-12-25 gira **un piano solo per Pacifica, Arch e
  Imperial**, avviato dall'utente, che a ogni giro sceglie da sé i DEX più convenienti; prime coppie attese dal 27 dicembre. In paper: ogni tot giorni fa
  il volume scelto su ogni campagna con coppie opposte su un altro DEX, e si ferma al costo massimo. Gira con le prove di
  funding (stesso passo ogni ora, stesse tabelle), senza cambiarle. Avvio e pagina nel **Lab** (gruppo *Airdrop points*), solo
  operatore. Niente fondi, chiavi o signer. 6-2 in produzione dallo stesso giorno: nelle schede degli airdrop il task di trading dice
  volume, ogni quanti giorni e scadenza, con **Create plan** o il motivo per cui il piano non c'è. Quali DEX vietano i bot:
  [ricerca 11](research/11-regole-sui-bot-dei-perp-dex.md). 6-2b in produzione dal 2026-12-25: Imperial è la terza campagna.
- **Funding fra monete (7, [piano](piani/fase-agents-7.md), [ADR 0048](adr/0048-funding-fra-monete.md)):** scelta dall'utente
  il 2026-12-24, è l'unica delle 26 idee della [ricerca 10](research/10-nuove-strategie.md) che passa. 7-1 sviluppata lo stesso
  giorno. In paper: ogni lunedì compra le monete con il funding più basso e vende allo scoperto quelle con il più alto, sui prezzi
  e book veri di Hyperliquid. Ha un job suo ogni ora e usa le tabelle delle prove di funding, senza cambiarle. Avvio e pagina nel
  **Lab** (**Crowded coins**, gruppo *Funding*), solo operatore. Niente fondi, chiavi o signer.
- **Ichimoku su molte monete (10, [piano](piani/fase-agents-10.md), [ADR 0059](adr/0059-ichimoku-su-molte-monete.md)):** chiesta
  dall'utente, in produzione dal 2026-12-27 (13:21 UTC). In paper: ogni notte guarda le 30 monete più scambiate su Hyperliquid, apre il
  primo giorno in cui valgono tutte e cinque le condizioni e chiude oltre la Kijun. Avvio e pagina nel **Lab** (**Ichimoku**, gruppo
  *Trading*), con la lista delle monete del giorno, solo da leggere. Solo operatore; niente fondi, chiavi o signer.
- **Ricerca 15, strategie su più timeframe e mercati (2026-12-28):** 303 versioni su monete, indici, oro, valute e azioni, più tre esperimenti
  con l'AI; [risultati](research/15-strategie-su-piu-mercati.md). Niente di nuovo da mettere nel Lab. Ichimoku regge meglio di tutte sui
  prezzi mai visti, senza passare: la prova del Lab va avanti. I bot di breakout perdono fuori da BTC, ETH e SOL: non allargarli.
- **Ricerca 16, rimbalzi dopo i movimenti bruschi (2026-12-28):** idea dell'utente, [risultati](research/16-rimbalzi-dopo-movimenti-bruschi.md) in tre
  giri. Nessuna versione passa. Nel panico estremo a 5 minuti su BTC, ETH e SOL resta un guadagno piccolo (+0,22% a operazione, 2024–2026) che
  manca la prova per poco e non si conferma sulle altre monete; i crolli come il 10 ottobre 2025 lo cancellano.
- **Ricerca 17, fasi di mercato (2026-12-28):** idea dell'utente, [risultati](research/17-fasi-di-mercato.md) con la borsa dal 1926 e Bitcoin dal 2010. Cambiare
  strategia secondo la fase non passa. Regge invece un filtro: Breakout e Support & resistance guadagnano quando BTC è calmo e perdono quando è agitato. Prova nel
  Lab proposta: [Agents 12](piani/fase-agents-12.md), confermata il 2026-12-29: filtro e due strategie nuove pronti ([ADR 0062](adr/0062-filtro-bitcoin-calmo.md)), in produzione dal 2026-12-29; i bot li avvia l'utente. [Agents 13](piani/fase-agents-13.md), il modello a 69 dati: diario delle previsioni sul PC iniziato il 2026-12-29 (dicembre: −7,6% simulato), il bot solo se passa a luglio 2027. In corso: [Agents 14](piani/fase-agents-14.md), avvisi di trading su cui decide l'utente, confermata il 2026-12-29: segnali e registro (14-1) in produzione dal 2026-12-29 ([ADR 0064](adr/0064-avvisi-di-trading.md)), Telegram e pagina (14-2) in produzione dallo stesso giorno, l'ordine già compilato (14-3) online dalle 16:03 UTC, poi gli altri segnali (14-4); dopo la [ricerca 25](research/25-figure-del-grafico.md) (fra le figure del grafico regge solo l'uscita da un canale laterale a 4 ore).
- **Ricerca 18, parametri per fase (2026-12-28):** chiesta dall'utente, [risultati](research/18-parametri-per-fase.md). 43.392 prove da 15 minuti a 1 giorno: nessuna
  versione nuova passa, per Agents 12 restano i parametri di oggi. Il filtro del mercato calmo aiuta con quasi tutti i parametri; a mercato agitato i rimbalzi
  non funzionano.
- **Ricerca 19, ingressi e gestione (2026-12-28):** chiesta dall'utente, [risultati](research/19-ingressi-e-gestione.md). Due tempi, ingresso a 5 minuti, incasso
  parziale e trailing stop: nessuno passa. Si può vincere più spesso, ma guadagnando meno. Unico indizio: trailing più largo quando si è in guadagno.
- **Ricerca 20, mercato agitato (2026-12-28):** chiesta dall'utente, [risultati](research/20-strategie-per-mercato-agitato.md) su 180 blocchi moneta-anno mai guardati. Comprare
  il panico è bocciato. Andare contro la rottura supera 6 condizioni su 7: non passa, perché sulle monete nuove dal 2024 rende zero. Provarlo in paper su BTC, ETH e SOL
  sarebbe un'eccezione, da decidere.
- **Ricerca 21, rischio rendimento sopra 1 a 3 (2026-12-28):** chiesta dall'utente, [risultati](research/21-rischio-rendimento.md). Non passa: i bot del mercato calmo hanno già circa 1 a 3,4
  nei fatti, e imporlo toglie guadagno.
- **Ricerca 22, l'Eye test fatto da Claude (2026-12-28):** chiesta dall'utente, [risultati](research/22-occhio-di-claude.md). 224 grafici anonimi, 165 operazioni: circa come il caso. La regola
  ricavata dalle risposte perde poco su 10.510 operazioni. Non passa. Seguire il movimento va meglio quando BTC è calmo, come nella ricerca 17.
- **Ricerca 23, tutti i dati a breve termine (2026-12-29):** chiesta dall'utente, [risultati](research/23-tutti-i-dati-a-breve.md). Un modello con 69 informazioni guadagna su BTC, ETH e SOL (+0,36% a operazione) e su sette
  monete grandi (+0,16%), ma perde poco sulle piccole: l'ultima prova non passa. Una prova in paper solo su BTC, ETH e SOL sarebbe un'eccezione, da decidere.
- **Prova dell'occhio (Eye test, [ADR 0061](adr/0061-prova-dell-occhio.md), 2026-12-28):** nel Lab, solo per l'operatore, anche dal telefono. Grafici del
  passato senza moneta né data, per sapere se le scelte a occhio dell'utente battono il caso. 200 domande sui rimbalzi e 200 sulle rotture; il
  verdetto si legge alla fine. Le prove si preparano con [tools/eye-test](../tools/eye-test/README.md). Pubblicato, tocca all'utente.

- **Riordino dell'app** ([piano](piani/riordino-app.md), confermato e finito il 2026-12-23): i soldi veri stanno in Overview,
  Wallets e Bots, le prove nel Lab. Gli indirizzi di prelievo stanno in Wallets e i bot si vedono anche sulla pagina del loro
  wallet; nel menu dell'account il registro è dentro Security e Telegram ha una pagina sua; Earn ha quattro schede (Airdrops dal 2026-12-28). **Lab più chiaro** (2026-12-25): riassunto in alto, tre gruppi per scopo, nomi e
  spiegazioni semplici, giorno previsto di ogni risposta, un solo **New trial**. Dal 2026-12-28 ogni scheda dice se è in
  guadagno, in perdita, un costo per i punti o solo un confronto, con la durata delle candele; in alto il totale dei soldi finti.

### Portfolio (home)
- Valore totale con grafico (1D, 7D, 30D, 90D, 1Y, All); il passato è ricostruito dallo storico delle transazioni,
  all'indietro dall'ultimo saldo che lo storico spiega ([ADR 0017](adr/0017-storico-transazioni.md)), e mai prima
  della prima transazione di ogni wallet: senza storico il valore parte dal primo giorno in cui il saldo è stato
  letto (2026-12-09, niente passato inventato). Le reti che non tornano sono segnate "approssimate" con il motivo,
  in una nota che si apre. La variazione del periodo si
  legge in percentuale o in dollari (un clic la cambia; la scelta resta sul dispositivo). Mentre i dati arrivano
  il grafico mostra una linea che si disegna, non "nessun dato".
- Un clic sul totale passa da dollari a euro a bitcoin (scelta salvata sul dispositivo) e cambia tutta la pagina:
  grafico, variazione del periodo, valori e variazioni 24h delle coin, reti, wallet, Earn, e i valori di Manage
  wallets. La variazione 24h usa il prezzo di 24 ore fa delle candele orarie dei fornitori. Cambi da EURC e BTC: ogni punto del grafico al cambio del suo momento (i prezzi passati di EURC e BTC si
  recuperano fino alla prima transazione), la variazione 24h di una coin conta anche il movimento del cambio.
- Asset raggruppati per coin (BTC con WBTC e cbBTC, STEEM con lo Steem Power, USDC di tutte le reti), con la
  pagina della coin: prezzo a linea o a candele (la scelta resta salvata sul dispositivo; candele vere di Binance per le coin principali, dell'exchange stesso per le coin tenute su un exchange, DefiLlama per gli
  altri token, aggiornate ogni 15 minuti, e ogni minuto la candela aperta di Binance: prezzo "Live";
  [ADR 0021](adr/0021-grafici-di-prezzo.md)), dove la si tiene (le tre posizioni più grandi, le altre su
  richiesta), un piccolo suggerimento di Earn che porta alle idee, ultime transazioni.
- Su telefono: barra di navigazione in basso; ordine grafico, asset, wallet e reti, attività.
- Icona dell'app (scheda del browser, schermata home, app installata) dal logo dell'utente del 2026-12-03
  (`apps/web/brand/logo-source.jpg`); un logo o ritaglio nuovo va in una cartella nuova (`public/icons/v4`), così le app
  installate riprendono l'icona.

### Analytics
- Pagina aperta dall'icona accanto al totale: composizione (coin, categorie, dove sono, quota che rende,
  concentrazione), profitti e perdite al prezzo medio di carico ([ADR 0028](adr/0028-profitti-e-perdite.md)) e
  commissioni di rete pagate ([piano](piani/fase-4b-analisi.md)).

### Activity
- Data e ora di ogni transazione con l'anno.
- Ogni swap (e scambio sul mercato interno di Steem/Hive) mostra il risultato di oggi: quanto vale ora ciò che si è
  ricevuto contro ciò che si è dato se lo si fosse tenuto ("Today −$0.38 (−3.8%) vs keeping USDC"), con il valore
  al momento dello swap nel dettaglio.
- Tornando indietro a una pagina la si ritrova com'era (liste aperte, filtri di Activity ed Explore, scheda di Earn,
  posizione dello scorrimento), per la scheda del browser aperta.
- Tutte le transazioni dei wallet, filtrabili per rete (l'elenco contiene ogni rete con transazioni). Dal
  2026-12-03 anche ricompense, power up/down, mercato interno di Steem/Hive (richiesta dell'utente): le ricompense
  sono totali giornalieri per tipo ("Delegation reward" da cur8, "Curation rewards"…). Micro-transazioni (sotto $0,05)
  nascoste a richiesta; lo spam si mostra o nasconde nello stesso elenco dal testo sotto, come i token nascosti della
  home. Lo Steem/Hive Power si legge in SP/HP (al rapporto di oggi), non in VESTS.

### Earn
- Le schede restano attaccate sotto l'intestazione mentre la pagina scorre; su telefono si passa da una scheda
  all'altra scorrendo col dito a destra e a sinistra.
- Tre schede dal [riordino](piani/riordino-app.md) del 2026-12-23: **Overview**, **Positions** (tutto ciò che è al lavoro, con
  un filtro per meccanismo: staking, deleghe, prestiti, liquidità e farming; gruppi per ecosistema,
  [ADR 0018](adr/0018-earn-e-posizioni.md)) e **Ideas**. Dal 2026-12-28 la quarta è **Airdrops**, uscita dal menu. I vecchi indirizzi delle schede continuano a funzionare.
- **Find a pool** (la vecchia scheda Explore, in Ideas sotto le idee): i pool migliori per le coin che si hanno (un pulsante per ciascuna) o per qualsiasi coin
  cercata per simbolo (BTC, CAKE…), filtrabili per rete, meccanismo, rischio accettato e dimensione del pool,
  ordinati per tasso o per dimensione; dei pool di liquidità si leggono entrambi i token da depositare;
  i farm con perdita impermanente solo con l'interruttore ([ADR 0020](adr/0020-ricerca-dei-rendimenti.md)). Sotto,
  le campagne di incentivi di Merkl pagate in token, con la data di fine. Ogni card ha come sfondo il logo della
  coin (quando lo conosciamo).
- Guadagni nel periodo al prezzo del giorno; le ricompense di contenuto di Steem/Hive sono fuori; i pagamenti di
  cur8 sono la rendita della delega, con l'APR effettivo.
- Posizioni: Steem/Hive Power (APR base della chain), posizioni DeFi su EVM da Zerion con APR da DefiLlama Yields e
  health factor di Aave letto sulla chain; su Solana i prestiti di Kamino e Jupiter Lend e i pool di Meteora, Orca e
  Raydium, con quanto contengono, le commissioni da ritirare e se sono fuori dal loro intervallo di prezzi
  ([ADR 0046](adr/0046-posizioni-defi-su-solana.md)); in Overview il valore totale in Earn e l'APR medio
  ([ADR 0019](adr/0019-rendimenti-dei-pool.md)).
- Suggerimenti di rendimento nella scheda Ideas, solo come informazione, per coin e a tre distanze: reti dove la
  coin c'è già, altre reti (bridge), stablecoin simili (swap); bridge e swap solo se rendono più di quanto c'è
  vicino; ogni protocollo con il suo livello (blue chip, consolidato, emergente con gli avvisi), da fidare o
  nascondere ([ADR 0020](adr/0020-ricerca-dei-rendimenti.md)). Contano sul tasso stabile (il minore fra oggi e la
  media a 30 giorni), scrivono salti, pool giovani e ricompense, e portano alla pagina del pool e al sito del
  protocollo. In Overview i numeri chiave, ogni meccanismo e le idee migliori ("Best idea" è il tasso stabile più
  alto fra le coin tenute). Dove DefiLlama lo conosce, il link porta direttamente alla pagina di deposito del pool
  ([ADR 0036](adr/0036-link-di-deposito-dei-pool.md)).

### Market (prima Smart Money)
- Due schede: **News** (solo per l'operatore; gli altri vedono **Overview**, con le stesse cifre senza notizie) e **Coins**.
- **Le cifre di oggi:** nove riquadri sopra un disegno dei loro dati: Bitcoin, valore del mercato, Fear & Greed, dominance, stablecoin, liquidazioni, soldi nella DeFi, scambi sui DEX, hack.
- **Segnali:** in *Coins* dal 2027-01-01, raggruppati per coin, con la loro resa. Primo esame (6 dicembre - 1 gennaio, 1.302 misurati a un giorno): hanno avuto ragione il 50% delle volte,
  e tolto l'andamento del mercato il 48%. Nessuna regola ha abbastanza casi separati per fidarsi; nessun bot e nessun avviso li usa.
- **Coins** ("Where the best traders bet"): le perp più scambiate su Hyperliquid e le altre coin tenute dai 100 migliori trader analizzati (letti ogni 15 minuti), con il
  loro lato in parole ("80% short · 12 traders"), scommessa netta, funding e prezzo; di lato il confronto con la folla. Il pannello ha segnali, folla per piattaforma,
  funding con la differenza più larga, open interest, liquidazioni e la settimana della scommessa netta. La pagina di una coin dice quanti dei migliori la tengono.
- **I singoli trader non si vedono più** (chiesto dall'utente il 2026-12-31): tolte *Following*, *Discover*, la pagina del trader, l'elenco di chi tiene una coin e i
  pulsanti *Follow*. I vecchi link portano a *Coins*. API, tabelle, wallet già seguiti e letture restano fino alla seconda misura, che decide che cosa spegnere
  ([ADR 0032](adr/0032-wallet-seguiti-smart-money.md), [0033](adr/0033-smart-money-storie-posizionamento-contesto.md)).

### Airdrops ([Fase 2](piani/fase-2.md), [ADR 0037](adr/0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md))
- Scheda **Airdrops** di Earn (fino al 2026-12-28 era una sezione del menu): catalogo uguale per tutti i workspace, diviso in
  "My airdrops" (le schede seguite), "Opportunities" (per stato: claim aperto, snapshot vicino, farming) e "Ended or
  skipped", con un riquadro che spiega cosa l'app fa e non fa.
- Pagina della scheda: perché vale, scadenze, task (una volta, ogni giorno, ogni settimana; si spuntano e si salvano
  subito), fatti (raccolto, backer, reti, costo, link, post del canale), cronologia e il **mio seguito** (stato,
  wallet usati, speso, note) visibile solo al workspace.
- L'account della piattaforma crea, corregge e cancella le schede a mano ("New card", "Edit card") e aggiunge voci
  alla cronologia.
- **Inbox** (solo account della piattaforma): il worker legge il canale ogni 30 minuti e Gemini Flash-Lite (chiave
  gratuita `GOOGLE_AI_API_KEY`, solo testo pubblico) ne fa proposte: scheda nuova o aggiornamento. L'operatore apre
  la proposta, corregge il modulo già compilato e approva (scheda + riga di cronologia) o scarta. "Add from text"
  per gli airdrop trovati altrove.
- **Fatti del progetto** (A3): ogni 6 ore e quando si salva una scheda, il worker legge da DefiLlama TVL, round con
  investitori, hack, età e token (prezzo e capitalizzazione) e li mostra nella card "Project data". La scheda si
  collega per id DefiLlama o, se manca, per nome identico.
- **Proposte per progetto:** l'inbox raggruppa i post sullo stesso progetto (stessa scheda, nome ridotto, sito proprio,
  risposta al post) e li fa approvare insieme, con una riga di cronologia per post.
- **La mia attività** (A4): l'operatore scrive i contratti o programmi della scheda; dallo storico dei wallet la card
  "My activity" mostra ultima volta usato, transazioni, commissioni e costo finora, e ricorda un progetto farmato non
  usato da 7 giorni. Su Solana lo storico ora salva i programmi chiamati e rilegge una volta le transazioni vecchie.
- **Il mio trading** (A5): l'operatore indica la venue della scheda (per ora Pacifica). Ogni ora, e subito quando il
  workspace segue la scheda, il worker legge dall'API pubblica di Pacifica i fill e l'equity dei wallet Solana usati;
  la card "My trading on Pacifica" mostra volume (totale e 7 giorni), trade, commissioni, PnL realizzato, equity e PnL
  dell'account. I punti si scrivono a mano nel seguito; la card "Cost" mostra speso totale e costo per punto.
- **Avvisi e claim** (A6): in cima alla scheda Airdrops la sezione "For you" (punti da segnare di nuovo, claim aperto, snapshot annunciato, scadenze
  dei prossimi 7 giorni sulle schede seguite; "Dismiss" per chiuderli), con le ricompense
  Merkl dei wallet EVM, lette ogni 6 ore; sulla home una riga che porta alla pagina quando c'è qualcosa da fare.
- **Riordino** (A7): una scheda nasce solo da un'opportunità (farmare o riscuotere); le notizie vanno nella cronologia
  di una scheda esistente, il resto si scarta. Una proposta si attacca a una scheda solo se il post la nomina o
  risponde a un suo post; i riassunti aggiornano solo schede esistenti; claim e TGE vecchi di oltre 30 giorni non
  creano schede. Inbox e revisione suggeriscono la scheda forse uguale ("Maybe the same as", "Review as news about").
- **Schede curate** (A8a, [ADR 0038](adr/0038-schede-curate-e-radar-degli-airdrop.md)): ogni scheda ha logo, una
  riga su cos'è, il nostro giudizio (priorità, perché vale, rischi, data di revisione), cosa serve (wallet, email,
  X, KYC…, capitale, tempo), task con il tipo (sulla chain, sul sito, social…), fatti chiave con la fonte. Le
  schede nuove sono bozze finché l'operatore non le pubblica; si caricano anche da un JSON scritto con Claude
  (`deploy/airdrop-card.sh`). Il seguito tiene lo storico dei punti, anche per gli airdrop fuori dalla chain.
- **Radar** (A8c, [ADR 0038](adr/0038-schede-curate-e-radar-degli-airdrop.md)): l'Inbox è diventata Radar. Ogni
  progetto che il canale nomina come opportunità, senza scheda, è un **candidato** che raccoglie i post su di lui;
  l'operatore lo segna "To analyze", "Watching" o "Ignored" con una nota, o lo unisce a un doppione o a una scheda.
  In vista solo i candidati nominati negli ultimi 30 giorni (quelli scoperti da poco per primi; "First named N months
  ago" su quelli vecchi); gli altri sono ripiegati. In cima le notizie per le schede che esistono già. Il worker ha
  trasformato da solo le proposte aperte di prima in candidati.
- **Farming** (A9, [ADR 0038](adr/0038-schede-curate-e-radar-degli-airdrop.md)): la scheda parte da "My farming"
  (punti e variazione della settimana, nota rapida, ultima attività, giorni e settimane di farming, speso e costo per
  punto, grafico), poi task, "Our take" corto e "History" (task spuntati e punti, giorno per giorno); il resto è in
  "More about the project". Il pulsante "Join with our link" usa il referral dell'utente, dichiarato come tale. In
  "My setup" gli account sul progetto (wallet interni, indirizzi di deposito: solo pubblici). Nella lista punti,
  task, ultima attività e "Note points" per le schede seguite, con l'avviso dopo 7 giorni senza punti.
- **Punti letti** (A10, [ADR 0038](adr/0038-schede-curate-e-radar-degli-airdrop.md)): per i programmi che li danno
  per indirizzo (oggi Imperial, [ricerca](research/03-lettura-dei-punti.md)) il worker legge i punti dei wallet e
  degli account sul progetto ogni 6 ore; la scheda dice "Read from Imperial" e non chiede di annotarli. Pacifica,
  TxFlow e Metric restano a mano (servono login o il sito stesso).

### Pagina operatore
- Solo per l'account della piattaforma ([ADR 0031](adr/0031-pagina-operatore.md)): stato della lettura di ogni
  workspace, wallet e rete, esito dei job, code, fornitori (chiamate, errori, quote) e dimensione del database.

### Dati e fornitori
- Ogni fornitore è un adapter dietro una capacità con contract test ([ADR 0002](adr/0002-capacita-e-registro-fornitori.md)):
  Alchemy e dRPC (EVM), Etherscan (storico di Ethereum, Arbitrum, Polygon e Sonic, ADR 0017; Gnosis tolta il 2026-12-16),
  explorer di Cronos (storico Cronos), Helius e RPC pubbliche (Solana), nodi Steem/Hive,
  Blockstream e mempool.space (Bitcoin), litecoinspace (Litecoin), BlockCypher (Dogecoin), TronGrid e Tronscan
  (Tron), TonAPI, LCD pubblici Cosmos (Polkachu, cosmos.directory), explorer di crypto.org (storico vecchio di
  Cronos POS), Liquify e Midgard (THORChain), API di Kaspa, Zerion (posizioni), DefiLlama e CoinGecko (prezzi),
  DefiLlama Yields (rendimenti), DefiLlama protocolli e hack (livelli di rischio), Binance e DefiLlama (candele dei
  grafici delle coin), Merkl (campagne di incentivi), Hyperliquid (classifica, conti e trade dei trader), Nansen
  (liste smart money, piano gratuito) e, per il contesto di mercato, Binance, Bybit, OKX, Coinbase, Deribit,
  alternative.me, Polymarket e CoinGecko ([ADR 0034](adr/0034-contesto-di-mercato.md)).
  Dal 2026-12-31 anche valore di tutto il mercato, soldi nella DeFi, scambi sui DEX e soldi rubati negli hack.

## Cosa resta da fare

**Le prove che toccano all'utente stanno tutte in [prove-da-fare.md](prove-da-fare.md)**, con le voci da spuntare. **Prossimo lavoro:** Arch
nell'app ([ADR 0060](adr/0060-arch-nell-app.md), accettato): il primo blocco, conto e denaro, è in produzione dal 2026-12-27 (20:40 UTC); *Enable*, versamento e prelievo riusciti con soldi veri. La riga del prelievo che restava accesa è corretta, in produzione dalle 21:11 UTC. Gli ordini, 9-6b, sono in produzione dalle 23:12 UTC dello stesso giorno e provati con ordini veri; la 9-6c, senza il tetto di 20 USDC, è pubblicata dal 2026-12-28. Uno stop vero è scattato e ha chiuso bene. Restano da vedere un ordine senza risposta e il rinnovo della chiave (metà gennaio). Referral e commissioni nostre sui DEX: [ricerca 13](research/13-referral-e-builder-code.md).

### Scadenze
- **SM-3 — test in avanti:** prima misura fatta il 2026-12-23: i trader scelti per risultati recenti e la lista di
  Nansen hanno fatto peggio di trader presi a caso ([ricerca 03](research/03-smart-money.md)). Secondo giro verso il
  2027-01-02 (`npm run smart-money-forward` in `spikes/providers`). Restano la classifica da rivedere, il copy
  simulato e la prima lettura dei risultati dei segnali di mercato ([piano](piani/fase-smart-money-2.md)).
- **Funding fra monete (Agents 7):** se la prova parte lunedì 28 dicembre 2026, le verifiche sono verso il 2027-03-29 (confronto con
  lo script della ricerca) e il 2027-06-28 (tenerla o lasciar perdere). Prima, solo se scende oltre il 20%
  ([piano](piani/fase-agents-7.md)).
- Togliere l'override di `ws` quando viem dipende da ws 8.23 o più recente; togliere gli override di vite e
  @types/node quando le versioni nuove hanno 7 giorni.

### Notizie dai canali Telegram ([ADR 0066](adr/0066-notizie-dai-canali-telegram.md))
- **Lettura e filtro (passo 5a delle [sistemazioni](piani/fase-sistemazioni.md)), pubblicati il 2026-12-29:** quattro canali letti ogni 15 minuti; lo stesso modello degli
  airdrop dice che cos'è ogni post, una regola nostra decide se tenerlo, e la stessa notizia da più canali diventa una sola. Ogni scarto ha il suo motivo.
- **La pagina (5b), 2026-12-29:** scheda *News* in Smart Money, solo per l'operatore. Prima pagina con le foto (da scorrere sul telefono), le altre notizie giorno per giorno,
  e in fondo gli scartati con il motivo (i filtri sono stati tolti il 2026-12-31 su richiesta dell'utente). La prova la fa l'utente dal vivo, senza settimana di attesa (scelta sua).
- **I canali si scelgono dall'app (5c), pubblicato il 2026-12-31:** elenco *News channels* in *Admin* (prima *Sources*, in *News*), con migrazioni 0197 e 0198. Manca la verifica dei diritti sulle immagini prima
  di aprire le notizie a tutti.

### Idee in cantiere
- **Sistemazioni dopo l'analisi dell'app** ([piano](piani/fase-sistemazioni.md)): data della home, errori che non cancellano la pagina, Swap che conosce i
  wallet, Smart Money come pagina del mercato, notizie dai canali Telegram. Blocchi 1 e 2 (data e errori) pubblicati il 2026-12-29; il resto si fa insieme alla ristrutturazione grafica.
- **Ristrutturazione grafica** ([piano](piani/ristrutturazione-grafica.md), [ADR 0067](adr/0067-regole-grafiche.md)): cinque passi. Il passo 1 (colori e carattere in un
  file solo) è pubblicato dal 2026-12-30. Il passo 2 (menu a sinistra sui computer, pagine larghe) lo stesso
  giorno. Il passo 3 (Portfolio, con Analytics, Activity, Wallets e la pagina di una coin) è pubblicato lo stesso
  giorno. Il passo 4 (Agents e trading) è confermato, in tre parti: la 4a (Overview, Wallets, pagina di un wallet) è pubblicata dal 2026-12-30; la 4b (Perp e ordine) lo stesso giorno, e l'utente prova un ordine piccolo per DEX; la 4c (Bots e Lab, con linea o candele sotto il grafico di una coin) lo stesso giorno. Dopo la 4c l'utente ha chiesto delle correzioni (un solo menu a tendina con la ricerca, grafico del perp solo dentro *Trade*, pagina del wallet riordinata sui computer): pubblicate lo stesso giorno. Del passo 5 (Earn, airdrop, account) la parte 1 (Overview, Positions e Ideas di Earn) è scritta, insieme alle sezioni più distinte chieste dall'utente (fascia scura di lato, righe sottili, posizione aperta come linea), pubblicata il 2026-12-31; la parte 2 (Airdrops) pure; la parte 3 (Security, Telegram alerts, Invite people, Admin, ingresso) è pubblicata lo stesso giorno. *Market* (la vecchia Smart Money) ha un piano confermato in quattro parti: la prima (News) è pubblicata dal 2026-12-31; la seconda (Coins) pure; *Traders* non si fa più: l'utente ha chiesto di togliere i singoli trader e *Follow* (pubblicato il 2026-12-31, con l'etichetta della liquidation guard accanto a *Trading on* e il pannello *Sources*). Anche Swap è finito: piano confermato, parte 1 (la pagina), parte 2 (*My wallets* e swap a passi) e parte 3 (pagina unica dell'operatore, *Invite and earn*, invito) pubblicate il 2026-12-31. Lo stesso giorno, nella pagina di un wallet di Agents, *Sends* e *Swaps* sono confluite in *Activity*. Earn sul telefono in una pagina sola, *Ideas* su due colonne e pagine senza sottotitoli sono pubblicati dal 2026-12-31.
  Con la 4a sono uscite alcune correzioni al passo 3 chieste dall'utente (periodo sotto i grafici, niente schede nel Portfolio sul telefono, filtro per coin in Activity, colori delle reti, scorrimento fra le schede che arriva fino in fondo).
- **Smart moves** ([piano](piani/fase-agents-11.md)): un tasto che propone mosse in un click. Ferma dal 2026-12-28 per scelta dell'utente, finché le
  strategie non sono più affinate.

### Limiti noti e lavori piccoli
- **DeFi su Solana** ([ADR 0046](adr/0046-posizioni-defi-su-solana.md)): non si leggono le ricompense da riscuotere di Kamino,
  gli altri prestiti (Save, Loopscale, marginfi…), i pool DAMM di Meteora, le farm e le posizioni bloccate di Raydium e gli
  altri DEX. Il tasso dei pool di Orca e Raydium è la media del pool. Provato solo su wallet pubblici: l'utente non ha
  posizioni lì.
- **Patrimonio della home e DeFi:** la home somma i token nei wallet, non le posizioni di Earn. Un deposito con un token di
  ricevuta (Aave) c'è, i debiti non si tolgono; un deposito senza ricevuta (Kamino Lend, Uniswap v3) manca.
- **Quote dei fornitori** (cause misurate in produzione il 2026-12-23): CoinGecko legge tutte le coin insieme, circa 25
  chiamate al giorno invece di 440, e i riavvii del worker non rileggono più le posizioni DeFi da Zerion: ne servono 52 al
  giorno per 13 wallet EVM, e con il piano Developer (2.000 al giorno, dal 2026-12-26) ne concede circa 500
  ([ADR 0005](adr/0005-fornitori-dati-v1.md)). Restano: il tetto di Alchemy, che conta 50 unità per chiamata quando una
  pagina di saldi ne costa 360; l'avviso di Nansen, che scatta sull'uso previsto.
- **Candele:** le coin senza mercato su Binance hanno dai fornitori solo prezzi, non candele vere: le candele vecchie
  di quelle coin non hanno massimi e minimi.
- **Costo dei prestiti:** dal 2026-12-23 le posizioni con debito mostrano il costo del prestito e il rendimento netto
  ([ADR 0019](adr/0019-rendimenti-dei-pool.md)). Resta ignoto nei mercati a coppie (Morpho, Fluid, Sky, Jupiter Lend)
  e nei protocolli piccoli senza pool corrispondente, che restano senza APR.
- **Earn:** "Earned" non conta gli interessi dei prestiti che crescono dentro i token di Aave (Aave mostra $0.00
  guadagnati).
- **APR base di Steem/Hive:** calcolato con la formula dell'inflazione, scarto di qualche centesimo di punto rispetto
  alla crescita misurata.
- **Riconciliazione:** Cosmos Hub ha solo i mesi che i nodi pubblici tengono (lo storico più vecchio richiederebbe
  una chiave di Mintscan; l'utente ha scelto di lasciarlo così il 2026-12-09); Solana prima del 2021 incompleta;
  Steem con un residuo di circa 0,2% del Power; Cronos EVM con circa 3 CRO di commissioni di
  transazioni fallite non lette. Tron, Cronos POS e Cronos EVM tornano dal 2026-12-09.
- **Prezzi passati di CRO e ATOM:** arrivano con il job dei prezzi passati (ogni 6 ore) dopo che uno storico nuovo
  è stato letto; fino ad allora il valore di quelle reti nel grafico parte dal primo prezzo noto.
- **Criteri di Fase 3 da verificare a mano:** ricompense Steem/Hive degli ultimi 30 giorni confrontate con
  SteemWorld e hivehub; posizioni Aave confrontate con l'interfaccia di Aave.
- **Da provare dall'utente:** il tocco sui telefoni Android nella PWA installata (correzione del 2026-12-08); gli
  exchange con le sue chiavi reali.
- **Interfaccia:** le pagine sono controllate con screenshot sul database locale; con i dati di produzione le vede
  solo l'utente.
- **Agents:** il motore serve solo i wallet con un indirizzo EVM (un wallet solo Solana non ha swap né ordini);
  a pagina aperta un token EVM mai visto dalla piattaforma si vede solo con la lettura completa (apertura della pagina, chiusura
  di Receive, giro dell'ora), e Blast solo ogni ora; la sezione Perp
  segue il mercato ogni 5 s, non in streaming; nessun dead man's switch su Hyperliquid (lo apre oltre un milione di
  volume): a motore fermo protegge lo stop nativo; i mandati li scrive l'API dopo la passkey, non sono firmati con
  la passkey (da rivedere prima di aprire Agents ad altri utenti, ADR 0042).

### Infrastruttura (decisioni dell'utente)
- **Backup del database** (Agents 4-1, 2026-12-17): ogni notte sul VPS, cifrati con la chiave age dell'operatore,
  14 giorni; si scaricano dalla pagina Admin con la passkey; avviso Telegram se mancano da più di 26 ore. Attivi
  dal 2026-12-17 (age 1.4 sul VPS, chiave post-quantum; primo ripristino provato, [deploy](deploy.md) sezione 3). Un guasto del VPS (RAID0) porta via i
  backup non scaricati.
- Manutenzione del VPS a carico dell'utente. Per il signer della Fase 6 riproporre un VPS separato.

### Fatto finora (in breve)
Fasi 0, 1 e 1b (reti, staking nativo, saldi manuali), 3 (Earn), 4 (storico e valore passato), 4b (Analytics: 4b-1
composizione, 4b-2/4b-3 profitti e perdite, commissioni di rete), 8a (exchange in sola lettura), pagina operatore,
Smart Money SM-1 e SM-2 (fino a 2h e a Discover in una sola lista), Agents 1a (wallet gestiti senza invii), 1b (loro saldi), 2 (invii e prelievi), 3 (esecuzione su Hyperliquid e swap) e 4 (strategie e bot, in prova e non pubblicate), Airdrops A0, A1 (catalogo e schede), A2 (inbox dal canale), A3 (fatti del progetto), A4 (attività dai wallet), A5 (trading su Pacifica, costo per punto), A6 (avvisi e ricompense Merkl), A7 (riordino), A8 (schede curate, radar, skill per le analisi, prime schede), A9 (farming in cima, referral, account sul progetto, storico delle interazioni) e A10 (punti letti da Imperial). I dettagli stanno nei piani e negli ADR.

### Prossime fasi (roadmap del [brief](PROJECT_BRIEF.md))
1. **SM-3** (vedi Scadenze): messo da parte dall'utente il 2026-12-23.
2. **Airdrops ([Fase 2](piani/fase-2.md))**: A0–A10 fatti (schede curate, radar, skill `airdrop-card`, quattro schede pubblicate; A9: farming in cima, referral, account sul progetto, storico; A10: punti letti da Imperial). Restano l'interruttore della pubblicazione automatica
   (ormai superato dal radar, da togliere dal piano), la firma dei claim dall'app (ADR 0007) e gli avvisi fuori dall'app (fase degli
   alert).
3. **Agents** ([ADR 0039](adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md),
   [ADR 0040](adr/0040-sezione-agents-e-motore-delle-strategie.md)): wallet gestiti per tutti gli utenti, strategie
   curate dall'operatore, motore a sé. Rilasci **1a** (wallet senza invii) e **1b** (saldi) fatti il 2026-12-11;
   **invii e prelievi** ([piano Agents 2](piani/fase-agents-2.md)) il 2026-12-12; **esecuzione**
   ([piano Agents 3](piani/fase-agents-3.md), [ADR 0042](adr/0042-esecuzione-di-agents.md) accettato) il
   2026-12-17; **strategie e bot** ([piano Agents 4](piani/fase-agents-4.md),
   [ADR 0044](adr/0044-strategie-e-bot.md) accettato), sviluppo finito il 2026-12-23: le prove delle strategie vanno
   avanti per conto loro (4-10a) e la pubblicazione è rimandata senza data (4-10b). **In corso: Agents 5**, funding fra
   piattaforme ([piano](piani/fase-agents-5.md), confermato il 2026-12-23): 5-1 (bot in paper) in produzione, 5-2 (ordini
   limite simulati) sviluppata; ora la verifica dopo circa quattro settimane di prova. **Agents 6**, piano punti per gli
   airdrop dei perp DEX ([piano](piani/fase-agents-6.md), confermato il 2026-12-24): 6-1 e 6-1b (piano in paper che
   sceglie da solo i DEX) in produzione, piano automatico avviato; 6-2 (schede degli airdrop) in produzione; 6-2b
   (Imperial come terza campagna) in produzione dal 2026-12-25; poi la verifica insieme a quella di Agents 5. Ai DEX che
   vietano i bot non si chiede il permesso: si usano gli altri.
   **Agents 7**, funding fra monete ([piano](piani/fase-agents-7.md), scelto il 2026-12-24): 7-1 (prova in paper) sviluppata; la
   avvia l'utente, poi le verifiche a 13 e 26 settimane.
   **Agents 8**, Pacifica con ordini veri, a mano e con i bot ([piano](piani/fase-agents-8.md), confermato il 2026-12-25): fatto il
   controllo senza fondi (8-1, nessun blocco visto dal VPS); la 8-2, l'app con più DEX, è in produzione
   dallo stesso giorno (Hyperliquid identico, [ADR 0049](adr/0049-motore-e-api-per-piu-dex.md)). La 8-3, signer e conto Pacifica
   ([ADR 0050](adr/0050-conto-pacifica-nel-signer.md)), è in produzione
   dallo stesso giorno: signer sbloccato e trading attivato, mancano deposito e prelievo dell'utente con 15–20 USDC. La 8-4, gli ordini
   a mano ([ADR 0051](adr/0051-ordini-su-pacifica.md)), è in produzione dallo stesso giorno e provata con i primi ordini
   veri. In produzione dallo stesso giorno, da provare con ordini veri: la 8-4c, che corregge ciò che la prova ha mostrato (take profit di *Protect*, tetto
   di 20 USDC, guardia della liquidazione secondo la leva), e la 8-4d, apertura e gestione come sui DEX su Hyperliquid e Pacifica
   ([ADR 0053](adr/0053-ordini-in-attesa-a-un-altro-prezzo.md)). In produzione dal
   2026-12-26: la 8-5a, bot in paper su Pacifica con i segnali di Hyperliquid ([ADR 0054](adr/0054-bot-su-piu-dex.md)). Poi la 8-5b, i
   bot live su Pacifica, dopo il primo bot live su Hyperliquid. Sostituisce la 5-3 di Agents 5.
   **Agents 9**, trading su TxFlow, Imperial e Arch ([piano](piani/fase-agents-9.md)), confermato il 2026-12-26: la 9-1, TxFlow sulla
   rete di prova, è fatta. Sulla rete vera TxFlow vuole un'autorizzazione, che chiede l'utente. 9-3 fatta: l'[ADR 0057](adr/0057-accesso-a-imperial.md)
   su Imperial è accettato. 9-4 in produzione dal 2026-12-26: deposito e *Enable* riusciti, i primi due ordini veri rifiutati perché
   Imperial a mercato vuole i dollari e non le monete. Corretto lo stesso giorno, e il primo ordine è stato eseguito e ritrovato.
   Poi rifiutati la chiusura e gli stop aggiunti a posizione aperta (mancava il valore della posizione): corretti, e dalle 22:11 UTC
   tutto il giro è riuscito. La 9-4b, il trailing tenuto dal DEX ([ADR 0058](adr/0058-trailing-della-piattaforma.md)), è confermata e il codice è fatto
   il 2026-12-27: in produzione dalle 09:12 UTC e provata lo stesso giorno con ordini veri sui tre DEX. Il motore però ha chiuso più del
   dovuto dopo un trailing su una parte della posizione: corretto lo stesso giorno (ADR 0058, punto 5). Con lo stesso
   rilascio: la riga di versamenti e prelievi non resta più in attesa a soldi arrivati ([ADR 0052](adr/0052-wallet-di-agents-dal-vivo.md)). La 9-4c, Imperial senza
   il tetto di 20 USDC e con chiusure in parte e aggiunte, è in produzione dal 2026-12-27 (16:57 UTC) e provata lo stesso giorno con ordini veri. La 9-5 è fatta
   il 2026-12-27 per la parte possibile: la rete di prova dei perp di Arch è spenta, quindi firme, transazioni e ricerca degli ordini sono
   state controllate su dati pubblici veri, e tornano. La 9-6, Arch nell'app, ha il suo [ADR 0060](adr/0060-arch-nell-app.md), accettato
   il 2026-12-27: la 9-6a, conto e denaro senza ordini, è in produzione dallo stesso giorno (20:40 UTC, migrazioni 0159-0160). *Enable*
   è riuscito al primo colpo e Arch ha dato l'ARCH. Versamento e prelievo veri riusciti lo stesso giorno. La 9-6b, gli ordini, è
   in produzione dal 2026-12-27 (23:12 UTC, migrazioni 0161-0162, signer invariato), provata con ordini veri il 27 e il 28 dicembre. La 9-6c
   toglie il tetto di 20 USDC (2026-12-28).
   **Agents 10**, Ichimoku su molte monete ([piano](piani/fase-agents-10.md), confermato il 2026-12-27,
   [ADR 0059](adr/0059-ichimoku-su-molte-monete.md)): la 10-1, regole e job, e la 10-2, avvio, pagina e lista nel Lab, sono in
   produzione dal 2026-12-27 e avviata dall'utente alle 13:33 UTC. La prima notte (28 dicembre, 00:08 UTC) si controlla nel diario,
   insieme ai primi ordini di Agents 7.
   Le Fasi 6 (Signer) e 7 (Strategie) del brief confluiscono qui; anche la delta neutral sul funding (idea
   dell'utente del 2026-12-06, serie del funding già in `market_metrics`, [ADR 0034](adr/0034-contesto-di-mercato.md)).
4. **Migliorie da aggiungere poco alla volta** (l'utente il 2026-12-11 le ha tolte dai prerequisiti degli invii;
   i limiti mensili dei fornitori si affrontano quando li si raggiunge):
   - **avvisi Telegram**: il blocco 3-1 di Agents 3 ([ADR 0043](adr/0043-avvisi-telegram.md)) ha messo il bot, il
     collegamento dalla pagina Security, la coda e i primi avvisi; dal 2026-12-26 avvisano di tutto quello che succede in
     Agents ([ADR 0055](adr/0055-avvisi-su-tutto-quello-che-succede.md)). Da aggiungere con lo stesso meccanismo: prezzi;
     scadenze e claim degli airdrop; health factor; segnali Smart Money;
   - **staging con le testnet** sullo stesso VPS (ha risorse in abbondanza: 8 core, 62 GB di RAM, oltre 500 GB
     liberi al 2026-12-11), con piano da confermare;
   - **monitoraggio e raccolta degli errori**, con avviso all'operatore.
5. **Conti sui perp DEX** per i wallet della home dove la piattaforma li espone per indirizzo (Hyperliquid,
   Pacifica…): per i wallet di Agents c'è già il conto Hyperliquid (Agents 3).
6. **Earn completo** per Agents: costo dei prestiti, prestiti e pool di liquidità su Solana fatti il 2026-12-23. Resta
   la parte che agisce: l'agente deve poter depositare, mettere in staking e ritirare.
7. Analisi "belle da avere": rendimento contro BTC/ETH (voluto), soldi fermi, rischio (volatilità, drawdown,
   correlazioni). Guida per i nuovi utenti.
8. **Swap con indirizzo di deposito** ([piano](piani/fase-swap.md), [ADR 0056](adr/0056-swap-con-indirizzo-di-deposito.md)), chiesto
   dall'utente il 2026-12-26: come FixedFloat, ma l'indirizzo lo genera il servizio più conveniente e i fondi non passano da noi. Piano
   confermato lo stesso giorno. S-1a (preventivi da cinque servizi) e S-1b (un giro ogni ora per sette
   giorni, tabella `swap_quote_samples`, si accende con `SWAP_QUOTES=on`) in produzione dal 2026-12-26; l'ultimo giro della settimana è il 2 gennaio 2027 alle
   15:20 UTC, poi S-1c, il risultato. Nel Lab c'è la pagina che mette a confronto tutte le strade, anche quelle dai nostri wallet, con quanto
   paga l'utente e quanto resta a noi. **S-2a** ([piano](piani/fase-swap-2.md)) in produzione dal 2026-12-28: pagina
   **Swap** nel menu, solo per l'operatore, con preventivi veri e senza indirizzo di deposito. **S-2b**, l'indirizzo di deposito con NEAR Intents
   e Relay, e **S-2c**, stato, rimborsi, avvisi su Telegram e percentuale scelta dall'operatore, in produzione dal 2026-12-29
   (10:47 UTC); mancano la prova su Relay e un rimborso ([elenco](prove-da-fare.md)). Commissione scelta dall'operatore da 0 a 10%, ora all'1% netto per noi. Apertura ad altri e commissione solo dopo un parere legale.
   **In corso:** indirizzo nostro e firma nostra ([piano S-3](piani/fase-swap-3.md), [ADR 0063](adr/0063-swap-con-indirizzo-nostro.md)), confermati
   dall'utente il 2026-12-29 dopo la [ricerca 24](research/24-swap-e-aggregatori-onchain.md): 19 fornitori a confronto. S-3a, i fornitori nuovi
   solo con i prezzi: prima parte in produzione dal 2026-12-29 (11:55 UTC); seconda parte (fornitori da accendere e spegnere, esclusione di chi non
   risponde, confronto senza data di fine) in produzione dal 2026-12-29 (13:25 UTC), con il prezzo di Relay corretto. I primi due scambi veri dell'utente sono arrivati lo stesso giorno.
   Il **referral**, una fetta della nostra commissione a chi porta un utente, è il blocco S-3e: l'app tiene il conto, l'operatore paga a mano.
   **Adesso:** tutte le reti e le coin dei servizi e una pagina più semplice ([piano S-4](piani/fase-swap-4.md)), confermato dall'utente il
   2026-12-29. S-4a, la pagina nuova, in produzione dal 2026-12-29 (14:37 UTC). S-4b, circa 275 coin su 54 reti lette ogni
   giorno dagli elenchi dei servizi ([ADR 0065](adr/0065-elenco-delle-coin-di-swap.md)): in produzione dal
   2026-12-29 (16:03 UTC). S-4c, primo gruppo (Sui, Aptos, Cardano, Zcash, Bitcoin Cash, Dash), e la pagina ridisegnata per il computer:
   in produzione dal 2026-12-29 (19:18 UTC), 295 coin su 61 reti. S-4d, i token più usati (per esempio WBTC su Arbitrum) e la ricerca di tutti gli
   altri per nome o contratto; la pagina propone solo coppie che si scambiano davvero: in produzione dal 2026-12-29
   (21:15 UTC), 377 coin su 61 reti. **Corregge anche un errore online da S-4b:** a un indirizzo di deposito Relay accetta solo
   poche coin per rete, e la pagina ne faceva mandare anche altre (per esempio POL su Polygon o AVAX su Avalanche), che si possono
   perdere. Nessuno scambio aperto finora passava da Relay. NEAR, Starknet, XRP e Stellar (questa solo in
   ricezione): in produzione dal 2026-12-29 (22:25 UTC), 369 coin offerte su 64 reti.
   S-3b, la firma dei nostri indirizzi, e S-3c, il giro completo con le pagine: in produzione dal 2026-12-30 (11:15 UTC) su Ethereum, Arbitrum e
   Solana, solo per l'operatore e senza commissione. Mancano gli scambi veri dell'utente ([prove](prove-da-fare.md), 3e; [piano S-3](piani/fase-swap-3.md)).
   Con la stessa pubblicazione gli swap Solana di Agents chiedono a Jupiter il formato attuale, che dal 1° febbraio 2027 non sarà più quello predefinito.
   WBTC su Arbitrum (e ogni altra coin delle nostre reti) si può anche mandare: in produzione dal 2026-12-30 (12:44 UTC). I **referral** (S-3e-1),
   link, conto per persona e pagina di chi pagare: in produzione dal 2026-12-30. S-3e-2: il gas dei depositi in token
   lo paga l'utente e torna al wallet del gas (commissione a zero), pubblicata il 2026-12-30. S-3e-2b, il pulsante dell'operatore che cambia
   quei centesimi in gas, è in produzione dal 2026-12-30 (18:39 UTC).
   **S-3f**, il costo vero di ogni nostra transazione e il perché delle attese, in produzione dal 2026-12-30 (19:43 UTC).
   Il primo scambio firmato da noi è riuscito il 2026-12-31 (20 USDC → ETH su Arbitrum, 40 secondi). **S-3g**, il gas avanzato che torna al
   wallet del gas, è in produzione dal 2026-12-31 (11:53 UTC): rientrati da soli gli avanzi dei due scambi già fatti (0,074 $).
   Il primo scambio su Solana è riuscito il 2027-01-01 (15 USDT → SOL, 36 secondi). **S-3h**, niente briciole sugli indirizzi di Solana: il conto del token lo
   apriamo noi, alla fine si chiude tutto e l'indirizzo resta a zero; il preventivo conta solo i costi che non tornano. In produzione dal
   2027-01-01 (20:49 UTC) e provato lo stesso giorno: 5 USDT → SOL, e i due indirizzi usati sono a zero.
   **S-3j**, la commissione vera: in produzione dal 2027-01-02 (00:01 UTC). Il primo scambio
   con la commissione (stesso giorno) è andato bene. **S-6** ([piano](piani/fase-swap-6.md), confermato): la commissione dritta ai wallet dell'operatore, il gas al wallet
   del gas, e la pagina che dice dove sono i soldi. Scritto, da pubblicare; poi il signer va sbloccato una volta.
   **S-3k**, in produzione dal 2027-01-02 (00:45 UTC): nel confronto conta anche il gas che torna a chi manda SOL o ETH;
   Swap e *Market* → *News* sono per tutti i conti; ci si può iscrivere senza invito, se l'operatore accende l'interruttore (da fare quando il sito sarà chiuso agli utenti interni).
   **S-3l**: un importo troppo piccolo ora dice il minimo vero, quando il servizio lo comunica. Più avanti, chiesto dall'utente il 2027-01-02:
   proporre lo scambio in due passi quando conviene ([piano](piani/fase-swap-3.md), "Dopo, solo se i numeri lo chiedono").
   **S-7, THORChain** ([piano](piani/fase-swap-7.md), [ADR 0068](adr/0068-thorchain-senza-messaggio.md)): un servizio in più, anche per TRX → LTC sotto i
   100 $. Scritto il 2027-01-02, per tutti i conti e con la commissione da quando l'operatore salva il suo indirizzo THORChain. Da provare con soldi veri.
   Con la stessa pubblicazione di S-3k è uscito **S-5c**: i referral contano per link, senza i 12 mesi, e solo se l'operatore approva il link. Il resto di
   [Swap senza conto](piani/fase-swap-5.md) è una proposta da confermare.
9. **Più avanti:** approval e sicurezza dei wallet (revoca dei permessi, token a rischio), operazioni manuali dal
   wallet esterno (WalletConnect), coin nuove su richiesta degli utenti, export CSV e report fiscale come servizio
   in più (alla fine), Fase 5 Radar, Fase 9 SaaS. Scartati: NFT.

## Come ripartire in una nuova sessione
1. Leggere [CLAUDE.md](../CLAUDE.md), il [brief](PROJECT_BRIEF.md) e questo file.
2. Per una fase nuova: piano breve in `docs/piani/` da far confermare all'utente, poi un blocco alla volta, con un
   commit e un push per blocco.
3. Prima di dichiarare finito: `npx turbo run lint typecheck --concurrency=2`, `npx turbo run test --concurrency=1`,
   `npx prettier --check .` e `pnpm build` (sul PC con poca RAM `pnpm check` può esaurire la memoria).
4. Prima di ogni commit: nessun segreto, indirizzo o nome di wallet dell'utente nel diff; mai `.env`, mai
   `apps/web/AGENTS.md` (generato da Next).
