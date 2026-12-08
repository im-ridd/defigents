# Stato del progetto (2026-12-06)

Riepilogo di cosa c'è e di cosa resta, per riprendere il lavoro (anche in una nuova sessione). Le decisioni
motivate stanno negli [ADR](adr/README.md), i piani delle fasi in [piani/](piani/), le convenzioni in
[CLAUDE.md](../CLAUDE.md).

## Dove gira
- **Online su https://defigents.example.com**, sul VPS condiviso con altri servizi ([ADR 0013](adr/0013-deploy-vps-e-backup.md),
  [procedura](deploy.md)). Ogni push su `main` passa la CI e viene messo online da GitHub Actions in circa 9 minuti.
  Se il deploy non parte da solo dopo una CI verde (è successo una volta), si avvia a mano da Actions → Deploy.
- Servizi: web (Next.js), API (Fastify), worker (BullMQ), Postgres + TimescaleDB, Valkey.

## Cosa c'è

### Accesso e sicurezza
- Accesso con passkey, sessioni lato server, codici di recupero, riautenticazione per le azioni sensibili
  ([ADR 0006](adr/0006-autenticazione-passkey.md)); aggiungere un dispositivo con un QR ([ADR 0015](adr/0015-aggiungere-un-dispositivo.md)).
- Inviti dal sito ([ADR 0014](adr/0014-inviti.md)); audit log; multi-tenancy con RLS su ogni tabella del tenant
  ([ADR 0004](adr/0004-multi-tenancy-rls.md)).

### Wallet e reti
- Reti lette: EVM (Ethereum, Arbitrum, Base, Optimism, BNB, Polygon, Avalanche, Linea, Scroll, zkSync, Unichain e
  altre), Solana, Steem, Hive, Bitcoin (xpub/ypub/zpub, tutti i tipi di indirizzo), Tron, TON.
- Aggiunta per indirizzo o per nome: ENS, SNS, TON DNS e account Steem/Hive; se un nome vale per più famiglie si
  sceglie quale ([ADR 0016](adr/0016-nomi-e-account.md)).
- Snapshot dei saldi ogni ora; spam e token senza prezzo nascosti.
- **Saldi inseriti a mano** (Monero; [ADR 0022](adr/0022-saldi-manuali.md)): quantità e giorno di acquisto in
  "Manage wallets"; formano il wallet "Manual entries" e il valore nel tempo li conta da quel giorno.
- **Aggiornamento manuale** (freccia nell'intestazione, 2026-12-03): chiede subito al worker saldi, prezzi e nuove
  transazioni del workspace (o del wallet scelto), poi la pagina ricarica i dati dopo 15 e 45 secondi. Al massimo
  una richiesta al minuto per workspace. Restano ai loro tempi le letture pesanti o a quota: rendimenti dei pool,
  protocolli, prezzi passati, posizioni Zerion (al massimo ogni 6 ore per wallet), scoperta delle reti (ogni giorno).
- **Tempi automatici del worker:** prezzi ogni 15 minuti, saldi ogni ora, nuove transazioni ogni 15 minuti, reti
  attive ogni giorno, posizioni ogni 6 ore, prezzi passati ogni 6 ore, rendimenti ogni ora, protocolli ogni giorno,
  candele dei grafici delle coin ogni 15 minuti, candela aperta di Binance ogni minuto.

### Portfolio (home)
- Valore totale con grafico (1D, 7D, 30D, 90D, 1Y, All); il passato è ricostruito dallo storico delle transazioni,
  all'indietro dall'ultimo saldo che lo storico spiega ([ADR 0017](adr/0017-storico-transazioni.md)). Le reti che
  non tornano sono segnate "approssimate" con il motivo, in una nota che si apre. La variazione del periodo si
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
  richiesta), un piccolo suggerimento di Earn che porta alla scheda giusta, ultime transazioni.
- Su telefono: barra di navigazione in basso; ordine grafico, asset, wallet e reti, attività.
- Icona dell'app (scheda del browser, schermata home, app installata) dal logo dell'utente del 2026-12-03
  (`apps/web/brand/logo-source.jpg`); un logo o ritaglio nuovo va in una cartella nuova (`public/icons/v4`), così le app
  installate riprendono l'icona.

### Activity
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
- Schede per meccanismo: Overview, Staking, Deleghe, Prestiti, Liquidità e farming, con i gruppi per ecosistema
  ([ADR 0018](adr/0018-earn-e-posizioni.md)).
