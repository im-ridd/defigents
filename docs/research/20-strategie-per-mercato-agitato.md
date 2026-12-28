# Ricerca 20 — Una strategia per il mercato agitato

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** serve un bot che lavori anche quando il mercato non è calmo.
- **Base:** ricerche [16](16-rimbalzi-dopo-movimenti-bruschi.md), [17](17-fasi-di-mercato.md), [18](18-parametri-per-fase.md) e [19](19-ingressi-e-gestione.md). **Agitato:** l'oscillazione di BTC a 30 giorni, nota alla chiusura del giorno prima, supera la mediana dei suoi 3 anni precedenti.
- **Codice:** `spikes/strategies/src/r20*`, solo dati gratuiti e pubblici.
- **Stato:** in corso. Le regole qui sotto sono fissate prima di aprire i dati nuovi.

## Già visto (`r20_look.py`, prezzi già usati)
BTC è stato agitato il 36% dei giorni dal 2020, in 24 periodi, il più lungo di 86 giorni. Fra le 58 strategie già provate, guardando solo quei giorni:
- **Rimbalzo dopo il panico (ricerca 16, regola 1, a 5 minuti):** t 2,65 su BTC, ETH e SOL e 2,00 su altre 27 monete, positivo in tutte e due le metà del periodo. A mercato calmo, sulle altre monete, non rende niente.
- **Breakout e Support & resistance** perdono, ma non sempre allo stesso modo: molto quando l'ultima settimana di BTC è mossa quanto o più del mese (Breakout −0,41% e −0,56% a operazione), quasi niente quando si sta già calmando (+0,15%).

Questi numeri sono stati scelti guardando 58 strategie: da soli non provano niente. Servono prezzi nuovi.

## Regole fissate prima di aprire i dati nuovi
**Dati mai guardati:** candele da 5 minuti delle monete che ogni anno, dal 2021 al 2026, erano fra l'11º e il 40º posto per scambi nell'anno prima (perpetual di Binance, comprese quelle poi
tolte). Sono escluse le monete usate nelle ricerche passate. Ogni moneta conta solo nel suo anno. Si aprono **una volta sola**, per due idee.

**Idea A, comprare il panico.** Regola 1 della ricerca 16, senza cambiare niente: in 4 candele da 5 minuti il prezzo scende più di 6 volte il normale, RSI sotto 20, volume triplo, RSI a 4 ore sotto 35; si compra a
mercato, si vende quando recupera il 10% della discesa, stop al doppio della discesa, al massimo 2 ore. Unica aggiunta: solo quando BTC è agitato.

**Idea B, il contrario del Breakout.** Quando BTC è agitato e non si sta calmando (oscillazione a 7 giorni almeno 0,8 volte quella a 30), alla rottura si entra dalla parte opposta, con obiettivo e stop fissi.
I numeri si scelgono sui prezzi già usati (BTC, ETH, SOL e 27 monete); la regola finale si scrive qui sotto e si salva prima di aprire i dati nuovi.

**Regola B scelta** (56 varianti sui prezzi già usati, `r20-fade.ts`; salvata prima di aprire i dati nuovi): alla chiusura di un'ora oltre il massimo o il minimo delle 72 ore prima, senza guardare il trend, si entra al contrario
all'ora dopo. Obiettivo a 2 ATR (1 ora) con ordine limite, stop a 6 ATR a mercato, uscita dopo 48 ore. Una posizione per moneta. Sui prezzi già usati rende, per operazione e dopo i costi, +1,37% (2020 – 23) e +0,75% (2024 – 26)
su BTC, ETH e SOL e +0,75% sulle altre 27 monete, con circa il 75% di operazioni vinte. A mercato calmo perde: −0,42%. Le varianti vicine vanno nello stesso verso. Gli stessi
segnali sui supporti e resistenze non reggono e si scartano.

**Costi:** 0,085% per lato a mercato, 0,015% per l'obiettivo con ordine limite, che conta solo se il prezzo lo supera.

**Passa se, sui dati nuovi e a mercato agitato, valgono tutte:**
1. almeno 200 operazioni, media positiva dopo i costi, t almeno 2,25 (le operazioni dello stesso giorno contano come una);
2. positiva anche a costi doppi;
3. positiva anche entrando 5 minuti dopo;
4. positiva sia nel 2021 – 23 sia nel 2024 – 26;
5. più di metà delle monete in utile;
6. positiva anche togliendo il giorno migliore;
7. meglio del 95% di entrate a caso, sulle stesse monete e negli stessi giorni, con le stesse uscite.

Chi passa merita una prova nel Lab con soldi finti. Chi non passa si scarta: niente ritocchi e seconde prove sugli stessi dati.
