# 0058 — Il trailing stop lo tiene il DEX, quando lo sa fare

- **Stato:** Accettato il 2026-12-26 ("confermo il piano, procedi con il trailing dei DEX"). Codice fatto il 2026-12-27; da provare con ordini veri.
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
- Un trailing già servito da uno stop del motore al momento del rilascio.
- Il DEX rifiuta il trailing o lo toglie senza chiudere: il motore mette subito il suo stop, e da lì in poi lo sposta lui. Se il prezzo è
  già oltre il livello, chiude a mercato. L'app scrive accanto all'ordine chi lo tiene: *held by the exchange* o *moved by the app*.

### 3. Le differenze stanno negli adapter
- **Prezzo che lo fa scattare:** *mark* su tutti e tre, come gli altri stop.
- **Hyperliquid:** percentuale o dollari, prezzo di partenza. Sparisce da solo con la posizione. Si annulla con il suo numero.
- **Pacifica:** percentuale o dollari, prezzo di partenza. Per le nostre monete, non per tutta la posizione, ma legato a quella: sparisce con
  lei. Quando scatta lascia un ordine a mercato con un altro numero, che il motore ritrova dalla strategia.
- **Imperial:** solo dollari, sempre per tutta la posizione. La percentuale chiesta diventa dollari quando l'ordine parte, e l'app mostra
  entrambe le cose. Non vende mai a un livello peggiore di `worstPrice`, e comincia a seguire quando il prezzo lo supera di una distanza:
  - con un prezzo di partenza, `worstPrice` sta una distanza dietro quel prezzo, così comincia proprio lì;
  - senza, sta un altro 5% più indietro: parte subito, e un salto del prezzo fino al 5% oltre il livello è coperto.

Esempio su Imperial: long su SOL a 150, trailing all'1%. Parte con 1,50 dollari di distanza; se SOL sale a 160 lo stop è a 158,50, mentre
l'1% di 160 sarebbe 158,40.

### 4. Ordine senza risposta
Nessuno dei tre accetta il nostro id. Il motore cerca fra i trailing aperti quello con lo stesso mercato, lato e distanza nato dopo
l'invio, poi fra quelli finiti. Se non c'è, mette il suo stop. Un doppione non può aprire niente: ogni trailing può solo ridurre.
Uno scambio o un ordine senza numero nostro, arrivato mentre c'è un trailing dello stesso mercato e lato, si cerca prima di chiamarlo
"fatto da altri": quella voce mette in pausa il wallet.

### 5. Scattato ma non eseguito
Il trailing scatta una volta sola e può chiudere solo in parte. Il controllo che oggi vale per Imperial (posizione ancora aperta 45 secondi
dopo lo scatto: il motore chiude e avvisa) vale per ogni trailing nativo. Usa solo il livello **detto dal DEX**, letto a ogni
riconciliazione (60 secondi): può essere un po' indietro, quindi interviene più tardi e mai prima del dovuto.

### 6. Il signer
Impara a leggere il trailing dei tre DEX e lo accetta solo se riduce una posizione. **Una sola modifica per tutti e tre, quindi un solo sblocco.**

## Alternative
- **Tenere il nostro con un passo più fine.** Più spostamenti e più limiti consumati, e si ferma comunque con il motore.
- **Trailing nativo più il nostro stop sotto.** Due ordini che chiudono la stessa posizione: più casi da gestire. Chi vuole un limite fisso
  mette già oggi uno stop normale accanto al trailing.

## Conseguenze
- Il trailing segue il prezzo anche con il motore spento.
- Un trailing già attivo al momento del rilascio resta del motore fino alla sua fine.
- Il livello mostrato nell'app è quello che dice il DEX; se nel frattempo il prezzo è migliorato, è ricalcolato con la stessa distanza.
- La posizione può chiudersi a un prezzo peggiore del livello: quando scatta parte un ordine a mercato, come oggi.

## Da verificare con un ordine vero per DEX
- Hyperliquid: se il numero resta lo stesso dopo lo scatto (il motore regge entrambi i casi), la distanza minima.
- Pacifica: che la chiave degli ordini basti per mandarlo e toglierlo.
- Imperial: che accetti la nostra richiesta, scritta come quella del suo sito, e se il trailing conta nei 50 ordini l'ora.

Già verificato leggendo trailing veri di conti pubblici: fine del trailing con la posizione su Hyperliquid, trailing aperti e finiti di
Pacifica, unità e significato dei prezzi su Imperial.

## Quando rivederla
Quando un DEX accetta il nostro id o cambia le regole, o quando i bot veri useranno Pacifica o Imperial, che permettono di modificarlo.
