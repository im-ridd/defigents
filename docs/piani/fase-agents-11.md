# Agents 11 — Smart moves — piano breve

- **Stato:** idea in cantiere. Proposta il 2026-12-28; lo stesso giorno l'utente ha scelto di aspettare che le strategie siano più affinate.
  Nessun codice. Alla ripresa vanno rifatte le misure.
- **Chiesto dall'utente:** un tasto che propone mosse da fare in un click, secondo le condizioni di mercato e i grafici.
- **Base:** ricerche [09](../research/09-funding-fra-piattaforme.md), [10](../research/10-nuove-strategie.md),
  [14](../research/14-canali.md), [15](../research/15-strategie-su-piu-mercati.md), [16](../research/16-rimbalzi-dopo-movimenti-bruschi.md) e
  misure del 2026-12-28 qui sotto.

## Che cosa vede l'utente
Un tasto **Smart moves** in Agents. Apre un elenco corto, al massimo cinque mosse, dalla più utile. Ogni mossa dice:
- **che cosa fare**, in una frase;
- **quanto vale in dollari** sull'importo scelto, tolti i costi, e in quanti giorni si ripaga;
- **che cosa può andare male**;
- un pulsante che apre l'ordine già compilato, da confermare con la passkey.

Se non c'è niente che valga la pena, lo dice: *Nothing worth doing right now*.

## Le mosse
| | Mossa | Esempio | Quanto ci crediamo |
|---|---|---|---|
| 1 | **Apri sul DEX più economico** | Long BTC da 200: su Imperial costa 0,04, su Hyperliquid 0,18 | Certo: sono costi |
| 2 | **Sposta o chiudi una posizione cara** | Il tuo long paga molto funding qui e poco là: spostarlo costa X, si ripaga in N giorni | Certo il costo, probabile il risparmio |
| 3 | **Metti al sicuro** | Posizione senza stop, vicina alla liquidazione, o in guadagno con lo stop ancora sotto l'entrata | Certo: riduce il rischio |
| 4 | **Long di qua, short di là** | Stessa moneta su due DEX, incassi la differenza di funding | Probabile, ma sono pochi dollari |
| 5 | **La stessa coppia, scelta per i punti** | Fra Pacifica, Imperial e Arch, che danno tutti punti | Il costo è certo, il valore dei punti no |
| 6 | **Segnali del Lab** | Ichimoku (1 giorno) o Crowded coins (1 settimana) hanno aperto oggi su una moneta | In prova: fiducia medio-bassa |
| 7 | **Dollari fermi** | USDC non usati da giorni: deposito su Aave | Alta, ma il deposito da Agents va costruito |

## Che cosa resta fuori
- **Entrate dai grafici a 1 ora o meno:** supporti e resistenze, canali, RSI, rimbalzi. Provate nelle ricerche 08, 14, 15 e 16: perdono.
- **Arbitraggio di prezzo fra DEX.** Misurato il 2026-12-28 fra Arch e Hyperliquid (42 monete, 31 letture in un minuto): solo una moneta ha superato, e per
  poco, lo 0,13% di commissioni. Su BTC la differenza c'è (circa 0,07%) ma è fissa: per guadagnarla dovrebbe chiudersi. Fra Hyperliquid e
  Pacifica era già bocciato il 26 dicembre.
- **Fear & Greed, liquidazioni, long/short dei trader:** si leggono già, ma non è ancora misurato se servono. Primi risultati a gennaio.

## Misure del 2026-12-28
**Aprire e chiudere 200 USDC di BTC a mercato.** Commissioni lette dagli ordini veri dell'utente, più la differenza fra acquisto e vendita:

| Imperial | Arch | Pacifica | Hyperliquid |
|---|---|---|---|
| 0,04 | 0,11 | 0,17 | 0,18 |

Per Imperial manca la differenza fra acquisto e vendita.

**Long di qua, short di là, fra i quattro DEX dell'app.** Funding salvato dal 23 dicembre, 32 monete su almeno due DEX:
- 18 monete avevano una differenza oltre il 10% annuo, una oltre il 30% (XMR: short su Arch, long su Imperial).
- Scegliendo con le 24 ore prima e guardando le 24 dopo, la differenza è rimasta dalla parte giusta 51 volte su 55, ma **si è ridotta di un terzo;
  quella delle coppie più alte si è dimezzata.** La mossa deve quindi promettere circa metà di quello che si vede.
- Esempio, XMR con 200 USDC per lato: costa circa 0,38. Se il 30% annuo si dimezza, rende 0,08 al giorno: si ripaga in cinque giorni e in
  un mese lascia circa 2 dollari.
- Sono solo cinque giorni di dati e i casi si sovrappongono: è un'indicazione, non una prova.

## Regole
- **Ogni mossa proposta si registra con com'è finita, anche se l'utente non la fa.** Un tipo di mossa che non mantiene quello che promette si toglie.
- Una mossa si propone solo se il guadagno previsto, già dimezzato dove serve, supera i costi.
- Le mosse 1, 2, 3 e 4 si chiamano "risparmio", "protezione" o "rendita". La 6 porta sempre scritto *Still being tested*.
- Niente si apre da solo: conferma sempre l'utente. Tetti, mandati e pausa restano quelli di oggi.

## Blocchi
### 11-1 — L'elenco, con le mosse sicure
- Tasto ed elenco; mosse 1, 2 e 3 con l'ordine già compilato. Il confronto fra DEX compare anche nel modulo dell'ordine.
- Le coppie (4 e 5) compaiono senza pulsante e se ne registra l'esito, per avere dati prima di metterci soldi.
- Il calcolo sta in un pacchetto senza rete, provato da solo. Il signer non cambia.
- **Finito quando** l'utente ha aperto un ordine da una mossa, e per ogni mossa si legge com'è finita.

### 11-2 — Le coppie in un click
- Si apre solo se in due o tre settimane di registro le coppie coprono i costi, o se all'utente interessano i punti a quel costo.
- **È la parte delicata:** due ordini su due DEX. Se uno solo riesce, l'app deve chiudere subito l'altro, altrimenti resta una scommessa sul prezzo.
  E se il prezzo si muove molto, un lato può essere liquidato mentre l'altro guadagna. Serve un ADR.

### 11-3 — Segnali del Lab e dollari fermi
- I segnali con l'ordine già compilato, stop compreso. Per Ichimoku e Crowded coins le verifiche sono a fine marzo e a fine giugno 2027.
- Il deposito su Aave da Agents, se l'utente lo vuole.

## Rischi
- **Un tasto che propone sempre qualcosa spinge a operare troppo**, e ogni operazione costa. Per questo l'elenco può essere vuoto.
- **Somme piccole:** con circa 100 dollari per DEX il guadagno è di pochi dollari al mese. Il valore, oggi, è spendere meno, non restare senza stop e fare punti.