- Scheda **Explore**: i pool migliori per le coin che si hanno (un pulsante per ciascuna) o per qualsiasi coin
  cercata per simbolo (BTC, CAKE…), filtrabili per rete, meccanismo, rischio accettato e dimensione del pool,
  ordinati per tasso o per dimensione; dei pool di liquidità si leggono entrambi i token da depositare;
  i farm con perdita impermanente solo con l'interruttore ([ADR 0020](adr/0020-ricerca-dei-rendimenti.md)). Sotto,
  le campagne di incentivi di Merkl pagate in token, con la data di fine. Ogni card ha come sfondo il logo della
  coin (quando lo conosciamo).
- Guadagni nel periodo al prezzo del giorno; le ricompense di contenuto di Steem/Hive sono fuori; i pagamenti di
  cur8 sono la rendita della delega, con l'APR effettivo.
- Posizioni: Steem/Hive Power (APR base della chain), posizioni DeFi su EVM da Zerion con APR da DefiLlama Yields e
  health factor di Aave letto sulla chain; in Overview il valore totale in Earn e l'APR medio
  ([ADR 0019](adr/0019-rendimenti-dei-pool.md)).
- Suggerimenti di rendimento dentro ogni scheda, solo come informazione, per coin e a tre distanze: reti dove la
  coin c'è già, altre reti (bridge), stablecoin simili (swap); bridge e swap solo se rendono più di quanto c'è
  vicino; ogni protocollo con il suo livello (blue chip, consolidato, emergente con gli avvisi), da fidare o
  nascondere ([ADR 0020](adr/0020-ricerca-dei-rendimenti.md)). Contano sul tasso stabile (il minore fra oggi e la
  media a 30 giorni), scrivono salti, pool giovani e ricompense, e portano alla pagina del pool e al sito del
  protocollo. In Overview i numeri chiave, ogni meccanismo e le idee migliori.

### Smart Money
- Sezione per guardare trader bravi e le loro mosse ([ADR 0032](adr/0032-wallet-seguiti-smart-money.md)); i
  wallet seguiti sono di altri e non contano mai nel portfolio. Quattro schede (Overview, Following, Discover,
  Coins; SM-2e, SM-2f e SM-2g), ogni dato in un solo posto; i dettagli si aprono in pannelli dal basso e le spiegazioni
  dietro un'icona "i". Le schede restano montate una volta aperte, così passare dall'una all'altra non scatta.
