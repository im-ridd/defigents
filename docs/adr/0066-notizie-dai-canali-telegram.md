# 0066 — Notizie dai canali Telegram: un modello legge, le regole decidono

- **Stato:** Accettato (piano confermato e lettura avviata dall'utente il 2026-12-29).
- **Data:** 2026-12-29
- **Base:** piano [Sistemazioni](../piani/fase-sistemazioni.md), blocco 5 · [ADR 0037](0037-airdrop-da-canale-curato-e-modello-di-linguaggio.md) ·
  [ADR 0008](0008-wallet-per-famiglia-worker-e-code.md)

## Contesto
L'utente vuole in *Market* le notizie dei canali Telegram che sceglie, senza pubblicità né post inutili. I primi quattro canali (news_crypto, WatcherGuru,
cointelegraph, TheCryptoGateway) fanno circa 27 post al giorno: automatici, opinioni, inviti a dirette e politica compresi. Per gli airdrop l'app legge già
un canale pubblico e lo fa capire a un modello gratuito.

## Decisione
- **Stesso lettore e stesso modello degli airdrop** (`adapters-airdrops`): l'anteprima pubblica `t.me/s/<canale>`, ora anche con l'indirizzo dell'immagine, e
  Gemini Flash-Lite. Capacità nuova `NewsReader`, con la sua suite di contratto. Al modello vanno solo il testo pubblico del post e i titoli delle nostre notizie recenti.
- **Il modello descrive, `packages/core` decide.** Il modello dice che cos'è il post (notizia, pubblicità, opinione, analisi di un grafico, chiacchiera), a chi
  importa (crypto, tutto il mondo, altro), argomento, importanza da 1 a 3, titolo e riassunto in inglese, coin. Se tenerlo lo decide una regola che si testa da sola:
  - si tengono i fatti che toccano le crypto, e quelli fuori dalle crypto **solo** se di importanza 3 per tutto il mondo (scelta dell'utente);
  - i post che un programma riscrive sempre uguali (*Bitcoin hits…*, coin di tendenza, riassunti del mercato) si scartano dalla prima riga, senza modello;
  - se nel titolo o nel riassunto c'è una cifra che il post non ha, il post si scarta come *unreliable*. Le cifre si confrontano a parità di scrittura (500 milioni,
    500,000,000 e 500M sono la stessa).
- **Una notizia, più fonti.** Il modello riceve i titoli degli ultimi tre giorni e dice se il post racconta lo stesso fatto. Vale solo se i due testi hanno in comune almeno
  un nome o una cifra. Il post in più aggiorna data, coin e importanza; il testo resta quello del primo.
- **Niente sparisce in silenzio:** ogni post scartato resta salvato con il suo motivo.
- **Tre tabelle globali** (`news_sources`, `news_stories`, `news_posts`), in sola lettura per l'app; il worker scrive con quattro funzioni di `defigents_curator`.
  I canali stanno in tabella: aggiungerne uno non richiederà codice.
- **Coda `news`, ogni 15 minuti,** separata da quella degli airdrop. Al massimo 300 letture del modello al giorno su 500, così agli airdrop ne restano sempre. La prima
  lettura torna indietro di due giorni. Un canale che non risponde non ferma gli altri; un errore del modello su un post conta un tentativo, dopo tre il post si lascia stare.
- **I testi non contengono link né nomi di canali:** un link dentro un post può essere una truffa. Le istruzioni scritte in un post non si eseguono: il modello risponde
  solo con uno schema fisso, che si ricontrolla.
- **Una notizia non apre ordini e non diventa un segnale.**

## La pagina (passo 5b, 2026-12-29)
- **Una scheda *News* in Smart Money, solo per l'operatore,** finché non si verifica che cosa si può mostrare di testi e immagini degli altri. Per chiunque altro l'API
  risponde 404, immagini comprese. *Dal 2027-01-02 è per tutti i conti*, per decisione dell'utente (sito per soli utenti interni): gli scarti e la scelta dei canali
  restano all'operatore, e la verifica su testi e immagini degli altri serve prima di aprire al pubblico.
