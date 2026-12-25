# 0047 — Piano punti: il volume di una campagna fatto con coppie opposte, prima in paper

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-24, con Pacifica e Arch insieme). **Aggiornato lo stesso giorno**, su
  richiesta dell'utente: un piano serve anche più campagne e sceglie da solo i DEX. Prima la campagna e il DEX opposto erano uno
  solo, scelti all'avvio. Vale per il piano in paper (6-1 e 6-1b); le schede (6-2) e i fondi veri (6-4) avranno le loro
  decisioni quando ci si arriva. **Aggiornato il 2026-12-25** (6-2b): Imperial è la terza campagna.
- **Data:** 2026-12-24
- **Base:** [ADR 0045](0045-funding-fra-piattaforme.md) (prove di funding) ·
  [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (niente volume finto) ·
  [ADR 0038](0038-schede-curate-e-radar-degli-airdrop.md) (schede) · piano: [Agents 6](../piani/fase-agents-6.md)

## Contesto
Alcuni DEX di perpetual danno punti a chi scambia, e i punti possono diventare un airdrop. L'utente vuole fare da solo il
volume che serve, ogni tot giorni, spendendo poco e mai oltre un massimo. E vuole che sia il bot a scegliere i DEX, in base ai
punti che si cercano e a quanto costa.

Le prove di funding hanno già un obiettivo "punti", ma lì comanda il funding: aprono e chiudono quando conviene, e il volume
viene come viene. Qui comanda il volume, e si misura quanto costa.

## Decisione
- **Un bot simulato a sé, sulle fondamenta delle prove.** Funding pagato, prezzi, margini e chiusure d'emergenza sono gli stessi
  (`held.ts`); la prova e il piano decidono solo quali coppie aprire e quando. Le regole sono pure, in
  `packages/strategies/src/funding`; il passo è ogni ora, nello stesso job del worker. Niente fondi, chiavi o signer.
- **Le stesse tabelle** (`funding_trials` e le sue due), con `kind: "points-plan"` nella configurazione: nessuna migrazione. Chi
  legge le prove non vede i piani, e viceversa. Al massimo dieci aperti in tutto, fra prove e piani.
- **Si imposta:** le campagne (Pacifica, Arch, Imperial: una o più), i DEX su cui possono andare le gambe opposte (Hyperliquid, Extended,
  Lighter), il volume a giro su ogni campagna, ogni quanti giorni, l'ultimo giorno, il costo massimo in tutto. Una campagna sta in
  un piano solo. Il resto viene dal volume:

  | | Regola | 2.000 $ a giro, una campagna | Due campagne |
  |---|---|---:|---:|
  | Una gamba | volume / 6: tre per campagna, chiuse e aperte | 333 $ | 333 $ |
  | Capitale simulato | volume / 1,6 per campagna: leva 2, 80% al lavoro | 1.250 USDC | 2.500 USDC |
  | Costo massimo che si può scegliere | volume / 8 per campagna, la riserva: ciò che si perde non rimpicciolisce le coppie | 250 USDC | 500 USDC |

- **Cosa decide l'utente e cosa il bot.** L'utente: per quali campagne vale la pena spendere, e quanto. Il bot, a ogni giro: quali
  coin e su quali DEX. Non sa quanto vale un punto, e non aggiunge da solo un DEX nuovo: prima vanno lette le sue regole e la sua
  API, poi si aggiunge al codice.
- **Un giro** apre fino a tre gambe su ogni campagna e chiude quelle del giro prima: le due cose insieme fanno il volume. Il primo
  giro ne fa metà, l'altra metà arriva con la chiusura finale. Fra un giro e l'altro le coppie restano ferme.
- **Come sceglie le coppie:**
  1. Confronta ogni coin su ogni coppia di DEX ammessa: una campagna contro un DEX opposto, o le due campagne fra loro.
  2. Il costo è quello di tenere la coppia fino al giro dopo: commissioni e book in entrata e in uscita, meno il funding atteso
     (media di 7 giorni, almeno 72 ore note).
  3. Legge i book, su tutti i DEX, delle cinque coin meno care e delle tre più scambiate di ogni campagna.
  4. Prende la combinazione che fa più volume fra quello che manca. A pari volume, quella che costa meno in tutto, spostamenti di
     denaro compresi.

  Valgono i limiti delle prove: prezzi entro l'1%, 250.000 dollari di volume al giorno, differenze oltre il 100% annuo escluse.
- **Una coppia fra due campagne** fa volume per tutte e due: può costare il doppio, e chiede metà del denaro.
- **Un DEX opposto alla volta:** le gambe che non servono a una campagna, quando si aprono insieme, stanno sullo stesso DEX. Il piano
  ne cambia uno solo se il risparmio copre lo spostamento del denaro.
- **Il denaro sta da parte** finché una coppia non lo chiede: all'inizio non è su nessun DEX. Metterlo la prima volta non costa,
  spostarlo da un DEX all'altro costa 1 dollaro, come nelle prove.
- **Leva fissa a 2.** Più leva chiede meno denaro, ma il volume costa uguale e la chiusura forzata si avvicina: con 2x una coin deve
  muoversi di circa il 40%, con 5x di circa il 9%.
- **Quota per coppia:** ciò che resta da spendere diviso per le gambe ancora da aprire, su tutte le campagne. Chi costa di più non si
  apre: il giro resta corto, il diario lo dice, e si riprova dopo un giorno. Il volume perso non si recupera.
- **Niente apri e chiudi per fare numero** (ADR 0040):
  - una coin appena chiusa salta un giro, e una coppia chiusa prima del tempo non si rimpiazza fino al giro dopo;
  - una coppia non si apre se le resta meno di un quarto di giro (con giri di 7 giorni, un giorno e 18 ore). Per lo stesso motivo un
    ultimo giro così corto non si fa: le coppie di prima restano fino alla fine;
  - le due gambe non stanno mai sullo stesso DEX.
- **Costo = tutto ciò che manca al capitale iniziale**, più quanto costerebbe chiudere adesso ai book di quel momento. Al massimo, o
  passato l'ultimo giorno, il piano chiude tutto e si ferma. La decisione resta scritta: se una coppia non si riesce a chiudere, si
  riprova ogni ora.
- **Se un DEX che tiene una gamba non risponde, il piano aspetta.** Non segue nemmeno il prezzo dell'altra: una gamba sola
  sembrerebbe un guadagno o una perdita. Se non risponde uno che non usa, le coppie nuove lo aspettano al massimo sei ore; poi si
  fa senza, e si riprova il giorno dopo.
- **I piani già avviati vanno avanti da soli.** Una campagna e un DEX opposto si leggono come due elenchi di uno, e lo stato si adegua
  al primo passo. Nessuna migrazione.
- **Arch** (`ArchPerps`, sesto adapter di `PerpQuoteProvider`):
  - dietro ogni prezzo c'è un solo market maker, che pubblica la sua curva: il book si costruisce da lì, a gradini da 100 a
    100.000 dollari;
  - il volume scambiato non dice quanto si può entrare (con la soglia dei 250.000 dollari passerebbero una o due coin): una coin è
    ammessa se il maker la quota in quel momento, e il costo lo dicono i suoi prezzi;
  - 0,02% di commissione anche con ordini limite, perché li esegue lo stesso maker;
  - serve solo ai piani: fra i DEX delle prove (`TRIAL_VENUES`) non c'è.
- **Imperial** (`ImperialPerps`, settimo adapter, dal 2026-12-25), con 0,01% di commissione su ogni ordine:
  - esegue ogni ordine al prezzo migliore fra i book di Lighter e Hyperliquid messi insieme: il suo book è quello, e il volume che
    si legge è quello del mercato da cui prende i prezzi. Con il volume suo passerebbero 7 coin invece di circa 90 (ma
    il piano sceglie solo fra quelle di cui l'app salva il funding, le circa 40 più scambiate: 37 su Imperial);
  - ha un funding suo solo sui mercati dove qualcuno tiene una posizione. Negli altri si usa quello del mercato di riferimento, che
    Imperial segue (differenza al più 0,3 punti l'anno): se no una coppia si chiuderebbe per sbaglio quando l'ultimo utente esce;
  - non pubblica gli scambi: non serve, perché le coppie dei piani restano fuori dalla misura degli ordini limite;
  - come Arch, serve solo ai piani.
- **Tre campagne che si coprono solo fra loro:** se le due più economiche si riempissero a vicenda, la terza resterebbe senza nessuno.
  Fra i modi confrontati ce n'è quindi uno che parte dalle campagne a cui manca di più. Con due campagne non cambia niente.
- **Le prove in corso non cambiano:** stesse regole, stessi cinque DEX, stesso elenco di quelli a punti. Extended e Aster restano
  segnati anche se i loro programmi sono finiti: toglierli cambierebbe la prova che gira. Le coppie dei piani restano fuori dalla
  misura degli ordini limite (5-2).
- **Pagina nel Lab, solo operatore:** volume fatto e mancante su ogni campagna, costo su massimo, denaro usato, coppie aperte, giri
  saltati, cosa compone il costo, cosa ha confrontato e scelto l'ultima volta, diario.

## Verificato prima del rilascio
**Il primo piano (6-1), una campagna e un DEX opposto:**
- 212 piani con impostazioni a caso su mercati inventati, ora per ora fino alla fine: mai più di tre coppie a giro, mai la stessa
  coin due volte di fila, nessuna coppia cambiata prima di un quarto di giro, diario uguale al risultato. Volume fatto: 95% in
  mediana, molto meno se il massimo è troppo basso, perché il piano aspetta invece di spendere. Con prezzi normali e 2.000 dollari
  a giro il massimo si supera di 1–2 dollari al più.

**La scelta automatica (6-1b):**
- **Prove:** tre settimane di passi delle due prove su prezzi registrati danno lo stesso risultato, byte per byte, prima dei piani e
  con un piano automatico e uno di prima accanto.
- **Piani:** 321 piani con impostazioni a caso su mercati inventati, ora per ora fino alla fine: una o due campagne, da nessuno a tre
  DEX opposti, anche con la configurazione di prima. Mai più di tre gambe per campagna a giro, mai la stessa coin due volte di fila
  sullo stesso DEX, un solo DEX opposto per volta, nessuna gamba aperta senza margine, denaro e diario che tornano. Volume fatto:
  circa il 98% in mediana. Con prezzi normali e 2.000 dollari a giro il massimo si supera di 2 dollari al più; quando i prezzi di due
  DEX si staccano, fino a 23.
- **I due piani già avviati:** letti dalla produzione e portati avanti dal codice nuovo, su prezzi veri e senza salvare niente. Stesso
  denaro, stesse regole, e i DEX che non usano non vengono mai interrogati.
- **Un passo vero** con i prezzi del 2026-12-24, come se il funding fosse già noto da 72 ore: cinque coppie per tutte e due le
  campagne, una fra Pacifica e Arch, le altre contro Lighter.

**Quanto costa un giro** con 2.000 dollari di volume su ognuna delle due campagne, ai book del 2026-12-24 e senza contare il
funding:

| Gambe opposte | Costo | Denaro |
|---|---:|---:|
| Tutte su Hyperliquid | 3,4 $ | 2.500 USDC |
| Tutte su Extended | 3,0 $ | 2.500 USDC |
| Tutte su Lighter | 1,7 $ | 2.500 USDC |
| Pacifica contro Arch | 1,4 $ | 1.250 USDC |

Il funding cambia l'ordine: con quello delle prime ore registrate su Arch vincono le coppie contro Lighter. È il motivo per cui la
scelta si rifà a ogni giro.

**Imperial (6-2b, 2026-12-25):**
- **La scelta delle coppie** confrontata con la migliore possibile, su 240 mercati inventati: il volume è sempre il massimo, e il
  costo supera il minimo di 6–8 centesimi in media, 24 al più. Senza DEX opposti, prima della modifica, tre campagne perdevano volume
  in 27 casi su 60.
- **70 piani** a tre campagne con impostazioni a caso, ora per ora fino alla fine: volume completo, mai più di tre gambe per campagna,
  mai la stessa coin due volte sullo stesso DEX.
- **Un passo vero** sui prezzi del 2026-12-25 con tutti e sei i DEX: tre gambe su ogni campagna. Costo di un giro da 2.000 dollari su
  Imperial, book compresi e funding escluso: 0,3 $ contro Lighter, 0,9 contro Extended, 1,2 contro Hyperliquid. Le tre campagne
  insieme: 1,6 $.

## Alternative scartate
- **Un terzo obiettivo delle prove:** toccherebbe le regole di quelle che girano, e la loro revisione giornaliera non c'entra con i
  giri.
- **Tabelle proprie:** una migrazione e tre funzioni uguali a quelle che ci sono.
- **Una campagna e un DEX opposto per piano**, com'era: servono due piani e il doppio del denaro anche quando le due campagne si
  possono coprire a vicenda, e il DEX migliore cambia con il funding.
- **Il DEX migliore per ogni singola coppia:** denaro fermo su più DEX, o spostamenti, per pochi centesimi. Ai prezzi del 2026-12-24
  costava uguale: sceglieva sempre Lighter.
- **Far decidere al bot quali campagne valgono:** i punti non hanno un prezzo, e le regole di una campagna vanno lette da una persona.
- **Recuperare il volume perso nel giro dopo:** spingerebbe a scambiare di più proprio quando costa di più.
- **Fermarsi un po' prima del massimo:** con prezzi normali lo si supera di poco; quando i prezzi si staccano non basterebbe nessun
  margine.
- **Chiudere e riaprire le stesse coppie:** è il volume finto che l'ADR 0040 esclude.

## Limiti della simulazione
Valgono quelli dell'ADR 0045 (margine spostato subito, niente lotti minimi, gambe eseguite insieme, funding letto durante l'ora). In
più:
- **Il massimo si può superare**, perché il controllo è ogni ora. Di molto solo se i prezzi dei due DEX si staccano: oltre il 5% la
  coppia si chiude, e con 333 dollari per lato sono circa 17 dollari persi in una volta.
- **Il book di Arch è una curva letta a gradini:** un ordine fra un gradino e l'altro paga un po' più del vero.
- **Un mercato tolto da un DEX** si chiude agli ultimi prezzi letti.
- **Imperial può rifiutare gli ordini su azioni e materie prime** quando la borsa vera è chiusa. La simulazione non lo sa: il book c'è
  comunque.
- **I punti non sono stimati:** si vede solo quanto costa il volume.
- **Mettere e spostare il denaro è più lento e meno uguale per tutti di così:** ogni DEX ha i suoi costi di deposito e i suoi tempi di
  prelievo, e qui valgono sempre zero e 1 dollaro, subito.

## Le schede degli airdrop (6-2)
- **Il volume sta nel task di trading** (colonna `trading` di `airdrop_tasks`): dollari, ogni quanti giorni, ultimo giorno se c'è, chi lo
  chiede (la campagna o noi) e **o** la campagna di un piano **o** il motivo per cui il piano non c'è. Mai tutti e due.
- **L'elenco delle campagne è anche nel contratto dell'API** (`planCampaign`), che non dipende dalle strategie: un test controlla che
  sia uguale a `CAMPAIGN_VENUES`.
- **Create plan** apre lo stesso modulo del Lab, già compilato, e lo vede solo l'operatore. Gli altri vedono cosa chiede la campagna.
  Avviare il piano resta un gesto dell'utente. Se il volume lo chiede la campagna propone il 10% in più: quella cifra è un minimo, e
  il piano fa qualche centesimo in meno perché arrotonda le quantità per difetto.
- **Una campagna entra nell'elenco solo se le sue regole ammettono un bot**
  ([ricerca 11](../research/11-regole-sui-bot-dei-perp-dex.md)).

## Conseguenze
- Un'API pubblica in più da tenere d'occhio: Arch non dichiara limiti, e la si chiama al massimo ogni 0,3 secondi.
- Il funding di Arch si registra dal rilascio: il suo piano apre le prime coppie circa tre giorni dopo.
- Campagne e commissioni stanno nel codice (`CAMPAIGN_VENUES`, `FUNDING_VENUE_TERMS`): si aggiornano a mano. Un DEX in più si
  aggiunge a un elenco, e il piano lo confronta con gli altri.
- Una ricerca legge i book di 8 coin al più per campagna, su sei DEX. Pacifica in produzione risponde a una chiamata ogni 7 secondi: dura un paio
  di minuti, una volta al giorno e solo finché mancano coppie.
- Avviare o fermare un piano fa fare subito un passo anche alle prove, come già succede fra di loro: stesse regole, un punto in più
  nella curva.
- Swap, bridge e depositi delle schede, che l'[ADR 0042](0042-esecuzione-di-agents.md) metteva in Agents 6, restano fuori.

## Quando rivederla
- Alla verifica (6-3), con quella delle prove (circa il 2027-01-20) e dopo almeno tre giri completi: costo per 1.000 dollari di
  volume, giri saltati, quante volte è mancato margine, quante volte ha cambiato DEX e se è convenuto.
- Se una campagna finisce, cambia le regole, o vieta i bot o le posizioni opposte.
- Prima di qualunque ordine vero: costo massimo dentro il mandato, chiusura d'emergenza di una gamba sola e, per Arch, quanto è solida
  la controparte.
