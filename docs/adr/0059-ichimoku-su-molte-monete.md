# 0059 — Ichimoku su molte monete: una revisione ogni notte, prima in paper

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-27). Vale solo per la prova con soldi finti: i fondi veri avranno la loro
  decisione, se ci si arriva.
- **Data:** 2026-12-27
- **Base:** piano [Agents 10](../piani/fase-agents-10.md) · simulazione in [`spikes/strategies`](../../spikes/strategies/README.md)
  (`run-ichimoku.ts`) · [ADR 0048](0048-funding-fra-monete.md) (Crowded coins, di cui riusa conto, tabelle e letture)

## Contesto
L'utente vuole provare una tecnica vista usare sulle azioni: guardare molti grafici, aprire solo quando tutte le condizioni di Ichimoku
sono vere e lasciar correre con uno stop che segue il prezzo. In simulazione, sui prezzi di Hyperliquid dal 2024, rende circa il 17%
l'anno con una discesa peggiore del 24%. La stima è fragile: l'uscita sulla Kijun è stata scelta fra sei versioni dopo aver visto i
risultati. La prova serve a **scartarla o a trovare errori**.

## Decisione
- **Le regole sono quelle del piano, congelate** in `ICHIMOKU_RULES`. Chi avvia sceglie solo il capitale (1.000–5.000 USDC).
- **Un bot simulato a sé, non una strategia a blocchi** dell'[ADR 0044](0044-strategie-e-bot.md): quelle lavorano su un mercato solo, qui
  si scelgono dieci monete fra trenta e i posti liberi dipendono da tutte.
- **Le regole sono pure**, in `packages/strategies/src/ichimoku`: condizioni, segnali, uscite. Il worker legge e salva (`ichimoku.ts`).
- **Quello che è uguale a Crowded coins si scrive una volta sola:** conto, prezzi, funding, stop e chiusure stanno in `HeldCoins`
  (`packages/strategies/src/basket/held.ts`) e in `held-coins.ts` del worker. Crowded coins, già in corso, dà gli stessi numeri di prima.
- **Una revisione al giorno, dopo mezzanotte UTC.** Prima chiude, poi apre con i posti e i soldi rimasti. Le candele si leggono sul
  momento e non si salvano.
- **Un segnale vale solo il primo giorno e solo per sei ore.** Una revisione fatta più tardi (prova avviata di pomeriggio, worker fermo)
  aggiorna la lista e chiude ciò che deve, ma non apre: il prezzo non è più quello del segnale.
- **Se manca una candela aspetta due ore,** poi fa senza quella moneta. Con la fonte ferma si interrompe dopo sei letture fallite e
  riprova l'ora dopo. Una posizione senza candela resta aperta fino al giorno dopo, con il suo stop, e il diario lo dice.
- **Lo stop di sicurezza è fisso,** a tre ATR dal prezzo pagato. Si controlla ogni ora sugli scambi veri, minuto per minuto, e si riempie
  all'1% peggio del livello.
- **Le stesse tabelle delle prove,** con `kind: "ichimoku"`. Nessuna migrazione.
- **Un job suo ogni ora, all'ottavo minuto:** quattro dopo quello di Crowded coins, che il lunedì legge le stesse candele.
- **Telegram** dice cosa apre e chiude. Le notti senza operazioni restano solo nel diario.

## Verificato
- **Le regole danno le stesse operazioni della simulazione:** rilanciate sui suoi dati (`node src/run-ichimoku.ts lab`), 633 operazioni su
  633 con stessa moneta, verso, giorni e motivo. +16,5% l'anno contro +17,0%: la differenza sono gli stop, che l'app riempie peggio.
- **Il confronto ha trovato un errore nella simulazione:** pagava il funding sul valore d'ingresso invece che su quello del giorno.
  Corretto; prima dava +19,0%.
- **Crowded coins non cambia:** la sua verifica (`check-lab.ts`) dà un risultato identico riga per riga, prima e dopo.
- **Una notte vera** il 2026-12-27, senza salvare niente, con le candele di quel giorno: 30 monete guardate, 14 con tutte le condizioni,
  due segnali nuovi aperti sui book veri (XRP e FARTCOIN, short). La lettura dura circa un minuto e un quarto dal computer dell'utente.
  Costo degli ordini: 0,54 dollari ogni 1.000 scambiati, contro gli 0,65–0,85 della simulazione. Provati anche tre ore dopo e la chiusura.

## Alternative scartate
- **Il motore dei bot (`apps/engine`):** un mercato per bot. Ha senso solo per i fondi veri.
- **Copiare il codice di Crowded coins:** due conti simulati da correggere due volte.
- **Trailing a distanza fissa:** in simulazione perde sui prezzi di Hyperliquid.
- **Aprire anche i segnali vecchi all'avvio,** per riempire subito i posti: non è la regola simulata.

## Limiti
- **Il controllo a fine giornata è uno solo:** se il worker resta fermo un giorno intero, la chiusura di quel giorno non si guarda più.
- **Niente liquidazione né lotti minimi.** In simulazione le posizioni insieme non superano mai il 90% del capitale.
- **Lo stop è una stima,** come per Crowded coins.

## Quando rivederla
A 13 e a 26 settimane dall'avvio, o prima se scende oltre il 25%, con le soglie del piano. Prima di qualunque ordine vero: motore a più
mercati, stop sull'exchange per ogni moneta, un mandato che non elenca i mercati uno per uno.