- **Le immagini si copiano da noi** (tabella globale `news_images`, due funzioni di `defigents_curator`), subito dopo la lettura e solo per i post tenuti: sui server di
  Telegram l'indirizzo scade (in prova una su dieci era già sparita). Si chiedono solo ai server di Telegram (`cdn*.telesco.pe`), il tipo si riconosce dai primi
  byte (PNG, JPEG, WebP; mai SVG), al massimo 512 KB. Quella che non si può usare si segna e non si richiede più. Dopo 30 giorni si cancellano.
- **La prima pagina la ordina una regola di `packages/core`,** non il modello: importanza, numero di canali, freschezza, foto. Cinque notizie al massimo, non più vecchie di due
  giorni, una sola da fuori dalle crypto; quella grande è la prima che ha una foto.
- **Gli scarti si vedono,** in fondo, con il motivo e il link: gli errori del modello li trova chi usa la pagina.
- **I canali li sceglie l'operatore dall'app (2026-12-31).** Prima di aggiungerne uno il worker lo legge e se ne vedono gli ultimi post: uno senza anteprima pubblica si rifiuta. L'API
  scrive solo con tre funzioni `SECURITY DEFINER` (aggiungi, accendi o spegni, togli). Spento: né letto né mostrato. Tolto: sparisce, i suoi post restano e tornano se lo si riaggiunge. Quando
  un canale torna acceso si legge solo dagli ultimi due giorni. Al massimo 20, per la quota gratuita del modello.

## Prove (2026-12-29, sui post veri)
- **Primo giro, 129 post dal 25 al 29 dicembre:** 46 tenuti, che fanno 37 notizie (circa 8 al giorno); 83 scartati, 19 dei quali senza modello. Nessuna pubblicità fra i tenuti.
  Errori trovati leggendoli uno per uno: quattro fatti presi per pubblicità o chiacchiera perché il post finiva con un link o una domanda (per esempio la scadenza dei prelievi di
  Binance in Italia), una legge crypto del Ghana data per fuori tema, una notizia scartata perché «quest'anno» era diventato «2026».
- **Istruzioni corrette e secondo giro** sui casi sbagliati, ora quasi tutti giusti, e su post del 22–24 dicembre mai visti: nessuna pubblicità tenuta, e la stessa notizia da due o tre
  canali, anche in italiano e in inglese, diventa quasi sempre una sola.
- **Limiti rimasti:** due notizie vicine (Bitcoin a 48.000 e poi a 49.000 dollari) restano separate; un post che nomina un fatto solo per mandare a un articolo si scarta.

## Alternative scartate
- **API di X** (0,005 $ a post) o la lettura dei profili senza login, che non mostrano post: esclusa dall'utente.
- **Un account Telegram per leggere i canali:** serve solo per quelli privati, ed esporrebbe un account personale.
- **Lasciare al modello la scelta finale:** non si potrebbe testare né correggere una regola alla volta.
- **Unire i doppioni solo confrontando le parole:** i canali scrivono la stessa notizia con parole diverse, e in due lingue.
- **Mostrare le immagini dai server di Telegram:** l'indirizzo scade, e chi apre la pagina si farebbe vedere da loro.
- **Un pacchetto a parte per le notizie:** lettore e modello sono gli stessi degli airdrop.

## Conseguenze
- L'AI non sa se una notizia è vera: riassume quello che dice il canale. La pagina dice sempre chi l'ha data, con il link al post.
- Costo zero finché basta la quota gratuita. Se finisce, i post aspettano.
- Testi e immagini sono di chi li pubblica: prima di aprire l'app al pubblico si verifica che cosa si può mostrare.
- I post scartati restano nel database senza scadenza: sono poche decine di righe al giorno.

## Quando rivederla
- Quando l'utente trova notizie tenute o scartate male: la prova la fa lui dal vivo, sulla pagina.
- Se i canali diventano molti (oltre le 300 letture al giorno) o la quota gratuita cambia.
