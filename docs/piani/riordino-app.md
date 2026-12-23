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
   - **Ideas:** le idee per le coin tenute (le prime tre coin, le altre a richiesta) e sotto la ricerca dei pool, prima in Explore.

## Quando una prova si può giudicare
Le soglie stanno in `apps/web/src/lib/trials.ts`; servono a chi legge e non fermano né avviano niente.
- **Strategie:** almeno 30 giorni **e** 10 operazioni chiuse, contando solo i bot in funzione adesso. È più severo del
  passaggio a `live`, che chiede 7 giorni di paper (ADR 0044): quel limite dice quando si *può* provare con fondi veri, questo
  quando i numeri dicono qualcosa.
- **Funding:** 28 giorni, contro il 5,2% annuo di un deposito di USDC.
- **Ordini limite:** 2.000 coppie provate, circa una settimana.
