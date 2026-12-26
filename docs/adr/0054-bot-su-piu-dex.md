# 0054 — Bot su più DEX, con i segnali di Hyperliquid

- **Stato:** Proposto il 2026-12-26 (sviluppato, si accetta con il via dell'utente al deploy della 8-5a).
- **Data:** 2026-12-26
- **Base:** [ADR 0044](0044-strategie-e-bot.md) (strategie e bot) · [ADR 0049](0049-motore-e-api-per-piu-dex.md) (un banco per DEX) ·
  [ADR 0051](0051-ordini-su-pacifica.md) (Pacifica) · [piano Agents 8](../piani/fase-agents-8.md), blocco 8-5

## Contesto
I bot operano solo su Hyperliquid, mentre a mano si può già usare anche Pacifica. Le strategie però sono state provate sul passato con le
candele di Hyperliquid, e Pacifica ha meno storia e meno scambi: con candele diverse la stessa strategia potrebbe dare segnali diversi, e
le prove fatte non varrebbero più.

Misure del 2026-12-26, dalle API pubbliche, su BTC, ETH e SOL:

| | BTC | ETH | SOL |
|---|---|---|---|
| Differenza di prezzo fra i due DEX | meno di 0,02% | meno di 0,02% | meno di 0,02% |
| Scambi in meno rispetto a Hyperliquid | 11 volte | 4,9 volte | 8,5 volte |

Un ordine da 5.000 USDC su Pacifica sposta il prezzo di circa 0,01%.

## Decisione
**Il DEX fa parte del mercato del bot** (`venue:pacifica/perp:BTC`), come per gli ordini. Si sceglie all'avvio e non cambia più: per
spostarsi si avvia un altro bot. Nessuna colonna nuova, nessuna migrazione.

**I segnali vengono sempre dalle candele di Hyperliquid**, le stesse dei backtest. Tutto il resto è del DEX dove il bot opera:

- **Prezzo di partenza degli ordini, stop e guadagni:** quelli di Pacifica nel momento in cui la candela si chiude. Le distanze dello stop
  restano quelle calcolate dalla strategia.
- **Costi in paper:** commissioni di Pacifica (0,04% a mercato, 0,015% in attesa), con una stima prudente di quanto si paga in più per
  entrare e uscire, e il funding vero di Pacifica letto ogni ora.
- **Il bot non apre se i due prezzi distano più dell'1%**, o se uno dei due non si conosce in quel momento. Chiudere si può sempre.
- **Il bot non apre dove il DEX, per le regole dell'app, permette solo di chiudere** (scambi sotto i 250.000 dollari al giorno). La regola
  si rilegge mentre il bot gira, non solo all'avvio.

**Ogni DEX dichiara come i bot possono operarci** (`botModes`): Hyperliquid in paper e live, Pacifica solo in paper. È l'unico interruttore:
API e pagine lo leggono da lì, e l'API rifiuta un bot live su Pacifica anche se la richiesta non passa dall'app.

**Nel motore, un gruppo di bot per ogni coppia wallet-DEX**, dentro il banco di quel DEX. Se Pacifica non risponde, i bot su Hyperliquid
vanno avanti.

**Una copia su un altro DEX non è una prova in più.** Nel Lab, se la stessa strategia gira anche su Pacifica, contano le operazioni dei bot
su Hyperliquid: sono gli stessi segnali, e contarli due volte farebbe sembrare la prova più solida di quanto è.

## Alternative
- **Segnali dalle candele di Pacifica.** Servirebbero nuovi backtest su una storia più corta, con candele più irregolari per i pochi scambi.
- **Una colonna con il DEX nella tabella dei bot.** Il mercato lo dice già: due dati uguali possono contraddirsi.
- **Aprire subito anche il live su Pacifica.** Nessun bot ha ancora mandato un ordine vero, nemmeno su Hyperliquid: due novità insieme
  rendono difficile capire un errore. Il live è il blocco 8-5b.
- **Costi uguali a Hyperliquid in paper.** Più semplice, ma la prova serve proprio a vedere la differenza.

## Conseguenze
- Un bot su Pacifica dipende da due DEX: se Hyperliquid non dà le candele, non decide. Le posizioni aperte restano comunque protette dallo
  stop; in paper lo stop segue il prezzo di Pacifica.
- In paper bastano i crediti gratuiti di oggi: i prezzi arrivano da un flusso già aperto, il funding costa una lettura all'ora per mercato.
  Per il live serve una chiave API gratuita di Pacifica (300 crediti al minuto invece di 100).
- Una pagina rimasta aperta con la versione di prima non dice il DEX: il bot parte su Hyperliquid, come prima.
- Un wallet senza indirizzo Solana non compare fra quelli da scegliere per Pacifica.

## Quando rivederla
- Dopo il primo bot live su Hyperliquid: si apre il live su Pacifica (8-5b) cambiando `botModes`, dopo aver riprovato i percorsi live.
- Se i due prezzi si allontanano spesso, o i risultati in paper su Pacifica sono molto diversi da quelli su Hyperliquid.
- Se una strategia nuova usa mercati che Hyperliquid non ha.
