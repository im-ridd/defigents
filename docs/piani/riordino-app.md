# Riordino dell'app — piano breve

- **Stato:** confermato dall'utente il 2026-12-23. Tutti e quattro i passi sviluppati lo stesso giorno.
- **Perché:** molte funzioni sono arrivate insieme (Agents, bot, wallet gestiti, prove di funding) e l'app mescola ciò che
  usa fondi veri con ciò che è ancora in prova.
- **Regola:** i soldi veri stanno in **Overview, Wallets e Bots**; tutto ciò che è in prova sta nel **Lab**.
- **Limiti:** cambia solo l'interfaccia. Bot, prove in corso, strategie, motore e signer non si toccano; nessuna strategia si
  pubblica; i vecchi indirizzi continuano a funzionare.

## Passi
1. **Lab.** ✅ Sviluppato il 2026-12-23. Un solo elenco di prove, e una pagina per prova.
   - Ogni riga dice a che punto è la prova: giudizio (*Too early*, *In profit*, *Beats a deposit*…), risultato fin qui e
     quanto manca per decidere.
   - Ogni pagina risponde a quattro domande: cosa stiamo verificando, com'è andata finora, cosa manca, cosa si decide dopo.
     Bot fermi, backtest, stato della strategia e dettagli tecnici restano sotto, chiusi.
   - Pagine: `/agents?tab=lab` (l'elenco), `/agents/lab/strategy?id=…&v=…`, `/agents/lab/funding?id=…`, `/agents/lab/orders`.
2. **Agents.** ✅ Sviluppato il 2026-12-23. Da cinque schede a tre: **Overview** (valore, wallet, bot live, ultimi movimenti, pausa), **Wallets** (wallet
   con i bot che li usano e indirizzi di prelievo), **Bots** (bot e strategie pubblicate). **Lab** è la quarta, solo per
   l'operatore. La pagina di un wallet mostra i suoi bot.
   - Dal 2026-12-26 l'**Overview** mostra le posizioni aperte di tutti i wallet su ogni DEX (guadagno, stop e take profit, distanza dalla
     liquidazione), gli ordini a limite in attesa e i dollari liberi. *Pause all* e *Flatten all* stanno in fondo a **Wallets**; con tutto in
     pausa l'Overview lo dice e offre *Resume all*.
   - Le vecchie schede Log e Security portano a Overview e Wallets; `/agents/lab` porta alla scheda Lab, che esce dal menu
     dell'account.
   - I bot in prova dell'operatore (in paper, su strategie non pubblicate) si vedono nel Lab e sul loro wallet, non in Bots.
     L'anteprima del catalogo di prima si apre dalla pagina di ogni strategia nel Lab ("See its page as users would").
3. **Menu dell'account.** ✅ Sviluppato il 2026-12-23.
   - Il registro delle attività sta in fondo a **Security**, chiuso: si legge (e la sua catena si verifica) solo quando si
     apre. `/audit` porta a Security.
   - Gli avvisi Telegram hanno una pagina propria, `/alerts`.
   - "Manage wallets" si chiama **Wallets and exchanges**: in alto ciò che l'app segue in sola lettura, in un riquadro a
     parte i wallet gestiti da Agents. La stessa distinzione c'è nel selettore in alto.
4. **Earn.** ✅ Sviluppato il 2026-12-23, dopo il sì dell'utente allo schema. Da sei schede a tre.
   - **Overview** come prima; un tipo di guadagno apre Positions già filtrata.
   - **Positions** (`/earn?tab=positions&type=lending`): posizioni, deleghe e incassi di tutti i tipi, con un filtro. Sostituisce
     le quattro schede per meccanismo scelte il 2026-12-02.
   - **Airdrops**, dal 2026-12-28: esce dal menu, che con Swap sarebbe arrivato a sei voci. `/airdrops` porta a questa scheda; le pagine
     delle singole schede degli airdrop non cambiano indirizzo.
   - **Ideas:** le idee per le coin tenute (le prime tre coin, le altre a richiesta) e sotto la ricerca dei pool, prima in Explore.

## Il Lab, seconda versione
✅ Sviluppata il 2026-12-25, dopo il sì dell'utente allo schema ("sistemare meglio la pagina per essere più comprensibile").
- **In alto quattro riquadri:** quante prove girano, se una aspetta l'utente (*For you*), il prossimo passo di una prova e la prima
  risposta attesa.
- **Tre gruppi per scopo:** *Trading*, *Funding*, *Airdrop points*. Prima c'era un gruppo per meccanismo.
- **Ogni scheda:** cosa fa in una frase, il risultato in dollari e in percentuale, il giorno previsto della risposta. Prima
  vengono quelle che aspettano l'utente, poi quelle con la risposta più vicina.
- **Nomi nuovi, solo nell'interfaccia:** *Funding for income* → **Same coin, two exchanges**; *Funding for points* → **Same coin, for
  points**; *Funding between coins* → **Crowded coins**; *Funding with limit orders* → **Same coin, limit orders**.
- **Un solo pulsante New trial**, con la scelta del tipo di prova. Un bot di una strategia si avvia ancora dalla pagina della strategia.
- **La pagina di una prova:** risultato e grafico, *Where it is*, *How it works* con un esempio, poi i dettagli.
- **La data è una stima:** per le strategie viene dal ritmo delle operazioni nel backtest; senza, si vede quanto manca.

## Quando una prova si può giudicare
Le soglie stanno in `apps/web/src/lib` (`strategy-trials.ts`, `funding-trials.ts`, `coin-baskets.ts`, `points-plans.ts`); servono a chi legge e non fermano né avviano niente.
- **Strategie:** almeno 30 giorni **e** 10 operazioni chiuse, contando solo i bot in funzione adesso. È più severo del
  passaggio a `live`, che chiede 7 giorni di paper (ADR 0044): quel limite dice quando si *può* provare con fondi veri, questo
  quando i numeri dicono qualcosa.
- **Funding:** 28 giorni, contro il 5,2% annuo di un deposito di USDC.
- **Ordini limite:** 2.000 coppie provate, circa una settimana.
