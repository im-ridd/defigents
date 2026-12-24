# 0047 — Piano punti: il volume di una campagna fatto con coppie opposte, prima in paper

- **Stato:** Accettato (piano confermato dall'utente il 2026-12-24, con Pacifica e Arch insieme). Vale per il piano in paper
  (6-1); le schede (6-2) e i fondi veri (6-4) avranno le loro decisioni quando ci si arriva.
- **Data:** 2026-12-24
- **Base:** [ADR 0045](0045-funding-fra-piattaforme.md) (prove di funding) ·
  [ADR 0040](0040-sezione-agents-e-motore-delle-strategie.md) (niente volume finto) ·
  [ADR 0038](0038-schede-curate-e-radar-degli-airdrop.md) (schede) · piano: [Agents 6](../piani/fase-agents-6.md)

## Contesto
Alcuni DEX di perpetual danno punti a chi scambia, e i punti possono diventare un airdrop. L'utente vuole fare da solo il
volume che serve, ogni tot giorni, spendendo poco e mai oltre un massimo.

Le prove di funding hanno già un obiettivo "punti", ma lì comanda il funding: aprono e chiudono quando conviene, e il volume
viene come viene. Qui comanda il volume, e si misura quanto costa.

## Decisione
- **Un bot simulato a sé, sulle fondamenta delle prove.** Funding pagato, prezzi, margini e chiusure d'emergenza sono gli stessi
  (`held.ts`); la prova e il piano decidono solo quali coppie aprire e quando. Le regole sono pure, in
  `packages/strategies/src/funding`; il passo è ogni ora, nello stesso job del worker. Niente fondi, chiavi o signer.
- **Le stesse tabelle** (`funding_trials` e le sue due), con `kind: "points-plan"` nella configurazione: nessuna migrazione. Chi
  legge le prove non vede i piani, e viceversa. Al massimo dieci aperti in tutto, fra prove e piani.
- **Si imposta:** DEX della campagna (Pacifica o Arch), DEX opposto (Hyperliquid, Extended o Lighter), volume a giro, ogni quanti
  giorni, ultimo giorno, costo massimo. Un piano solo per campagna. Il resto viene dal volume:

  | | Regola | Con 2.000 $ a giro |
  |---|---|---:|
  | Una gamba | volume / 6: tre coppie, chiuse e aperte | 333 $ |
  | Capitale simulato, metà per DEX | volume / 1,6: leva 2, 80% al lavoro | 1.250 USDC |
  | Costo massimo che si può scegliere | volume / 8, la riserva: ciò che si perde non rimpicciolisce le coppie | 250 USDC |

- **Un giro** apre fino a tre coppie e chiude quelle del giro prima: le due cose insieme fanno il volume. Il primo giro ne fa metà,
  l'altra metà arriva con la chiusura finale. Fra un giro e l'altro le coppie restano ferme.
- **Quali coppie:** le meno care da tenere fino al giro dopo, cioè commissioni e book in entrata e in uscita meno il funding atteso
  (media di 7 giorni, almeno 72 ore note). Si leggono i book delle prime otto. Valgono i limiti delle prove: prezzi entro l'1%,
  250.000 dollari di volume al giorno, differenze oltre il 100% annuo escluse.
- **Quota per coppia:** ciò che resta da spendere diviso per le coppie ancora da aprire. Chi costa di più non si apre: il giro resta
  corto, il diario lo dice, e si riprova dopo un giorno. Il volume perso non si recupera.
- **Niente apri e chiudi per fare numero** (ADR 0040):
  - una coin appena chiusa salta un giro, e una coppia chiusa prima del tempo non si rimpiazza fino al giro dopo;
  - una coppia non si apre se le resta meno di un quarto di giro (con giri di 7 giorni, un giorno e 18 ore). Per lo stesso motivo un
    ultimo giro così corto non si fa: le coppie di prima restano fino alla fine;
  - le due gambe non stanno mai sullo stesso DEX.
- **Costo = tutto ciò che manca al capitale iniziale**, più quanto costerebbe chiudere adesso ai book di quel momento. Al massimo, o
  passato l'ultimo giorno, il piano chiude tutto e si ferma. La decisione resta scritta: se una coppia non si riesce a chiudere, si
  riprova ogni ora.
- **Se uno dei due DEX non risponde, il piano aspetta.** Non segue nemmeno il prezzo dell'altro: una gamba sola sembrerebbe un
  guadagno o una perdita.
- **Arch** (`ArchPerps`, sesto adapter di `PerpQuoteProvider`):
  - dietro ogni prezzo c'è un solo market maker, che pubblica la sua curva: il book si costruisce da lì, a gradini da 100 a
    100.000 dollari;
  - il volume scambiato non dice quanto si può entrare (con la soglia dei 250.000 dollari passerebbero una o due coin): una coin è
    ammessa se il maker la quota in quel momento, e il costo lo dicono i suoi prezzi;
  - 0,02% di commissione anche con ordini limite, perché li esegue lo stesso maker;
  - serve solo ai piani: fra i DEX delle prove (`TRIAL_VENUES`) non c'è.
- **Le prove in corso non cambiano:** stesse regole, stessi cinque DEX, stesso elenco di quelli a punti. Extended e Aster restano
  segnati anche se i loro programmi sono finiti: toglierli cambierebbe la prova che gira. Le coppie dei piani restano fuori dalla
  misura degli ordini limite (5-2).
- **Pagina nel Lab, solo operatore:** volume fatto e mancante, costo su massimo, coppie aperte, giri saltati, cosa compone il costo,
  l'ultima ricerca delle coppie, diario.

## Verificato prima del rilascio
- **Prove:** tre settimane di passi delle due prove su prezzi registrati danno lo stesso risultato, byte per byte, prima e dopo la
  modifica, da sole e con due piani accanto.
- **Piani:** 212 piani con impostazioni a caso su mercati inventati, ora per ora fino alla fine: mai più di tre coppie a giro, mai la
  stessa coin due volte di fila, nessuna coppia cambiata prima di un quarto di giro, diario uguale al risultato. Volume fatto: 95%
  in mediana, molto meno se il massimo è troppo basso, perché il piano aspetta invece di spendere. Con prezzi normali e 2.000
  dollari a giro il massimo si supera di 1–2 dollari al più.
- **Un passo vero** con i prezzi del 2026-12-24, senza salvare niente. Aprire e chiudere un giro da 1.000 dollari per lato costa,
  senza contare il funding: 1,7 dollari fra Pacifica e Hyperliquid, 2,3 fra Arch e Hyperliquid, 1,5 fra Arch e Lighter.

## Alternative scartate
- **Un terzo obiettivo delle prove:** toccherebbe le regole di quelle che girano, e la loro revisione giornaliera non c'entra con i
  giri.
- **Tabelle proprie:** una migrazione e tre funzioni uguali a quelle che ci sono.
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
- **I punti non sono stimati:** si vede solo quanto costa il volume.

## Conseguenze
- Un'API pubblica in più da tenere d'occhio: Arch non dichiara limiti, e la si chiama al massimo ogni 0,3 secondi.
- Il funding di Arch si registra dal rilascio: il suo piano apre le prime coppie circa tre giorni dopo.
- Campagne e commissioni stanno nel codice (`CAMPAIGN_VENUES`, `FUNDING_VENUE_TERMS`): si aggiornano a mano.
- Avviare o fermare un piano fa fare subito un passo anche alle prove, come già succede fra di loro: stesse regole, un punto in più
  nella curva.
- Swap, bridge e depositi delle schede, che l'[ADR 0042](0042-esecuzione-di-agents.md) metteva in Agents 6, restano fuori.

## Quando rivederla
- Alla verifica (6-3), con quella delle prove (circa il 2027-01-20) e dopo almeno tre giri completi: costo per 1.000 dollari di
  volume, giri saltati, quante volte è mancato margine.
- Se una campagna finisce, cambia le regole, o vieta i bot o le posizioni opposte.
- Prima di qualunque ordine vero: costo massimo dentro il mandato, chiusura d'emergenza di una gamba sola e, per Arch, quanto è solida
  la controparte.
