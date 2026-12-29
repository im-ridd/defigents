# Agents 12 — Bot che entrano solo a mercato calmo — piano breve

- **Stato:** confermato dall'utente il 2026-12-29, senza il bot per il mercato agitato. In produzione dal 2026-12-29, 10:47 UTC; i bot li avvia l'utente.
- **Base:** [ricerca 17](../research/17-fasi-di-mercato.md): Breakout e Support & resistance guadagnano quando BTC è calmo e perdono quando è agitato.
  La [ricerca 18](../research/18-parametri-per-fase.md) ha cercato parametri migliori: nessuno passa, restano quelli di oggi.
  La [ricerca 19](../research/19-ingressi-e-gestione.md) ha provato ingressi e gestione diversi, trailing compreso: nessuno passa, resta il metodo di oggi.
  La [ricerca 22](../research/22-occhio-di-claude.md) ritrova per altra strada che seguire il movimento va meglio quando BTC è calmo.
- **Obiettivo:** vedere se succede anche su prezzi nuovi, senza soldi veri.
- **Fuori da questa fase:** ordini veri, cambio automatico di strategia, altre monete, altri timeframe.

## Cosa cambia
| | Versione 1 (oggi) | Versione 2 (nuova) |
|---|---|---|
| Decisioni | ogni ora, candele da 1 ora | uguale |
| Conferma del trend | candele da 4 ore | uguale |
| **Filtro** | nessuno | **entra solo se BTC è calmo**, controllato una volta al giorno alle 00:00 UTC |
| Uscite, stop, rischio | regole di oggi | uguali, anche se BTC si agita con una posizione aperta |
| Monete | BTC, ETH, SOL | uguali |

**Calmo:** l'oscillazione di BTC negli ultimi 30 giorni non supera la mediana dei suoi ultimi 3 anni. Conta sempre BTC, anche per i bot su ETH e SOL. Se la storia non
basta il bot non entra. I numeri sono congelati: sono quelli della ricerca, non i migliori fra i 24 provati.

## I blocchi
1. **12-1, il filtro:** ADR 0062; un blocco nuovo nelle condizioni (`packages/core` e `packages/strategies`), uguale per backtest, paper e motore; test. Prova:
   il motore deve ritrovare le operazioni della ricerca, una per una.
2. **12-2, le versioni 2:** nel catalogo, solo in paper; nel Lab la riga che dice se BTC è calmo o agitato e da quando; `pnpm check`, prova della pagina su telefono e PC.
3. **12-3, pubblicazione:** con l'ok dell'utente, che poi avvia i bot dall'app.

## La prova
- **Dodici bot in paper:** le due strategie, versioni 1 e 2, su BTC, ETH e SOL, stesso capitale. Il limite è 20 bot.
- **Quante operazioni:** circa 58 al mese per la versione 1 delle due strategie, circa 37 delle quali a mercato calmo.
- **Controlli:** dopo 3 mesi solo che tutto funzioni; il verdetto dopo circa 9 mesi (500 operazioni), verso settembre – ottobre 2027.
- **Il filtro è bocciato** se nella versione 1 le operazioni aperte a mercato agitato non vanno peggio di quelle a mercato calmo.
- **La strategia è bocciata** se la versione 2 è in perdita dopo i costi.
- Finché BTC resta agitato le versioni 2 non aprono niente: è quello che devono fare.

## Lasciato fuori: il bot per il mercato agitato
Proposto dopo la [ricerca 20](../research/20-strategie-per-mercato-agitato.md), dove ha superato 6 condizioni su 7. L'utente non l'ha confermato: non si fa.

## Fatto (2026-12-29)
- **12-1, 12-2 e 12-3 fatti.** Sui dati di produzione BTC oscilla del 4,7% al giorno contro una mediana del 2,3%, circa il doppio: agitato, come previsto. Decisioni, controlli e limiti nell'[ADR 0062](../adr/0062-filtro-bitcoin-calmo.md).
- **Le «versioni 2» sono due strategie a sé:** «Breakout, 3-day high, calm BTC only» e «Breakout, nearest level, calm BTC only». Una versione nuova avrebbe invitato a fermare
  i bot di oggi per passare alla nuova, e qui devono girare insieme.
- **Adesso BTC è agitato, dal 16 novembre 2026** (si muove circa il doppio del solito): appena avviati, i bot nuovi non apriranno niente.
- **Per avviarle dal Lab**, una alla volta: *Stage and results saved* → passo ai backtest; un backtest su BTC, ETH e SOL; passo a paper; *Start a bot* su ogni moneta.
- **Nel Lab** il verdetto di ciascuna arriva dopo 270 giorni e 100 operazioni.
