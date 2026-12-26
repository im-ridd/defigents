# 0058 — Il trailing stop lo tiene il DEX, quando lo sa fare

- **Stato:** Proposto il 2026-12-26. La direzione l'ha scelta l'utente ("se la piattaforma ce l'ha usiamo il loro"); da confermare i dettagli.
- **Data:** 2026-12-26
- **Base:** [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (ordini nativi quando ci sono) ·
  [ADR 0042](0042-esecuzione-di-agents.md) (uscite tenute dal motore) · [ADR 0051](0051-ordini-su-pacifica.md) (ordini senza risposta) ·
  [ADR 0057](0057-accesso-a-imperial.md) (Imperial) · [ricerca 05](../research/05-esecuzione.md#trailing-stop-dei-tre-dex-2026-12-26)

## Contesto
Oggi il trailing è del motore: calcola il livello e sposta uno stop vero sul DEX, di almeno lo 0,2% e al massimo ogni 30 secondi (90 su
Imperial). Con una distanza stretta è grossolano, e se il motore si ferma lo stop non si sposta più. Hyperliquid, Pacifica e Imperial hanno
tutti e tre un trailing loro, ma con regole diverse.

## Decisione
### 1. Un ordine solo sul DEX, sotto la stessa uscita del motore
L'uscita *trailing* resta nel motore, che ne segue la vita. Cambia l'ordine che mette sul DEX: **un trailing nativo, una volta sola**, al
posto di tanti stop spostati. Restano uguali l'attesa dell'ingresso, il collegamento agli scambi, l'annullamento quando la posizione finisce.

### 2. Quando resta il nostro
- Bot: la distanza cambia a ogni candela e su Hyperliquid il trailing non si può modificare. Inoltre il simulatore usa le stesse regole.
- Una richiesta che il DEX non sa fare, per esempio il prezzo di partenza su Imperial.
- Il DEX rifiuta il trailing: il motore mette subito il suo stop, così la posizione non resta scoperta, e lo scrive accanto all'ordine.

### 3. Le differenze stanno negli adapter
- **Prezzo che lo fa scattare:** *mark* su tutti e tre, come gli altri stop.
- **Hyperliquid:** percentuale o dollari, prezzo di partenza. Si cambia solo togliendolo e rimettendolo, quindi riparte dal prezzo del
  momento: prima il nuovo, poi via il vecchio.
- **Pacifica:** percentuale o dollari, prezzo di partenza. Legato alla posizione: ne segue la quantità e sparisce con lei. Si modifica.
- **Imperial:** solo dollari. La percentuale chiesta diventa dollari quando l'ordine parte, e l'app mostra entrambe le cose.

### 4. Ordine senza risposta
Nessuno dei tre accetta il nostro id. Il motore cerca fra i trailing aperti quello con lo stesso mercato, lato e distanza nato dopo
l'invio. Se non c'è, mette il suo stop. Un doppione non può aprire niente: ogni trailing può solo ridurre.

### 5. Scattato ma non eseguito
Il trailing scatta una volta sola e può chiudere solo in parte. Il controllo che oggi vale per Imperial (posizione ancora aperta 45 secondi
dopo lo scatto: il motore chiude e avvisa) vale per ogni trailing nativo.

### 6. Il signer
Impara a leggere il trailing dei tre DEX e lo accetta solo se riduce una posizione. **Una sola modifica per tutti e tre, quindi un solo sblocco.**

## Alternative
- **Tenere il nostro con un passo più fine.** Più spostamenti e più limiti consumati, e si ferma comunque con il motore.
- **Trailing nativo più il nostro stop sotto.** Due ordini che chiudono la stessa posizione: più casi da gestire. Chi vuole un limite fisso
  mette già oggi uno stop normale accanto al trailing.

## Conseguenze
- Il trailing segue il prezzo anche con il motore spento.
- Un trailing già attivo al momento del rilascio resta del motore fino alla sua fine.
- Il livello mostrato nell'app è quello che dice il DEX; dove non lo dice, è calcolato da noi e segnato come stima.
- La posizione può chiudersi a un prezzo peggiore del livello: quando scatta parte un ordine a mercato, come oggi.

## Da verificare con un ordine vero per DEX
- Hyperliquid: se il trailing sparisce quando la posizione si chiude, se il numero resta lo stesso dopo lo scatto, la distanza minima.
- Pacifica: che la chiave degli ordini basti e che il trailing si legga fra quelli aperti.
- Imperial: unità e significato di `worstPrice` e `ratchetSize`, se serve il valore della posizione come per gli stop, se conta nei 50 l'ora.

## Quando rivederla
Quando un DEX accetta il nostro id o cambia le regole, o quando i bot veri useranno Pacifica o Imperial, che permettono di modificarlo.
