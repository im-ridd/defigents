# 0051 — Ordini su Pacifica: stop che cambiano id, ordini senza risposta, letture contate

- **Stato:** Accettato il 2026-12-25, con il via dell'utente al deploy della 8-4. Aggiornato lo stesso giorno dopo i primi ordini veri
  (8-4c, in fondo).
- **Data:** 2026-12-25
- **Base:** [ADR 0042](0042-esecuzione-di-agents.md) (motore, riconciliazione) · [ADR 0049](0049-motore-e-api-per-piu-dex.md) (più
  DEX) · [ADR 0050](0050-conto-pacifica-nel-signer.md) (signer e conto) · [ricerca 05](../research/05-esecuzione.md)

## Contesto
Il motore è nato su Hyperliquid e dava per scontate quattro cose che su Pacifica non valgono:

1. **Un ordine tiene il suo id per sempre.** Su Pacifica uno stop che scatta finisce, e al suo posto nasce un ordine a mercato con un
   altro numero e senza il nostro id. Il motore lo avrebbe preso per l'ordine di un estraneo e avrebbe messo in pausa il wallet proprio
   mentre lo stop faceva il suo lavoro.
2. **Più ordini partono insieme.** Pacifica ne prende uno per volta; solo l'ordine di ingresso può portare con sé uno stop e un take
   profit.
3. **"Ordine non trovato" vuol dire "mai arrivato".** Su Hyperliquid è verificato. Su Pacifica nessuno l'ha ancora provato con un ordine
   vero.
4. **Le letture costano poco.** Pacifica dà circa 100 crediti al minuto per indirizzo, e ogni lettura dello storico ne costa 9 o 10.

## Decisione
- **Ogni adapter dichiara come si comporta il suo DEX** (`VenueFeatures`), e il motore si regola su quello, mai sul nome del DEX:
  - `stableIds`: gli ordini tengono il loro id;
  - `endsExits`: il DEX toglie da solo stop e take profit quando la posizione non c'è più;
  - `provenLookup`: la ricerca di un ordine senza risposta è verificata.

  Su Hyperliquid sono tutte vere, e lì non cambia niente. Su Pacifica sono tutte false.
- **Stop scattato:** il motore segue lo stop fino all'ordine che ne ha preso il posto, e gli assegna il nuovo numero e la vendita. Una
  vendita che nessuno conosce aspetta 45 secondi se uno stop può spiegarla; poi è di un estraneo, e il wallet va in pausa come sempre.
- **Un'azione firmata per ordine.** Un ordine rifiutato non ferma gli altri. Prima dell'ingresso si impostano margine isolato e leva,
  solo se il conto non li ha già.
- **Ordine senza risposta:** non si rimanda mai. Si cerca con il nostro id fra gli ordini aperti e nello storico. Se dopo 80 secondi
  dall'invio non c'è (20 di validità più 60 di margine), il motore mette in pausa il wallet, lo scrive nel registro e avvisa su Telegram
  una volta sola: "controlla il conto su Pacifica".
- **Stop e take profit rimasti senza posizione** li toglie il motore, ma solo se l'ordine di ingresso è finito e la posizione manca da
  almeno 10 secondi: Pacifica avverte che la lettura delle posizioni può essere in ritardo, e togliere uno stop vivo è peggio che
  lasciarne uno di troppo.
- **Le vendite si leggono solo quando serve:** se saldo e posizioni non sono cambiati, niente può essere stato scambiato. Il motore ha
  70 crediti al minuto per le letture. Gli ordini non aspettano mai.
- **Le pagine hanno un budget a parte**, 50 crediti al minuto nel worker, e rileggono ogni 15 secondi. Mercati, prezzi e candele sono
  condivisi fra chi guarda. La somma con il motore può superare i 100 crediti: accettato, perché nessuno dei due li usa tutti di
  continuo e una lettura rifiutata si ripete.
- **Mercati:** si apre solo su monete di un elenco scritto a mano, con almeno 250.000 dollari di scambi nelle 24 ore. Su tutti gli altri
  (azioni, materie prime, monete poco trattate) si può solo chiudere.
