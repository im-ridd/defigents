# 0061 — Eye test: la prova dell'occhio nel Lab

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-28)
- **Data:** 2026-12-28
- **Base:** [ricerca 16](../research/16-rimbalzi-dopo-movimenti-bruschi.md) · [ADR 0004](0004-multi-tenancy-rls.md) (RLS) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md) (tabelle globali)

## Contesto
Le regole automatiche sui rimbalzi non hanno passato le verifiche. L'utente segue i grafici da anni e pensa di riconoscere i momenti buoni:
per saperlo serve una prova su grafici del passato, senza moneta né data. La prima versione girava solo sul suo PC; la vuole usare dal
telefono, e poter provare allo stesso modo altre strategie.

## Decisione
- **Sta nel Lab, solo per l'operatore.** Per chiunque altro l'API risponde "Not found".
- **Una prova è un mazzo che non cambia più.** Definizione e domande si caricano insieme (`app.save_eye_test_deck`); lo stesso `id` con altro
  contenuto è rifiutato. Per cambiare qualcosa serve un `id` nuovo.
- **Ogni domanda porta con sé le sue candele e niente altro** (circa 55 KB): 650 candele chiuse per ogni durata, più quelle da 5 minuti delle
  72 ore dopo. Le candele complete (400 MB) restano sul PC, dove `tools/eye-test` cerca i momenti e prepara il file.
- **Moneta, data e seguito non lasciano il server** prima del dovuto: il seguito dopo la risposta, moneta e data dopo l'ultima domanda. I prezzi
  partono da 100, i tempi si contano da adesso.
- **Le risposte sono della persona** (RLS sull'utente) **e si possono solo aggiungere:** l'app non ha il permesso di cambiarle o cancellarle. Si
  salvano prima di mostrare com'è andata.
- **Ogni decisione dice quale grafico aveva davanti** (domanda e minuti passati). Se intanto si è andati avanti da un altro dispositivo, è rifiutata.
- **I calcoli sono puri**, in `packages/eye-test`; gli indicatori sono quelli di `packages/strategies`. Prezzi e risultati sono `number`: sono
  grafici in scala e operazioni finte, mai importi (stessa eccezione dell'ADR 0040 per gli indicatori).

## Condizioni per passare
Fissate prima della prima risposta, si leggono **una volta sola, dopo l'ultima domanda**. Tutte e cinque:
1. almeno 80 operazioni eseguite;
2. media sopra zero, e almeno 2 volte la sua incertezza;
3. ancora sopra zero con costi doppi;
4. meglio del 95% delle stesse operazioni messe su domande a caso;
5. ancora sopra zero senza le 3 operazioni migliori.

## Verificato
- **Stessi numeri della versione locale:** 400 domande con risposte a caso, 4,2 milioni di valori confrontati. Operazioni e risultati identici; i
  grafici differiscono solo per l'arrotondamento a sei cifre. La versione locale era stata ricalcolata a parte in Python, senza differenze.
- **Stesse domande** quando si estraggono di nuovo dalle candele.
- **La pagina** provata con tocchi simulati a 390 × 700 e con il mouse a 1440 × 860: zoom, scorrimento, linee, + e −, risposta, risultati.

## Alternative scartate
- **Aprire al telefono la pagina del PC:** il PC dovrebbe restare acceso, e le risposte starebbero in due posti.
- **Caricare tutte le candele sul server:** 400 MB per usarne 22.
- **Far cercare i momenti al server:** richiede le candele complete, e serve solo quando nasce una prova nuova.

## Limiti
- Chi segue i grafici da anni può riconoscere un momento famoso anche senza nome e data.
- Il funding non c'è. In 5 domande su 410 manca qualche candela negli archivi (fino a tre ore in fondo a una).

## Quando rivederla
Se la prova si apre ad altri utenti: le condizioni e i limiti d'uso vanno ripensati.