- **Overview** (scheda d'apertura): striscia dell'umore del mercato (tendenza di BTC ed ETH, Fear & Greed,
  stablecoin, volatilità attesa, domanda USA dal premium di Coinbase, skew delle opzioni su Deribit, liquidazioni delle 24 ore, Fed), segnali di adesso raggruppati per coin (tutti e la loro resa in un
  pannello), trader migliori contro folla sulle cinque maggiori, le ultime 24 ore dei wallet seguiti.
- **Coins** ("Where the best traders bet"): le perp più scambiate su Hyperliquid e le altre coin tenute dai trader
  migliori, con il loro lato in parole ("80% short · 12 traders"), le scommesse più grosse per prime; il pannello
  della coin ha prezzo, segnali, folla per piattaforma (anche OKX), funding su nove piattaforme con la differenza
  più larga, open interest totale per piattaforma, chi la tiene (con "Follow") e la settimana della scommessa netta
  (verde long, rosso short).
- **Following**: striscia dei wallet seguiti (fino a 30; un tocco filtra il feed su quel trader, "+" ne segue un
  altro) e sotto il feed, con le scelte in un solo pannello di filtri.
- **Discover**: candidati dalla classifica di Hyperliquid con tre lenti (costanti nel tempo, migliori del mese,
  liste smart money di Nansen), scelte nello stesso pannello dei filtri per dimensione, stile e direzione; bot e
  market maker nascosti di default.
- **Feed a storie** ([ADR 0033](adr/0033-smart-money-storie-posizionamento-contesto.md)): gli ordini di un trader
  sulla stessa coin, a meno di 4 ore l'uno dall'altro, sono una storia (aperto, aumentato, ridotto, chiuso, girato)
  con valore, peso sul conto, leva, prezzo medio, PnL o commissioni e come è andata da allora. Di default solo le
  storie che pesano sul trader; il riassunto delle 24 ore sta in Overview. "All transactions"
  mostra ancora ogni ordine, swap e trasferimento, con i filtri per tipo e valore. Le storie anche nella pagina del
  trader.
- **Posizionamento** (in Coins): i 100 migliori trader analizzati (letti ogni 15 minuti) e i wallet seguiti, long e
  short, esposizione netta, variazione a 24 ore e 7 giorni. La pagina della coin ha la sua scheda "Smart money".
- **Wallet seguiti**: conto Hyperliquid, PnL a 7 e 30 giorni e token EVM.
- **Pagina del trader**: curva del PnL o del conto, posizioni aperte, analisi, etichette, token, gestione.

### Dati e fornitori
- Ogni fornitore è un adapter dietro una capacità con contract test ([ADR 0002](adr/0002-capacita-e-registro-fornitori.md)):
  Alchemy e dRPC (EVM), Helius e RPC pubbliche (Solana), nodi Steem/Hive, Blockstream (Bitcoin), TronGrid,
  TonAPI, Zerion (posizioni), DefiLlama e CoinGecko (prezzi), DefiLlama Yields (rendimenti), DefiLlama protocolli e
  hack (livelli di rischio), Binance e DefiLlama (candele dei grafici delle coin), Merkl (campagne di incentivi),
  Hyperliquid (classifica, conti e trade dei trader) e Nansen (liste smart money, piano gratuito).

## Cosa resta da fare

### Scadenze
- **Dal 2026-12-07:** togliere da `pnpm-workspace.yaml` l'eccezione `minimumReleaseAgeExclude` per cross-spawn
  7.1.2 e il suo override (eccezione temporanea approvata per un avviso di sicurezza).
- Togliere l'override di `ws` quando viem dipende da ws 8.23 o più recente; togliere gli override di vite e
  @types/node quando le versioni nuove hanno 7 giorni.

### Limiti noti e lavori piccoli
- **Candele:** prima del 2026-12-01 c'è un solo prezzo al giorno, quindi le candele vecchie non hanno massimi e
  minimi. Rimedio possibile: recuperare i prezzi orari degli ultimi 30-90 giorni da DefiLlama.
- **APR dei prestiti:** sulle posizioni con debito si vede l'APY del deposito, non il costo del debito (servirebbe
  l'endpoint `lendBorrow` di DefiLlama). I protocolli piccoli senza pool corrispondente restano senza APR.
- **APR base di Steem/Hive:** calcolato con la formula dell'inflazione, scarto di qualche centesimo di punto rispetto
  alla crescita misurata.
- **Riconciliazione:** wallet Tron di prova con 894 TRX entrati senza transazione leggibile (probabili pagamenti di
  dapp del 2020); Solana prima del 2021 incompleta; Gnosis senza storico; Steem con un residuo di circa 0,2% del Power.
- **Criteri di Fase 3 da verificare a mano:** ricompense Steem/Hive degli ultimi 30 giorni confrontate con
  SteemWorld e hivehub; posizioni Aave confrontate con l'interfaccia di Aave.
- **Interfaccia:** le pagine sono controllate con screenshot sul database locale; con i dati di produzione le vede
  solo l'utente.

### Infrastruttura (decisioni dell'utente)
- Backup del database rimandati (wallet in sola lettura, poco spazio sul PC).
- Manutenzione del VPS a carico dell'utente. Per il signer della Fase 6 riproporre un VPS separato.

### Prossime fasi (roadmap del [brief](PROJECT_BRIEF.md))
1. **Blocco 3e di Earn fatto** (rendimenti: più coin, più protocolli, più spesso; [piano](piani/fase-3.md),
   [ADR 0020](adr/0020-ricerca-dei-rendimenti.md)). Fatti 3e-1 (coin e distanze) e 3e-2 (protocolli e livelli di
   rischio), 3e-3 (qualità dei tassi, lettura ogni ora, link e pagina Earn riorganizzata) e 3e-4 (scheda
   Explore). Fatto anche **3f: grafici delle coin dai fornitori** ([ADR 0021](adr/0021-grafici-di-prezzo.md)).
   **3g, ricerca dei rendimenti più larga**: fatte famiglie BTC/ETH, farm con perdita impermanente solo in Explore,
   pool da 1 milione, più coin e ricerca per simbolo; **3h, campagne di incentivi di Merkl** in Explore
   ([piano](piani/fase-3.md)).
   In corso: **Fase 1b, più reti, staking nativo e saldi manuali** ([piano](piani/fase-1b.md)): fatto 1b-1 (saldi
   manuali), 1b-3 (Dogecoin, [ADR 0023](adr/0023-dogecoin.md)), 1b-4 (Cosmos Hub e THORChain,
   [ADR 0024](adr/0024-cosmos-thorchain.md)), 1b-5 (Kaspa, [ADR 0025](adr/0025-kaspa.md)) e 1b-6 (staking nativo
   di Tron, Solana e TON, [ADR 0026](adr/0026-staking-nativo-tron-solana-ton.md)); 1b-2 (Cronos) aspetta la chiave
   dell'explorer di Cronos; Polkadot tolto (l'utente non ha DOT). In corso: **exchange in sola lettura**
   ([piano](piani/fase-8a-exchange.md), HTX, Binance, Bybit, OKX). Le coin degli exchange prendono nome e logo da
   CoinGecko (per simbolo e prezzo entro il 5%) e si uniscono alle stesse coin dei wallet; GRAM è Toncoin.
   **Dopo gli exchange, prima degli airdrop:** studio delle analisi sui dati delle coin (richiesta dell'utente del
   2026-12-04; [piano di PnL e composizione](piani/fase-4b-analisi.md), fatti 4b-1 composizione e 4b-2/4b-3 profitti e perdite, [ADR 0028](adr/0028-profitti-e-perdite.md)): PnL e prezzo medio di carico, composizione e concentrazione, rendimento contro BTC/ETH, rischio
   (volatilità, drawdown, correlazioni), soldi fermi e rendite, commissioni pagate, segnali di mercato. Consigliati
   per primi PnL e composizione.
