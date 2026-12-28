# Agents 9 — Trading sui DEX con airdrop: TxFlow, Imperial e Arch — piano breve

- **Stato:** confermato dall'utente il 2026-12-26, con due aggiunte: su TxFlow vuole anche trailing stop e bot, e Arch va analizzato per
  poterci operare. **9-1 fatto lo stesso giorno.** Da allora TxFlow è fermo in attesa dell'autorizzazione (sotto).
- **Base:** [ricerca 12](../research/12-trading-sui-dex-con-airdrop.md) (i tre DEX a confronto),
  [ricerca 11](../research/11-regole-sui-bot-dei-perp-dex.md) (regole sui bot), [Agents 8](fase-agents-8.md) e
  [ADR 0049](../adr/0049-motore-e-api-per-piu-dex.md) (più DEX nella stessa app).
- **Obiettivo:** aprire, proteggere e chiudere posizioni su questi DEX dalla stessa sezione Perp dove oggi si sceglie fra Hyperliquid e
  Pacifica.
- **Wallet:** sempre e solo quelli creati nell'app (l'utente, 2026-12-26). Nessun wallet importato.
- **Fuori da questa fase:** mercati previsionali e spot di TxFlow, vault.

## Scoperto nella 9-1: TxFlow va autorizzato
Sulla rete vera TxFlow accetta ordini via API **solo dai conti che ha autorizzato**: lo dice la
[documentazione](https://docs.txflow.com/api/exchange.md) e lo conferma la sua API (`accountAccessStatus`). La domanda si fa con il
[modulo](https://txflow.com/apply), senza tempi garantiti. La prima versione di questo piano non lo sapeva.

Il modulo prevede fra le categorie anche "Trading Bot" e "Copy Trading". Una risposta positiva che cita i bot è il permesso scritto che i
termini chiedono, e risolve anche la richiesta dell'utente. Quindi:
- **la domanda la manda l'utente**, dicendo chiaramente che l'app fa ordini a mano, trailing stop e bot;
- **senza risposta** niente TxFlow nell'app: gli ordini sarebbero rifiutati;
- **se autorizzano solo gli ordini a mano**, bot e trailing restano spenti su TxFlow;
- **se autorizzano anche i bot**, si accendono come sugli altri DEX.

Supera, solo per TxFlow, la regola del 2026-12-24 "non si chiede il permesso a nessuno".

## Blocchi
### 9-1 — TxFlow sulla rete di prova: fatto il 2026-12-26
Chiave usa e getta, USDC finti, tutte le operazioni che servono all'app. Risultati nella
[ricerca 12](../research/12-trading-sui-dex-con-airdrop.md), risposte vere in `spikes/execution/output/` (fuori dal repository).
**Un ordine senza risposta si ritrova sempre.** Anche lo spostamento dello stop, che serve al trailing, funziona.

### 9-2 — TxFlow nell'app (dopo l'autorizzazione)
- **Signer e conto:** chiave per gli ordini, ordini, cancellazioni, leva, deposito da Arbitrum, prelievo solo verso il wallet stesso.
  Rifiuta vault, invii e tutto il resto. **Il signer riparte bloccato: va sbloccato una volta.**
- **Ordini:** lo stesso modulo di Hyperliquid e Pacifica, posizioni, storico, *Flatten*, avvisi Telegram. In più l'avviso se uno stop
  scatta ma non chiude.
- **Tetti:** quelli di oggi, sommati fra i DEX. Ordini fino a 20 USDC finché un ordine vero non si ritrova con il nostro id.
- **Finito quando** l'utente ha depositato, aperto con stop e take profit, chiuso e prelevato una parte.

### 9-3 — Imperial: decisione e controllo (fatto il 2026-12-26)
- **[ADR 0057](../adr/0057-accesso-a-imperial.md), accettato dall'utente:** il codice d'accesso dura al massimo 24 ore e sta solo nella memoria del motore; depositi
  e prelievi li firma solo il signer. Chi rubasse il codice può perdere il denaro che sta su Imperial, non prelevarlo.
- **Transazioni controllate** su conti pubblici, senza inviarle: deposito, prelievo, registrazione della seconda chiave.
- **Limiti e stop senza risposta si ritrovano.** Gli ordini a mercato si cercano fra gli scambi.

### 9-4 — Imperial nell'app (in produzione dal 2026-12-26, prova dell'utente in corso)
Come la 9-2, con le protezioni decise nella 9-3. Un altro sblocco del signer.
- **Conto:** deposito da 1 USDC e prelievo, passo per passo; *Enable* dopo il primo deposito e *Disable*. Li paga il wallet, con un po' di SOL.
- **Ordini:** a mercato e limite, stop, take profit, trailing, pareggio e chiusura a un'ora. Da 15 a 20 USDC per ora. Una posizione si
  apre con un ordine e si chiude tutta.
- **Protezioni:** se uno stop scatta ma non chiude, chiude il motore e avvisa su Telegram. *Flatten* e guardia della liquidazione come altrove.
- **Restano fuori** i bot. Sulla rete di prova Imperial non c'è: in sviluppo la sua pagina dice che non è raggiungibile.
- **La prova dell'utente:** deposito di circa 30 USDC, *Enable*, un ordine a mercato da 16–18 USDC con stop e take profit, chiusura, un
  limite lontano dal prezzo da annullare, un prelievo. Se gli ordini si ritrovano, si toglie il tetto di 20 USDC.
- **Primo tentativo, 2026-12-26:** deposito e *Enable* riusciti; due ordini a mercato rifiutati da Imperial, senza spese. Li vuole in
  dollari, non in monete come dice la sua documentazione: corretto, da riprovare.
- **Secondo tentativo, 2026-12-26:** ordine a mercato eseguito per intero e ritrovato, stop e take profit partiti con lui. Rifiutati invece
  quelli aggiunti o spostati dopo e la chiusura: Imperial vuole anche il valore della posizione. Corretto e in
  produzione alle 21:51 UTC: stop, take profit e trailing su una posizione aperta sono accettati,
  il trailing si è spostato da solo e la chiusura a mercato è riuscita alle 22:11.

### 9-4b — Trailing stop del DEX (fatto, in produzione e provato il 2026-12-27, [ADR 0058](../adr/0058-trailing-della-piattaforma.md))
Vale per Hyperliquid, Pacifica e Imperial. Per i bot resta quello del motore.
- **Codice:** il trailing nativo nei tre adapter, nel motore (con il ritorno al nostro stop se il DEX rifiuta) e nel signer. Nell'app il
  livello detto dal DEX.
- **Rilascio:** il signer riparte bloccato, **va sbloccato una volta**.
- **La prova dell'utente:** su ogni DEX una posizione piccola con un trailing stretto, fino allo scatto. Un DEX alla volta, si parte da
  Imperial.
- **Finito quando** sui tre DEX il trailing ha seguito il prezzo, chiuso la posizione e il risultato è giusto nello storico.
- **Esito, 2026-12-27:** scattato e chiuso su tutti e tre. Corretto un errore del motore, che dopo un trailing su una parte della posizione
  chiudeva anche il resto: con un ordine vero su una parte è ancora da vedere.
- **Aggiunto lo stesso giorno, chiesto dall'utente:** con una posizione già aperta il modulo d'ordine mostra come diventa (quantità, prezzo
  medio, liquidazione, parte senza stop).

### 9-4c — Imperial senza i limiti della prova (chiesto dall'utente, in produzione e provato il 2026-12-27)
- **Tolto il tetto di 20 USDC per ordine:** vale quello della piattaforma, 500. I due scambi segnati come "fatti da altri" erano lo short di SOL
  aperto e chiuso a mano dall'utente sul sito.
- **Si può chiudere una parte**, mettere stop, take profit e trailing su una parte, e aggiungere a una posizione aperta.
- **Restano:** niente chiusure a limite né *post-only*, che Imperial non ha; niente ordini contro la posizione, che ne aprirebbero una seconda.
- Resta la prudenza su un invio senza risposta (`provenLookup`): non è ancora capitato, quindi in quel caso il wallet continua a fermarsi.
- **Rilascio:** il signer non cambia, non va sbloccato.
- **Finito quando** l'utente ha chiuso metà di una posizione vera, messo un take profit su una parte e aggiunto a una posizione.
- **Esito, 2026-12-27:** tutto riuscito con ordini veri. Resta da vedere scattare un'uscita su una parte.
- **Dopo la prova, chiesto dall'utente:** tolto il pulsante *Trading key / Disable* da Imperial, come sugli altri DEX; nella Overview di Agents
  *Latest movements* mostra anche le ultime venti posizioni chiuse di tutti i wallet e DEX.

### 9-5 — Arch senza soldi (fatto il 2026-12-27, per la parte possibile)
**La rete di prova dei perp di Arch è spenta**, quindi il giro con dollari finti non si può fare. Al suo posto, come per Imperial, controlli
contro dati pubblici veri: firme, conto, chiave per gli ordini, depositi, prelievi e ricerca degli ordini. **Tutto quello che si poteva
controllare torna.** Risultati nella [ricerca 12](../research/12-trading-sui-dex-con-airdrop.md). Nessuna modifica all'app.

**Restano da vedere con soldi veri:** un ordine eseguito, uno stop che scatta, un deposito e un prelievo. Su Imperial proprio lì sono usciti
tre errori che la documentazione non faceva prevedere.

### 9-6 — Arch nell'app (confermata il 2026-12-27)
[ADR 0060](../adr/0060-arch-nell-app.md), accettato dall'utente il 2026-12-27, in tre blocchi:
- **9-6a, conto e denaro: in produzione dal 2026-12-27 (20:40 UTC).** *Enable* riuscito, con l'ARCH arrivato da solo. Nella pagina del wallet c'è *Arch* fra gli exchange: *Enable*, versamento
  da cinque reti, prelievo verso il wallet o un indirizzo della rubrica, saldo. **Provata con soldi veri lo stesso giorno:** 11 USDC versati da fuori, 11 prelevati, 10,90 arrivati in mezzo minuto.
- **9-6b, ordini: in produzione dal 2026-12-27 (23:12 UTC), provata dall'utente con ordini veri la stessa notte.** A mercato e a limite, stop, take profit, trailing, chiusure in parte,
  *Flatten*, guardia della liquidazione, all'inizio al massimo 20 USDC per ordine che apre. La chiave per gli ordini si rinnova da sola. Riusciti:
  apertura e chiusura a mercato, stop anche dentro l'ordine, take profit, trailing, chiusura di metà, un limite annullato, uno stop scattato
  ([passi](../prove-da-fare.md)).
- **9-6c, dopo i primi ordini veri: fatta e pubblicata il 2026-12-28.** Tetto di 20 USDC tolto: vale quello della piattaforma, 500. Nessuna
  correzione necessaria: ogni ordine si ritrova con il solo numero di partenza. Il signer non cambia. Lo stop scattato la
  stessa notte ha chiuso bene; l'app lo segnava però *Cancelled*, ora *Partly filled* (era più grande della posizione rimasta).

Un terzo tipo di indirizzo nei wallet, il deposito in USDC dal ponte di Arch, gli ordini. **Nessun limite al denaro sul conto** (l'utente,
2026-12-26: tiene già circa 100 dollari per DEX). La pagina del deposito dice il rischio qui sotto.

Ogni blocco si chiude con i controlli del progetto verdi, un commit e, con l'ok dell'utente, il deploy.

## Arch: conviene?
**Tecnicamente è il migliore dei tre** per la nostra app: ogni ordine è firmato, l'accesso non può prelevare, un ordine perso si ritrova, e
uno stop che non riesce a chiudere riprova da solo.

**Il problema è chi sta dall'altra parte.** Quasi ogni scambio è contro il market maker di Arch. Il 2026-12-27 ha circa 44.500 dollari, contro
704.000 di posizioni nette dei clienti (erano 595.000 il giorno prima), e il fondo di sicurezza ne ha 866. Se non si copre altrove, un rialzo
di BTC del 15% o un calo di HYPE del 18% cancella il suo capitale. Se si copre, non lo pubblica.

Quindi sì a somme che si possono perdere per intero, no a tenerci capitale. Si riguarda se il suo capitale cresce o se pubblica le coperture.

## Rischi
- **DEX giovani:** i fondi stanno sulle loro reti e contratti. Tenerci solo ciò che serve.
- **TxFlow può non rispondere** o dire di no. Per questo il blocco successivo è Imperial.
- **Stop non eseguito su TxFlow:** se scatta e il mercato è troppo lontano, la posizione resta scoperta.
- **Punti senza valore noto:** nessuno dei DEX lo garantisce.
