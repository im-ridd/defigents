# 0050 — Pacifica nel signer: chiave attiva solo dopo il limite sull'indirizzo, un signer per DEX

- **Stato:** Proposto il 2026-12-25 con il blocco 8-3; accettato quando l'utente dà il via al deploy.
- **Data:** 2026-12-25
- **Base:** [ADR 0039](0039-wallet-gestiti.md) e [0041](0041-sblocco-della-piattaforma.md) (signer) ·
  [ADR 0042](0042-esecuzione-di-agents.md) (mandati, chiave per gli ordini) · [ADR 0049](0049-motore-e-api-per-piu-dex.md)
  (più DEX) · [ricerca 05](../research/05-esecuzione.md#pacifica-controllo-senza-fondi-2026-12-25)

## Contesto
Su Hyperliquid la chiave per gli ordini non può prelevare: lo garantisce la piattaforma. Su Pacifica no. Nel controllo senza fondi
(8-1) quella chiave supera l'autorizzazione anche per prelievi e invii a un altro conto, quindi si tratta come se potesse spostare
tutto. Pacifica offre però un limite: la chiave vale solo dagli indirizzi IP di un elenco.

Collegare la chiave e accendere il limite sono richieste diverse, una dopo l'altra. Se la seconda non arriva, resta una chiave collegata
senza limite. Inoltre il signer sapeva firmare una piattaforma sola.

## Decisione
- **Il signer ha un pezzo per DEX** (`venues/hyperliquid`, `venues/pacifica`) dietro un punto d'ingresso comune. Mandati, tetti, pausa e
  registro delle firme restano in un posto solo e valgono per tutti. I tetti si sommano fra i DEX dello stesso wallet.
- **Il messaggio lo riscrive il signer**, dai dati che ha controllato. Accetta solo: ordini limite, stop e take profit, leva, tipo di
  margine, cancellazioni, chiave per gli ordini, prelievo, deposito. **Rifiuta** gli ordini a mercato (il prezzo lo decide la
  piattaforma), gli invii ad altri conti, i vault, lo spot e gli ordini senza il nostro id.
- **La chiave nuova nasce "in attesa"** (migrazione 0149) e non firma ordini. L'attivazione prepara tutte le richieste in ordine:
  1. revoca delle ultime cinque chiavi di quel wallet;
  2. collegamento della nuova;
  3. aggiunta dell'indirizzo del server;
  4. accensione del limite;
  5. lettura dell'elenco: deve essere acceso, non vuoto e di quella chiave.

  Solo quando l'ultima va bene l'API lo conferma al signer, e la chiave diventa attiva.
- **Se si ferma a metà** la chiave resta in attesa: esiste solo nel signer, non firma niente, e la prossima attivazione la revoca.
- **L'indirizzo del server sta nella configurazione** (`SIGNER_TRADING_KEY_IPS`), mai nel repository né nei log. Lo scrive il deploy la
  prima volta. Senza, il trading su Pacifica non si attiva.
- **Una richiesta firmata si manda una volta sola**, anche quando la rete non risponde.
- **Deposito:** l'adapter (`packages/pacifica`) costruisce la chiamata al programma di Pacifica su Solana, il worker la prova sulla rete
  prima della firma, il signer la rilegge pezzo per pezzo e la firma solo se va dal wallet al conto dello stesso wallet.
- **Prelievo:** lo firma la chiave del wallet. Pacifica non accetta una destinazione: gli USDC tornano al wallet.
- **Due elenchi di DEX nel contratto:** quelli con un conto (Hyperliquid e Pacifica) e quelli con gli ordini (per ora Hyperliquid). La
  pagina del wallet mostra Pacifica con saldo, *Enable*, *Deposit* e *Withdraw*; gli ordini arrivano con la 8-4.

## Alternative
- **Firmare gli ordini con la chiave del wallet.** Niente chiave da collegare, ma la chiave che muove tutto il wallet firmerebbe
  centinaia di volte al giorno, e senza il limite sull'indirizzo.
- **Collegare la chiave e accendere il limite dopo, con un controllo periodico.** Lascia una finestra in cui la chiave vale da ovunque.
- **Il signer che manda da solo le richieste a Pacifica.** Avrebbe bisogno di internet: oggi sta su una rete chiusa, ed è una difesa
  più forte del vantaggio.
- **Usare l'SDK di Pacifica.** Una dipendenza in più nel servizio che tiene le chiavi, per circa cento righe di firma.

## Conseguenze
- **Se il server cambia indirizzo**, gli ordini su Pacifica vengono rifiutati finché non si aggiorna la configurazione e non si preme di
  nuovo *Enable*. Prelievi e depositi continuano: usano la chiave del wallet.
- Se Docker attiva IPv6, l'elenco va aggiornato prima (i contenitori oggi escono in IPv4).
- Il deploy di questo blocco riavvia il signer: va sbloccato a mano.
- La pagina del wallet legge un conto in più. Pacifica dà 100 crediti al minuto per indirizzo: il conto si rilegge ogni 30 secondi solo
  mentre è in vista.
- Il signer è scritto sulla documentazione e sull'SDK, provato con chiavi usa e getta: un ordine vero arriva con la 8-4.

## Verifica
- La firma è uguale a quella ottenuta in Python con la chiave di prova dello standard (RFC 8032).
- Il deposito, costruito per un conto pubblico, è accettato dalla simulazione della rete Solana (niente inviato), e il signer ne rilegge
  l'importo giusto.
- Le letture usano risposte registrate da un conto pubblico della classifica di Pacifica.
- Hyperliquid: le schermate di un wallet solo EVM sono le stesse di prima.

## Quando rivederla
- Se un ordine vero mostra che la chiave non può prelevare: allora basta trattarla come quella di Hyperliquid.
- Se Pacifica aggiunge chiavi con permessi (solo ordini): si passa a quelle.
- Se un DEX nuovo non ha né permessi né limite sull'indirizzo: questa protezione non basta.