2. **Studio della sezione Airdrop e dell'agente** che aggiorna dati, news e X (ordine scelto dall'utente il
   2026-12-02): la [Fase 2](piani/fase-2.md) è sospesa. Gli airdrop saranno soprattutto un raccoglitore di quelli
   più seguiti, di tipi diversi; i claim di Steem/Hive non ne fanno parte. Firma dal wallet esterno
   ([ADR 0007](adr/0007-esecuzione-ibrida.md)) da ridecidere nello studio.
3. Perp DEX e Hyperliquid: sessione dedicata (l'utente non usa Lighter). **Smart Money SM-1 fatto** (seguire
   trader Hyperliquid ed EVM, [piano](piani/fase-smart-money.md)); **SM-2a, SM-2b e SM-2c fatti** (feed a storie,
   posizionamento, contesto di mercato, [piano](piani/fase-smart-money-2.md), [ADR 0034](adr/0034-contesto-di-mercato.md)).
   **SM-2d fatto** (riassunto del giorno e segnali misurati a 1, 3 e 7 giorni); **SM-2e fatto** (sezione
   riordinata) e **SM-2f** (Following con feed e trader insieme, Coins più chiara, scatti fra le schede), **SM-2g** (pannelli fuori
   dalle schede contro i tocchi persi, meno bottoni in Coins e Discover); **SM-2h fatto** (2h-1, funding e
   open interest su nove piattaforme, 2h-2, premium di Coinbase e opzioni, 2h-3, liquidazioni da Binance, Bybit e
   OKX con i primi collegamenti sempre aperti del worker, [ADR 0035](adr/0035-flussi-sempre-aperti-liquidazioni.md),
   e 2h-4, lente "Vaults" in Discover e stablecoin per rete). Poi il copy simulato (SM-3)
   dopo il test in avanti del 19/12, insieme a una prima lettura dei risultati dei segnali; le news con l'agente.
4. Alert (health factor e altri), poi Fase 5 Radar, Fase 6 Signer, Fase 7 Strategie, Fase 8 Exchange (HTX),
   Fase 9 SaaS.
   - Idea dell'utente (2026-12-06) per le Strategie: una sezione **delta neutral che incassa il funding** fra
     piattaforme diverse (es. long da una parte, short dove il funding paga gli short). Le serie del funding per
     venue ci sono già da SM-2c (`market_metrics`, [ADR 0034](adr/0034-contesto-di-mercato.md)).

## Come ripartire in una nuova sessione
1. Leggere [CLAUDE.md](../CLAUDE.md), il [brief](PROJECT_BRIEF.md) e questo file.
2. Per una fase nuova: piano breve in `docs/piani/` da far confermare all'utente, poi un blocco alla volta, con un
   commit e un push per blocco.
3. Prima di dichiarare finito: `npx turbo run lint typecheck --concurrency=2`, `npx turbo run test --concurrency=1`,
   `npx prettier --check .` e `pnpm build` (sul PC con poca RAM `pnpm check` può esaurire la memoria).
4. Prima di ogni commit: nessun segreto, indirizzo o nome di wallet dell'utente nel diff; mai `.env`, mai
   `apps/web/AGENTS.md` (generato da Next).
