# Agents 7 — funding fra monete — piano breve

- **Stato:** scelto dall'utente il 2026-12-24, dopo la [ricerca 10](../research/10-nuove-strategie.md). **7-1, la prova con soldi
  finti, sviluppata lo stesso giorno**, da mettere in produzione.
- **Base:** [ricerca 10](../research/10-nuove-strategie.md) (perché questa e non le altre 25), [ADR 0048](../adr/0048-funding-fra-monete.md)
  (le regole).
- **Obiettivo:** sapere in sei mesi se la strategia va scartata, senza rischiare soldi.
- **Regola:** la prova può bocciarla, non dimostrare che funziona. I fondi veri li decide l'utente, dopo.

## Cosa fa
- **Ogni lunedì** alle 00:00 UTC (l'una di notte in Italia, le due con l'ora legale) mette in fila le monete per il funding pagato
  nella settimana. Compra il terzo con il più basso e vende allo scoperto il terzo con il più alto, per la stessa cifra.
- **Esempio con 1.000 USDC**, sulla classifica del 21 dicembre: 400 divisi fra STRK, TRUMP, kPEPE, AAVE, XMR, ADA e XRP (comprate) e
  400 fra HYPE, NEAR, ZEC, PUMP, ZRO, LIT e VVV (vendute). Gli altri 200 restano di riserva.
- **Guadagna in due modi:** incassa il funding, e guadagna se le monete vendute vanno peggio di quelle comprate. Se BTC sale o scende
  di colpo, i due lati si compensano in buona parte.
- **Uno stop per moneta:** se una va del 50% contro, si chiude e resta fuori fino al lunedì dopo.

## Come si avvia
- **Lab → Funding between coins → New trial**. Si sceglie solo il capitale: 1.000 USDC simulati è già scritto, si può andare da 500 a
  5.000.
- **Le prime posizioni:** avviata di lunedì (UTC) parte subito, negli altri giorni aspetta il lunedì dopo. Per cominciare dal 28
  dicembre 2026 va avviata entro l'una di notte di martedì 29, ora italiana.
- **Una alla volta:** due terrebbero le stesse monete.
- **Non va guardata ogni giorno:** le monete cambiano una volta alla settimana. La pagina dice cosa tiene, quanto ha reso il funding,
  quanto sono costati gli ordini, l'ultima classifica e il diario.

## Quando si giudica
Soglie scritte prima di partire, le stesse della ricerca. La pagina le segnala; a fermarla è l'utente.

| Quando | Cosa si guarda | Si abbandona |
|---|---|---|
| Sempre | Discesa dal punto più alto | Oltre il 20% |
| 13 settimane | Differenza dallo script della ricerca sulle stesse settimane | No, ma oltre 3 punti si cerca l'errore |
| 26 settimane | Risultato | Sotto −12% |
| 26 settimane | Funding incassato meno costi | Se è negativo |

**Cosa aspettarsi:** la stima prudente è circa il 6% l'anno, cioè 30 USDC in sei mesi su 1.000. In una settimana normale il conto si muove
già di circa 15 USDC, in su o in giù, e con i dati di Hyperliquid quattro semestri simulati su dieci chiudono in perdita. In più guadagna
quasi solo quando il mercato sale, e dal 5 dicembre per l'app è in ribasso. Un inizio in rosso, da solo, non dice niente.

## Blocchi
1. **7-1 — La prova nel Lab.** ✅ Sviluppata il 2026-12-24. Regole in `packages/strategies/src/basket`, un job ogni ora nel worker, avvio e
   pagina nel Lab. Una migrazione (0145). Niente signer, chiavi o fondi; prove, piani e bot in corso non cambiano.
2. **Verifica a 13 e a 26 settimane** dalle prime posizioni: circa fine marzo e fine giugno 2027, se parte il 28 dicembre.
3. **7-2 — Fondi veri.** Solo se la verifica non la boccia e l'utente vuole. Servono un motore con molti mercati per bot, ordini in
   gruppo, uno stop per moneta sull'exchange e un mandato del signer che cambia ogni settimana.

## Controllato il 2026-12-24
- **Stessi numeri della ricerca:** in tutti i 156 lunedì dal 2024 sceglie le stesse monete, con gli stessi pesi.
- **Un lunedì vero, senza salvare niente:** 14 posizioni aperte sui book di Hyperliquid in poco più di due minuti, a 0,56 dollari ogni
  1.000 scambiati (la simulazione ne conta 0,85). Poi tre ore di funding e la chiusura di tutto.
- Pagina, avvio e attesa del primo lunedì guardati a 1200 e a 390 pixel, con dati finti.

## Non verificato
- **La prova nel tempo:** nessuno l'ha mai fatta girare per settimane. Il primo lunedì vero in produzione va controllato nel diario.
- **Il costo in un giorno agitato:** la misura è di un momento solo. Con i book sottili gli ordini costano di più.
- **I tempi dal server:** la lettura è stata misurata dal computer dell'utente, con nessun altro job a usare Hyperliquid.
