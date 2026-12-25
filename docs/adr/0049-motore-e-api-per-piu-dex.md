# 0049 — Più DEX nella stessa app: un banco per DEX nel motore, il DEX nell'indirizzo dell'API

- **Stato:** Accettato il 2026-12-25, con il via dell'utente al deploy della 8-2. Segue il piano di
  [Agents 8](../piani/fase-agents-8.md) confermato lo stesso giorno.
- **Data:** 2026-12-25
- **Base:** [ADR 0042](0042-esecuzione-di-agents.md) (motore, signer, mandati) · [ADR 0002](0002-capacita-e-registro-fornitori.md)
  (capacità, non fornitori) · [ricerca 05](../research/05-esecuzione.md)

## Contesto
Dalla Agents 3 si opera solo su Hyperliquid. Il dominio (`packages/core`) parlava già di "un DEX" qualsiasi, ma il resto no: il
motore aveva un solo conto per wallet, l'API scriveva "Hyperliquid" negli indirizzi e nei messaggi, il web nelle schermate. Un
wallet senza indirizzo EVM non entrava nemmeno nel motore.

La 8-3 collega Pacifica, dove il conto è un indirizzo Solana. Lighter e altri possono seguire. Il lavoro per averne più di uno si
fa una volta sola, prima di Pacifica e senza cambiare niente su Hyperliquid, che muove soldi veri.

## Decisione
- **Che cos'è un DEX sta in un punto solo**, `packages/core/src/trading/trading-venue.ts`: identificativo, nome negli indirizzi
  (`hyperliquid`), nome per le persone, quale dei due indirizzi del wallet è il suo conto, come ci arrivano gli USDC. Tutto il
  resto (firme, prezzi, regole degli ordini) resta nell'adapter.
- **Ogni servizio dice quali DEX serve.** Il motore ha un elenco di banchi, l'API un elenco nel contratto (`tradingVenue`), il web
  una scheda per DEX. Pacifica è descritta in `core`, ma nessuno la serve ancora.
- **Motore: un banco per DEX** (`VenueDesk`), con il suo adapter, i suoi mercati, il suo flusso di prezzi e il suo limite di letture.
  I banchi hanno in comune solo il database e il signer.
- **Un lavoratore per ogni coppia wallet-DEX, più uno per gli swap.** Lo stesso wallet lavora su due DEX insieme, e un DEX lento non
  ferma l'altro. Su un DEX resta un compito alla volta, come prima.
- **Un DEX che non risponde all'avvio si riprova ogni 30 secondi**, e gli altri lavorano. Prima il motore si spegneva e ripartiva
  da capo. Finché i suoi mercati non sono noti, su quel DEX non si fa niente.
- **Il tetto di ordini al minuto è del wallet, non del DEX:** il motore conta gli ordini inviati ovunque, come fa già il signer.
- **Avvisi e doppioni si contano per DEX:** un'operazione fatta da fuori su un DEX non nasconde quella su un altro.
- **I wallet solo Solana entrano nel motore** (migrazione 0148): ci girano i loro swap, e poi Pacifica.
- **API: il DEX è un pezzo dell'indirizzo**, `/wallets/:walletId/venues/:venue/…`. Gli indirizzi di Hyperliquid restano quelli di
  prima. Un DEX che il contratto non conosce è una richiesta non valida.
- ***Flatten* di un wallet vale sul DEX della pagina.** *Flatten all* passa su tutti i DEX serviti.
- **Le soglie della guardia della liquidazione sono del wallet**, uguali su ogni DEX. Una soglia per DEX si aggiunge se servirà.
- **I bot restano su Hyperliquid** fino alla 8-5: candele, costi e regole sono i suoi.

## Alternative
- **Un motore separato per ogni DEX.** Isola meglio i guasti, ma due processi si contenderebbero lo stesso wallet e i tetti
  andrebbero divisi. Più memoria su un VPS condiviso.
- **Un solo lavoratore per wallet, che passa da un DEX all'altro.** Più semplice, ma una risposta lenta di Pacifica ritarderebbe uno
  stop su Hyperliquid.
- **Indirizzi dell'API scritti a mano per ogni DEX.** Sarebbe stato copiare 16 chiamate per ogni DEX.
- **Aspettare la 8-3 e fare tutto insieme.** Un errore non si saprebbe attribuire: al lavoro di base o a Pacifica.

## Conseguenze
- Per aggiungere un DEX servono: l'adapter, la voce in `core`, un banco nel motore, la voce nel contratto e quella nel web. Un test
  controlla che contratto, `core` e web nominino gli stessi DEX.
- Il motore apre un collegamento ai prezzi per ogni DEX che serve.
- Il signer non cambia in questo blocco. Il motore gli parla ancora nella forma di Hyperliquid: cambia nella 8-3.
- **Verifica che Hyperliquid è rimasto uguale**, prima e dopo il cambiamento: identiche le azioni chieste al signer (leva, ingresso
  con stop, limite, riduzione della guardia, cancellazione, *Flatten*); identici il contenuto di 28 schermate della pagina del wallet
  e le 17 richieste che manda; passano senza modifiche i test dell'API su ordini, conti, bot, invii e swap.

## Quando rivederla
- Se i DEX serviti diventano più di tre o quattro, o uno solo consuma memoria e letture degli altri: allora un processo per DEX.
- Se serve spostare denaro o coprire una posizione fra due DEX dello stesso wallet: oggi i lavoratori non si parlano.
