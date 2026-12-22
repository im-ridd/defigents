# ADR 0028 — Profitti e perdite delle coin (costo medio)

- **Stato:** accettata il 2026-12-04 (Fase 4b, blocchi 4b-2 e 4b-3)
- **Contesto:** l'utente vuole sapere quanto guadagna o perde, per coin e in totale, prima della fase degli
  airdrop ([piano](../piani/fase-4b-analisi.md)). Abbiamo lo storico delle transazioni (ADR 0017), i prezzi
  passati giornalieri dal primo movimento (ADR 0021) e i saldi attuali; non abbiamo gli ordini degli exchange.

## Decisione
- **Un registro del costo per asset** (`CostLedger` in `core`, puro), movimento per movimento in ordine di tempo,
  al **costo medio ponderato** (scelta dell'utente). Ogni valore è tenuto in dollari, euro e bitcoin insieme, ognuno
  al cambio del momento del movimento: il profitto in euro è quello vero di chi investe in euro.
- **Come le transazioni diventano eventi** (API, `pnl.ts`):
  - swap e scambi del mercato interno: le coin uscite sono **vendute** al prezzo del momento (profitto realizzato
    = valore − costo medio), quelle entrate **comprate** a quel prezzo;
  - staking e chiamate a contratti con coin in uscita e in entrata (power up, depositi che danno un token di
    interesse): **conversione**, il costo di ciò che esce passa a ciò che entra, diviso per valore di mercato;
  - trasferimenti tra due wallet del workspace (controparte = un nostro indirizzo): nessun evento;
  - ricevute da fuori (anche ricompense e airdrop, scelta dell'utente): acquisto al valore del giorno;
  - invii fuori: le coin escono al costo medio, senza profitto (potrebbe essere un regalo o un exchange non
    collegato);
  - commissioni di rete: le coin escono, il loro costo resta sulle altre (scelta dell'utente).
- **Coin senza storico** (exchange, reti approssimate): quello che si tiene oltre ciò che lo storico spiega è
  comprato al prezzo del primo giorno in cui l'app l'ha visto in un saldo (scelta dell'utente); la pagina lo dice
  con la quota ("18% priced at Nov 30, first seen") solo da 1% del valore della coin in su: sotto è polvere
  (ricompense di staking pagate senza transazione, arrotondamenti). Le coin arrivate senza prezzo sono segnate da
  5% del valore in su.
- **Prezzi:** l'ultimo prezzo dell'asset prima del movimento, al massimo 4 giorni prima. Le serie dei prezzi si
  leggono intere in una query (una ricerca per movimento nella hypertable era molto più lenta); il risultato resta
  in memoria 2 minuti per workspace e wallet.
- **Dove si vede:** pagina Analytics (totale, barre per coin, tabella), card Analytics della home, pagina della
  coin, colonna "P&L" della lista delle coin.

## Aggiornamento del 2026-12-22: prezzi letti solo dove servono
Il calcolo leggeva tutti i prezzi salvati delle coin (uno ogni 15 minuti: circa 700.000 righe, più 22.000 al giorno) e
riempiva la memoria dell'API: 24 riavvii in quattro giorni, visti dall'utente come "Unexpected response from the
server". Ora chiede i **momenti** che gli servono (`PriceNeeds`) e il database rende solo l'ultimo prezzo prima di
ognuno: circa 13.000 righe, con gli stessi prezzi (confronto su 65.716 ricerche del database di sviluppo, nessuna
differenza). La memoria usata cresce con i movimenti dei wallet, non più col passare del tempo.

## Alternative scartate
- **FIFO:** più vicino a certi calcoli fiscali, meno leggibile; non è un calcolo fiscale.
- **Costo zero per ricompense e airdrop:** il loro guadagno è già in Earn; il PnL misura il prezzo dopo.
- **Escludere le coin senza storico:** l'utente ha preferito il prezzo del primo giorno visto.
- **Salvare il registro nel worker:** non serve finché il calcolo sta in un secondo; da rivedere se cresce.

## Conseguenze
- Il risultato dipende dalla completezza dello storico: dove mancano movimenti (reti approssimate) il costo è
  parziale e la coin è segnata.
- Uno swap fatto con una chiamata a contratto generica (non riconosciuto come swap) sposta il costo invece di
  realizzare un profitto: il profitto si vedrà alla vendita.
- I cambi passati in euro arrivano col recupero dei prezzi di EURC; finché mancano, la cifra in euro usa il cambio
  di oggi.

## Quando rivederla
Se il calcolo supera qualche secondo, se servono il PnL per periodo o il grafico del PnL nel tempo, se si leggono
gli ordini degli exchange, o per un export fiscale.
