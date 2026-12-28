# Ricerca 20 — Una strategia per il mercato agitato

- **Data:** iniziata il 2026-12-28
- **Domanda dell'utente:** serve un bot che lavori anche quando il mercato non è calmo.
- **Base:** ricerche [16](16-rimbalzi-dopo-movimenti-bruschi.md), [17](17-fasi-di-mercato.md), [18](18-parametri-per-fase.md) e [19](19-ingressi-e-gestione.md). **Agitato:** l'oscillazione di BTC a 30 giorni, nota alla chiusura del giorno prima, supera la mediana dei suoi 3 anni precedenti.
- **Codice:** `spikes/strategies/src/r20*`, solo dati gratuiti e pubblici.
- **Stato:** finita il 2026-12-28. Regole (commit `7ade657f`), regola B (`1329c193`) e programma di verifica (`c9df3448`) sono stati salvati prima di aprire i dati nuovi.

## In breve
- **Nessuna delle due idee passa.** Il motivo è lo stesso: sulle monete mai guardate non guadagnano nel 2024 – 2026.
- **L'idea B, il contrario del Breakout, ci va vicino:** supera 6 condizioni su 7. Su 5.624 operazioni mai viste vince il 71% delle volte e rende +0,64% l'una, ma tutto il guadagno è nel 2021 – 2023; dopo è zero.
- **Su BTC, ETH e SOL è in utile in tutti e 7 gli anni**, anche nel 2024 – 2026, ma quei prezzi sono serviti a sceglierla.
- **L'idea A, comprare il panico, è bocciata senza dubbi:** nel 2024 – 2026 perde, ed entrando 5 minuti dopo il guadagno quasi sparisce.
- **Il mercato calmo e quello agitato chiedono cose opposte:** è l'indicazione più solida, confermata anche sulle monete nuove.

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

## Controlli del programma
- Su 61 storie di prezzi casuali la regola B, senza costi, rende zero in media. Il t si comporta come deve: su 40 storie oscilla di 0,97, dove l'atteso è 1.
- La regola A su BTC, ETH e SOL conferma il segno della ricerca 16.

## Risultati sui dati mai guardati
180 blocchi moneta-anno, 11º – 40º posto per scambi. Guadagni in percentuale del valore della posizione, dopo costi e funding, solo a mercato agitato.

| | A. Comprare il panico | B. Contro la rottura |
|---|---:|---:|
| Operazioni | 517 | 5.624 |
| Vinte | 89% | 71% |
| Guadagno medio | +0,49% | **+0,64%** |
| Guadagno medio delle vinte / perdita media delle perse | +1,44% / −7,00% | +4,52% / −8,89% |
| Operazione peggiore | −31% | −48% |
| A mercato calmo | +0,22% | −0,25% |

| Condizione | A | B |
|---|---|---|
| 1. t almeno 2,25 | 1,25 **no** | 2,77 sì |
| 2. Costi doppi | +0,38% sì | +0,51% sì |
| 3. Entrando 5 minuti dopo | +0,18% sì | +0,64% sì |
| 4. 2021 – 23 e 2024 – 26 | +1,58% e −0,20% **no** | +1,10% e −0,03% **no** |
| 5. Monete in utile | 65 su 85 sì | 60 su 93 sì |
| 6. Senza il giorno migliore | +0,32% sì | +0,57% sì |
| 7. Meglio delle entrate a caso | sì | sì |

- **La condizione 7 era troppo facile.** Le entrate a caso cadono spesso prima della rottura, nello stesso giorno, e quindi contro il movimento: rendono −1,4% e −2,0%. Superarla dice poco.
- **B per anno:** 2021 +1,16%, 2022 +0,77%, 2023 +2,91% (133 operazioni), 2024 +0,60%, 2025 −0,36%, 2026 −0,31%. I guadagni vengono dagli acquisti dopo i crolli (+1,47%); gli short dopo le salite rendono zero.

## Guardato dopo: B su BTC, ETH e SOL, in soldi (prezzi già usati)
1% del capitale a rischio per posizione, un terzo del capitale per moneta, senza reinvestire.

| | All'anno, 2020 – 26 | Discesa peggiore | All'anno, 2024 – 26 | Discesa peggiore |
|---|---:|---:|---:|---:|
| B, solo agitato | +2,1% | 1,4% | +2,4% | 1,1% |
| Breakout, solo calmo | +16,5% | 11,8% | +19,6% | 10,5% |
| **Tutti e due sullo stesso capitale** | **+18,6%** | 11,8% | +21,9% | 9,9% |

- 612 operazioni in 7 anni, 75% vinte. In utile ogni anno, da +0,6% a +5,1% del capitale. Long e short positivi anche nel 2024 – 2026.
- Rende poco perché lo stop è lontano e le posizioni sono piccole, circa l'11% del capitale. Il rapporto fra guadagno e discesa è simile a quello del Breakout.
- Le discese contano solo le posizioni chiuse: durante un'operazione si può stare più sotto. Vincite piccole e frequenti, perdite rare e grandi: tre perdite di fila cancellano cinque o sei vincite.
- Che le monete grandi reggano e le piccole no può essere vero o può essere fortuna. I dati già usati non lo possono dire.

## Consiglio
Per le regole scritte prima, B si scarta e non si ritocca. Un'eccezione è possibile solo se la decide l'utente, sapendo che lo è: **provarla con soldi finti** su BTC, ETH e SOL, congelata com'è, accanto ai bot del mercato
calmo. Non costa niente e darebbe la sola prova che manca, i prezzi futuri. Con circa 90 operazioni l'anno servono da uno a due anni per un giudizio. **Nessun soldo vero** su questa base.