- **Tetto di 20 USDC** per gli ordini che aprono, scritto accanto al DEX (`TradingVenue.openingCap`): lo applicano API e motore. Il tetto
  del signer (500 USDC) resta sopra. Si toglie quando la ricerca è verificata con un ordine vero, insieme a `provenLookup`.
- **Il signer non cambia:** le azioni di questo blocco sono quelle già accettate dalla 8-3.

## Alternative
- **Trattare la vendita di uno stop come di un estraneo e togliere la pausa.** Si perderebbe la difesa contro chi usa la chiave altrove.
- **Rimandare un ordine non trovato.** Con una ricerca non verificata rischia di aprire due posizioni.
- **Fidarsi subito di "non trovato".** Se la ricerca sbagliasse, resterebbe una posizione che l'app non conosce.
- **Streaming degli ordini del conto** al posto delle letture. Meno crediti, ma un secondo percorso da tenere allineato: ha senso con i
  bot (8-5) o con molti wallet.
- **Usare l'ordine a mercato di Pacifica.** Non ha un prezzo massimo che il signer possa controllare.

## Conseguenze
- Un DEX nuovo dichiara il suo comportamento e riusa tutto il resto.
- Una pausa "ordine senza risposta" può arrivare anche quando l'ordine non è mai partito: l'utente guarda il conto e riprende.
- Uno stop su Pacifica scatta sul prezzo di riferimento e chiude a mercato: la piattaforma accetta fino a circa l'8% di scarto, quindi
  su un mercato sottile può chiudere lontano dal suo prezzo.
- Con molti wallet i crediti non bastano: una lettura al minuto per wallet, più gli ordini. Una chiave API gratuita porta il limite a
  300.

## Verifica
- Le letture usano risposte registrate da conti pubblici, fra cui stop scattati davvero: i due ordini si legano entro 2 millesimi di
  secondo.
- Le azioni dell'adapter passano dal controllo del signer e ne escono uguali.
- Su Hyperliquid le azioni da firmare e le richieste sono le stesse di prima.
- **Non verificato prima del primo ordine vero:** la ricerca di un ordine senza risposta; se stop e take profit agganciati all'ingresso
  spariscono con una chiusura a mano; se un secondo take profit sulla stessa posizione si aggiunge al primo o lo sostituisce. Le
  risposte sono qui sotto.

## Aggiornamento dopo i primi ordini veri (2026-12-25, 8-4c)
Un long BTC da circa 20 USDC, con uscite messe all'apertura e dopo, poi chiuso a mano. Che cosa si è visto e che cosa cambia:

- **La ricerca con il nostro id funziona** su ingresso, chiusura, stop e uscite agganciate all'ingresso. `provenLookup` diventa vera
  anche per Pacifica e il tetto di 20 USDC si toglie. `openingCap` resta come possibilità per un DEX nuovo.
- **`set_position_tpsl` perde il nostro id.** Un take profit messo su una posizione aperta non si poteva né ritrovare né cancellare, e
  il motore metteva in pausa il wallet. Ora è un ordine limite che può solo chiudere, al prezzo scelto: tiene l'id e costa lo 0,015%
  invece dello 0,04%. In cambio può chiudere solo in parte, se il prezzo tocca appena quel livello. La cancellazione deve quindi sapere
  se il take profit era partito con l'ingresso (`VenueCancelRequest.withEntry`): i due casi hanno operazioni diverse.
- **Con una chiusura a mano Pacifica toglie da sola stop e take profit agganciati.** `endsExits` resta falsa, perché non è verificato
  per un take profit scritto come ordine limite: il motore toglie quello che rimane.
- **Un secondo stop si aggiunge al primo.**
- **La guardia della liquidazione tiene conto della leva**, su tutti i DEX. A 10x una posizione nasce al 9% dalla liquidazione, a 20x al
  4%: le soglie fisse (10% e 5%) scattavano appena aperta. Le soglie scelte dall'utente ora sono un massimo: l'avviso arriva al più tardi
  a metà della distanza iniziale, la riduzione a tre quarti (`guardFor`). Con leva fino a circa 5x non cambia niente.

## Quando rivederla
- Se Pacifica lega lo stop al suo ordine con un campo: si toglie l'abbinamento per ora e importo.
- Se le letture superano i crediti: chiave API o streaming del conto.
