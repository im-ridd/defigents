# DeFiGents

Piattaforma crypto self-hosted: portfolio multi-chain, airdrop e point farming, posizioni DeFi, automazione e un radar di opportunità. Nasce come strumento personale, pronta a diventare un SaaS multi-utente.

- **Visione e requisiti:** [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md)
- **Decisioni architetturali:** [docs/adr/](docs/adr/README.md)
- **Ricerca sui fornitori di dati (con test reali):** [docs/research/01-provider-dati-ed-esecuzione.md](docs/research/01-provider-dati-ed-esecuzione.md)

## Stato
| Fase | Contenuto | Stato |
|---|---|---|
| Ricerca | Spike sui fornitori di dati (`spikes/providers/`) | ✅ fatto |
| 0a | Monorepo, tooling, CI, infrastruttura locale | ✅ fatto |
| 0b | Database, multi-tenancy con RLS, audit log | ✅ fatto |
| 0c | Accesso con passkey, API e interfaccia base | ✅ fatto |
| 1 | Portfolio multi-chain e primo deploy ([piano](docs/piani/fase-1.md)) | ✅ fatto: online, deploy con GitHub Actions ([procedura](docs/deploy.md)) |
| 4 (anticipata) | Storico delle transazioni ([piano](docs/piani/fase-4.md), [ADR 0017](docs/adr/0017-storico-transazioni.md)) | ✅ fatto: storico di EVM, Solana, Steem/Hive, Bitcoin, Tron e TON; valore del portafoglio nel passato ricostruito dallo storico |
| Market (prima Smart Money) | Umore del mercato, notizie e coin, con il lato dei migliori trader ([piano](docs/piani/fase-smart-money.md), [ADR 0032](docs/adr/0032-wallet-seguiti-smart-money.md)) | ✅ SM-1 fatto: Hyperliquid (classifica, analisi, posizioni, trade), liste smart money di Nansen, wallet EVM seguiti; pagina del trader. ✅ SM-2 ([piano](docs/piani/fase-smart-money-2.md), ADR [0033](docs/adr/0033-smart-money-storie-posizionamento-contesto.md), [0034](docs/adr/0034-contesto-di-mercato.md)): feed a storie, posizionamento dei trader migliori, contesto di mercato (regime, Fear & Greed, stablecoin, volatilità, Fed, folla contro trader migliori, perp più scambiati), segnali di mercato con la loro resa misurata; schede News (o Overview) e Coins; i singoli trader non si vedono più dal 2026-12-31 |
| 2 | Airdrop da un canale curato ([piano](docs/piani/fase-2.md), [ADR 0037](docs/adr/0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md)) | ✅ A0 (spike sul canale e sul modello gratuito), A1 (catalogo condiviso, schede con task e cronologia, seguito del workspace), A2 (inbox: il worker legge il canale, il modello propone, l'operatore approva), A3 (fatti del progetto da DefiLlama: TVL, round, hack, token), A4 (proposte raggruppate per progetto, attività dei wallet sui contratti del progetto) A5 (trading su Pacifica dall'API pubblica, punti e costo per punto) A6 (avvisi su claim, snapshot e scadenze; ricompense Merkl dei wallet) A7 (riordino: solo opportunità come schede, notizie nella cronologia, suggerimento dei doppioni) A8a (schede curate: logo, giudizio, rischi, requisiti, fatti chiave, bozze) A8c (radar dei candidati al posto dell'inbox, solo quelli recenti in vista) A8b/A8d (skill per le analisi, prime schede TxFlow e Metric) A9 (farming in cima: punti, settimana, storico delle interazioni; referral dell'utente; account sul progetto) e A10 (punti letti per indirizzo, oggi da Imperial) fatti |
| 3 (anticipata) | Earn e staking ([piano](docs/piani/fase-3.md), [ADR 0018](docs/adr/0018-earn-e-posizioni.md), [ADR 0019](docs/adr/0019-rendimenti-dei-pool.md)) | ✅ fatto: guadagni per meccanismo, Steem/Hive Power con APR base e deleghe con l'APR effettivo, posizioni DeFi su EVM con APR e health factor di Aave, suggerimenti di rendimento (stessa rete, altre reti, stablecoin simili: [ADR 0020](docs/adr/0020-ricerca-dei-rendimenti.md)); in corso il blocco 3e |
| Agents 1a | Wallet gestiti senza invii ([piano](docs/piani/fase-agents-1a.md), ADR [0039](docs/adr/0039-wallet-gestiti-e-custodia-delle-chiavi.md), [0040](docs/adr/0040-sezione-agents-e-motore-delle-strategie.md), [0041](docs/adr/0041-sblocco-del-signer-della-piattaforma.md)) | ✅ fatto: servizio signer su rete interna, wallet EVM + Solana creati (frase confermata) o importati, esportazione con passkey, sezione Agents al posto di Activity nella barra, riquadro del signer nella pagina Admin. Saldi e bot nei rilasci successivi |
| Agents 1b | Saldi dei wallet gestiti ([piano](docs/piani/fase-agents-1b.md)) | ✅ fatto: ogni wallet gestito ha i suoi wallet di lettura (EVM e Solana) letti dalla stessa pipeline della home; valore, grafico, storico e posizioni; valore totale e per obiettivo in Agents (il riquadro Agents della home è stato tolto il 2026-12-17); un indirizzo già seguito passa ad Agents con lo storico e torna tra i wallet della home se il wallet gestito si elimina |
| Agents 2 | Invii e prelievi ([piano](docs/piani/fase-agents-2.md)) | ✅ fatto: rubrica con attesa di 24 ore, pausa, invio di coin e token (EVM e Solana) confermato con la passkey e firmato dal signer, scheda Log, una pagina per wallet gestito con Receive; provato con un invio vero |
| Agents 3 | Esecuzione sulle piattaforme ([piano](docs/piani/fase-agents-3.md), ADR [0042](docs/adr/0042-esecuzione-di-agents.md), [0043](docs/adr/0043-avvisi-telegram.md)) | ✅ fatto il 2026-12-17: avvisi su Telegram; signer con chiavi di sola operatività, mandati di firma e tetti; motore degli ordini (`apps/engine`) con lease e riconciliazione; Hyperliquid sulla mainnet (trading, deposito e prelievo, ordini market e limit con leva, take profit a scalini e stop nativi, trailing, stop a pareggio e chiusura a un'ora del motore, Protect, Flatten, guardia della liquidazione, spostamento Spot ↔ Perp, posizioni chiuse dai fill); swap su EVM (KyberSwap, Velora) e Solana (Jupiter) con limit e stop loss; pagina del wallet con Spot e Perp, valore del conto perp nel totale e nel grafico, dati della sezione Perp riletti ogni 5 secondi |
| Agents 4 | Strategie e bot ([piano](docs/piani/fase-agents-4.md), [ADR 0044](docs/adr/0044-strategie-e-bot.md)) | ✅ sviluppo finito il 2026-12-23: strategie a blocchi con indicatori verificati con TA-Lib, backtest con i costi, bot in paper e live nel motore con mandato, pausa e stop, Lab dell'operatore e scheda Bots; backup cifrati del database. 🧪 Trend following, Breakout e Support & resistance in prova in paper, solo per l'operatore; nessun bot live ancora avviato. ⏸ Pubblicazione delle strategie rimandata senza data (la funzione è pronta) |
| Agents 5 | Funding fra piattaforme ([piano](docs/piani/fase-agents-5.md), [ADR 0045](docs/adr/0045-funding-fra-piattaforme.md)) | 🧪 5-1 in produzione dal 2026-12-23: prova in paper con due posizioni opposte su cinque DEX di perpetual (Hyperliquid, Pacifica, Extended, Lighter, Aster), per reddito o per punti airdrop, solo per l'operatore. 5-2 sviluppata il 2026-12-23: ordini limite simulati sulle stesse coppie, per sapere quanti si eseguirebbero. Fondi veri solo se la prova lo giustifica |
| Agents 6 | Piano punti per gli airdrop ([piano](docs/piani/fase-agents-6.md), [ADR 0047](docs/adr/0047-piano-punti.md)) | 🧪 6-1 e 6-1b in produzione dal 2026-12-24: in paper, ogni tot giorni il volume che serve alle campagne (Pacifica e Arch) con coppie opposte sui DEX più convenienti, scelti dal piano, entro un costo massimo; avvio e pagina nel Lab, solo per l'operatore. Piano automatico avviato lo stesso giorno. 6-2 in produzione dallo stesso giorno: volume, frequenza e scadenza nelle schede degli airdrop, con *Create plan* o il motivo per cui non c'è ([regole sui bot](docs/research/11-regole-sui-bot-dei-perp-dex.md)). 6-2b in produzione dal 2026-12-25: Imperial come terza campagna. Poi la verifica. Fondi veri solo se il costo vale i punti |
| Agents 7 | Funding fra monete ([piano](docs/piani/fase-agents-7.md), [ADR 0048](docs/adr/0048-funding-fra-monete.md)) | 🧪 7-1 sviluppata il 2026-12-24: in paper, ogni lunedì compra le monete con il funding più basso e vende allo scoperto quelle con il più alto, su Hyperliquid; avvio e pagina nel Lab, solo per l'operatore. È l'unica delle 26 idee della [ricerca 10](docs/research/10-nuove-strategie.md) che passa. Si giudica dopo 26 settimane; fondi veri solo se la prova non la boccia |
| Agents 8 | Pacifica con ordini veri ([piano](docs/piani/fase-agents-8.md), [ADR 0049](docs/adr/0049-motore-e-api-per-piu-dex.md), [ADR 0050](docs/adr/0050-conto-pacifica-nel-signer.md), [ADR 0051](docs/adr/0051-ordini-su-pacifica.md), [ADR 0053](docs/adr/0053-ordini-in-attesa-a-un-altro-prezzo.md)) | 🚧 confermata il 2026-12-25: ordini a mano e bot su un secondo DEX. 8-2 in produzione dallo stesso giorno: motore, API e web pronti per più DEX, Hyperliquid identico a prima. 8-3 in produzione, da provare con fondi veri: il conto Pacifica dei wallet gestiti con deposito, prelievo e chiave per gli ordini nel signer. 8-4 in produzione e provata con ordini veri: ordini a mano con stop, take profit e *Flatten*. 8-4c e 8-4d in produzione, da provare con ordini veri: correzioni dopo la prova, stop e take profit in parti, ordini in attesa da spostare, chiusura a un prezzo limite, su tutti e due i DEX. 8-5a in produzione dal 2026-12-26: bot in paper anche su Pacifica, con i segnali di Hyperliquid ([ADR 0054](docs/adr/0054-bot-su-piu-dex.md)); i bot live su Pacifica dopo il primo live su Hyperliquid |
| Agents 9 | Trading sui DEX con airdrop: TxFlow, Imperial, Arch ([piano](docs/piani/fase-agents-9.md), [ADR 0057](docs/adr/0057-accesso-a-imperial.md)) | 🚧 confermata il 2026-12-26. 9-1 fatta: TxFlow provato sulla rete di prova, sulla rete vera aspetta un'autorizzazione. 9-3 fatta: come si entra su Imperial. 9-4 sviluppata: Imperial nell'app con deposito, prelievo, ordini a mano con stop e take profit; in produzione, con il trailing dei DEX e le chiusure in parte. Arch ([ADR 0060](docs/adr/0060-arch-nell-app.md)): versamento, prelievo e saldo in produzione e provati; ordini in produzione e provati |
| Swap | Swap con indirizzo di deposito ([piano](docs/piani/fase-swap.md), [ADR 0056](docs/adr/0056-swap-con-indirizzo-di-deposito.md)) | 🧪 in corso dal 2026-12-26: prima sette giorni di preventivi veri a confronto, senza fondi. S-1a e S-1b fatti: cinque servizi interrogati ogni ora, il risultato dopo una settimana. S-2a ([piano](docs/piani/fase-swap-2.md)) in produzione: pagina Swap con preventivi veri, solo per l'operatore. S-2b e S-2c in produzione: indirizzo di deposito con NEAR Intents e Relay, stato dello scambio, avvisi su Telegram. In corso S-3 ([piano](docs/piani/fase-swap-3.md), [ADR 0063](docs/adr/0063-swap-con-indirizzo-nostro.md)): indirizzo nostro, firma nostra, prezzo migliore del momento, con i fornitori accesi e spenti dalla pagina. S-4 ([piano](docs/piani/fase-swap-4.md)): pagina più semplice in produzione; elenco delle coin letto ogni giorno dai servizi ([ADR 0065](docs/adr/0065-elenco-delle-coin-di-swap.md)), in produzione, 377 coin su 61 reti, con la ricerca di qualunque altro token |

Il riepilogo di cosa c'è e cosa resta da fare è in [docs/STATO.md](docs/STATO.md).

## Requisiti
- **Node 24** (vedi `.node-version`)
- **pnpm 10**: `npm i -g pnpm@10` oppure `corepack enable` (su Windows richiede un terminale da amministratore)
- **Docker Desktop**, per Postgres e Valkey in locale
- **Chrome, Edge o Firefox** per lo sviluppo: Safari non accetta cookie sicuri su `http://localhost`

## Primo avvio
```bash
pnpm install
cp .env.example .env      # poi compila .env: mai committarlo
pnpm infra:up             # Postgres + TimescaleDB e Valkey, solo su 127.0.0.1
pnpm db:migrate           # crea tabelle, ruoli e regole di isolamento
pnpm db:setup-app-role    # abilita il login del ruolo applicativo e, se in .env, di quello del signer
pnpm --filter @defigents/secrets init-keys   # chiavi che proteggono le API key degli exchange (in .env, senza stamparle)
pnpm check                # lint, typecheck, test, formattazione (i test del DB usano Docker)
pnpm dev                  # API su :3001, web su http://localhost:3000 e worker (snapshot e prezzi)
pnpm setup-link           # in un altro terminale: stampa il link di primo accesso
```
Apri il link (vale 30 minuti, una sola volta), scegli nome e workspace e crea la passkey con Windows Hello, impronta o telefono. **Salva i 10 codici di recupero**: ti servono solo se perdi tutte le passkey.

**Signer in locale (facoltativo).** Senza le variabili `SIGNER_*` in `.env` il signer non parte e Agents lo mostra
"non raggiungibile"; il resto funziona. Per provarlo: `SIGNER_DB_PASSWORD`, `SIGNER_DATABASE_URL` e
`SIGNER_API_TOKEN` (almeno 32 caratteri) in `.env`, poi `pnpm db:setup-app-role` e `pnpm dev`; la prima passphrase
si sceglie dalla pagina Admin.

**Avvisi su Telegram in locale (facoltativi).** Senza `TELEGRAM_BOT_TOKEN` il worker non riceve né manda nulla e
senza `TELEGRAM_BOT_USERNAME` la pagina Security non mostra il collegamento. Per provarli serve un bot creato con
@BotFather: un bot di prova, non quello di produzione (Telegram consegna i messaggi a un solo programma alla volta).

## Comandi
| Comando | Cosa fa |
|---|---|
| `pnpm check` | tutti i controlli: va tenuto verde |
| `pnpm dev` · `pnpm build` | sviluppo (API, web e worker) · build di produzione del web |
| `pnpm --filter <pacchetto> record-fixtures` | riregistra dal vivo le fixture di un gruppo di adapter (usa le chiavi in `.env`, solo indirizzi pubblici); `record-fixtures:names` per i nomi (ENS, SNS, TON DNS, account Steem/Hive), `record-fixtures:history` per lo storico |
| `pnpm setup-link` | link monouso per creare il primo utente e il suo workspace |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` | singoli controlli, con cache Turborepo |
| `pnpm format` | formatta il codice con Prettier |
| `pnpm infra:up` · `pnpm infra:down` | avvia o ferma l'infrastruttura locale |
| `pnpm db:generate` | genera una migrazione SQL dopo una modifica allo schema Drizzle |
| `pnpm db:migrate` · `pnpm db:setup-app-role` | applica le migrazioni · abilita il ruolo applicativo |
| `pnpm --filter @defigents/worker backtest -- --strategy trend-following --market BTC` | backtest di una strategia del catalogo sulla storia salvata (`--budget`, `--risk`, `--sides`, `--from`, `--to`, `--verify-from`, `--json`; `--save` lo registra in `strategy_runs`) |

## Struttura
```
apps/
  api/           API Fastify: accesso con passkey, sessioni, sicurezza, registro, wallet e portafoglio
  web/           interfaccia Next.js (installabile come app): portafoglio, wallet, sicurezza, registro
  worker/        job BullMQ su Valkey: scoperta delle chain, snapshot dei saldi, prezzi; per Agents prepara e trasmette
                 invii e swap, legge conti e mercati delle piattaforme
  signer/        custode delle chiavi dei wallet gestiti di Agents (ADR 0039, 0041): rete interna, nessun import dal workspace
  engine/        motore degli ordini di Agents (ADR 0042): lease per wallet, invio tramite il signer, riconciliazione,
                 uscite gestite, guardia della liquidazione, swap e ordini sugli swap
packages/
  adapters-airdrops/   canali Telegram pubblici e modello di linguaggio che ne legge i post, per airdrop e notizie (ADR 0066); fatti pubblici dei progetti
  adapters-alerts/     canali degli avvisi: bot Telegram
  adapters-market/     contesto di mercato pubblico: Binance Futures, Bybit, Deribit, Fear & Greed, stablecoin, Polymarket
  adapters-portfolio/  saldi da Alchemy Portfolio, Helius DAS e Zerion; posizioni DeFi da Zerion (EVM) e dai protocolli di
                       Solana (Kamino, Jupiter Lend, Meteora, Orca, Raydium)
  adapters-prices/     prezzi e metadati da DefiLlama, Jupiter (Solana) e CoinGecko; Kraken per il confronto degli swap
  adapters-smart-money/ liste smart money dei fornitori a pagamento (Nansen)
  adapters-swaps/      route degli swap di Agents: Jupiter (Solana), KyberSwap e Velora (EVM), transazioni non firmate
  adapters-deposit-swaps/ swap con indirizzo di deposito (ADR 0056): preventivi di NEAR Intents, Relay, Chainflip, Exolix, FixedFloat; apertura e stato su NEAR Intents e Relay; prezzi di Across e Mayan, strade da firmare noi (ADR 0063)
  api-contract/  contratto HTTP (schemi Zod) condiviso da API e web
  bitcoin/       Bitcoin: indirizzi e xpub/ypub/zpub con derivazione locale e gap limit, saldi e storico (API Esplora);
                 Dogecoin: indirizzi, saldi e storico (BlockCypher)
  cosmos/        Cosmos Hub e THORChain: saldi con staking e bond, posizioni, tasso di staking, storico (LCD pubblici)
  kaspa/         Kaspa: indirizzi con checksum, saldi e storico (api.kaspa.org)
  secrets/       Sealed box per le chiavi API degli exchange: l'API cifra, solo il worker apre (ADR 0027)
  exchanges/     Exchange in sola lettura: permessi della chiave, saldi spot ed Earn, prezzi dai ticker (HTX)
  config/        tsconfig, ESLint, Prettier condivisi
  core/          modello di dominio: identificativi CAIP, importi e decimali esatti, wallet, porte per capacità
  db/            schema Drizzle, migrazioni, isolamento tra tenant (RLS + viste protette), audit log
  evm/           catalogo delle reti EVM, letture on-chain (saldi via Multicall3, attività)
  hyperliquid/   Hyperliquid: conti, mercati, candele, ordini e flusso dei prezzi (adapter delle capacità di trading)
  graphene/      Steem e Hive: saldi (con lo Steem/Hive Power) e controllo di concordanza tra nodi
  jobs/          contratto delle code tra API, worker e motore (nomi e dati dei job)
  providers/     registro e router dei fornitori: fallback, rate limit, quote, circuit breaker, contract test
  strategies/    strategie di Agents (ADR 0044), pure come core: indicatori incrementali verificati con TA-Lib,
                 condizioni, definizioni, passo della strategia, backtest con i costi, catalogo
  solana/        Solana: identificativi, letture via RPC (SOL e token SPL, importi esatti oltre 2^53), posizioni di Orca
  ton/           TON: TON e jetton via TonAPI (saldi e storico), indirizzi normalizzati in un'unica forma
  tron/          Tron: TRX (anche in stake) e token TRC-20 via TronGrid, storico ricostruito dalla chain (Tronscan per le chiamate interne)
deploy/          produzione: script di deploy (anche quello chiamato da GitHub Actions), nginx, backup cifrati ([procedura](docs/deploy.md))
docs/            brief, ADR, ricerca, procedura di deploy
spikes/          prototipi usa e getta, fuori dal workspace
tools/           strumenti fuori dal workspace e dalla CI (es. valori di riferimento TA-Lib degli indicatori, in Docker)
compose.dev.yaml infrastruttura locale
compose.prod.yaml + Dockerfile  produzione sul VPS (ADR 0013)
```
