# 0067 — Regole grafiche: colori con un nome e un solo significato

- **Stato:** Accettato (stile, piano e ordine confermati dall'utente il 2026-12-29).
- **Data:** 2026-12-30
- **Base:** piano [Ristrutturazione grafica](../piani/ristrutturazione-grafica.md), passo 1

## Contesto
I colori erano scritti a mano in circa 2.100 punti di 200 file. Il verde voleva dire guadagno, ma anche pulsante, link, voce scelta e barra di avanzamento: una cifra verde
non si notava più. Molte scritte erano di 10 o 11 px. Cambiare un colore significava cercarlo in tutta l'app.

## Decisione
- **Un file solo, `apps/web/src/app/theme.css`.** Ogni colore ha un nome che dice a che cosa serve, e i componenti usano solo i nomi. La tavolozza di Tailwind è spenta.

| Nomi | A che cosa servono |
|---|---|
| `side`, `page`, `panel`, `raised`, `strong` | Fondi, dal più lontano al più vicino |
| `line`, `edge` | Linee fra le cose; bordi di ciò che si scrive o si preme |
| `ink`, `sub`, `mute` | Testo: quello che si legge per primo, quello che spiega, quello che resta sullo sfondo |
| `gain` | Guadagno, long, soldi che entrano, uno stato acceso o andato bene |
| `loss` | Perdita, short, errore, azione che distrugge |
| `warn` | Solo ciò che chiede attenzione |
| `accent` | Link, voce scelta, casella spuntata, avanzamento, la linea unica di un grafico |
| `part-1` … `part-6` | Le parti di un intero, sempre in quest'ordine |
| `net-…` | Le reti, ognuna col suo colore: solo per i pezzi di "Where it is", sempre accanto al nome |

- **Il verde non è mai un pulsante, un link o una voce scelta.** Il pulsante principale è quasi bianco. Hanno un colore solo i due pulsanti che comprano o vendono (`long`, `short`).
- **Il colore non è mai l'unico segnale:** accanto c'è sempre un segno, una parola o una cifra.
- **Contrasto di almeno 4,5** per ogni testo su ogni fondo: lo controlla un test (`lib/theme.test.ts`). I colori `part` si distinguono a coppie anche per chi confonde i colori.
- **Carattere Geist** (licenza SIL OFL, file nostro, nessuna chiamata ad altri), con le cifre larghe tutte uguali. Gli indirizzi restano in un carattere a spaziatura fissa.
- **Testo da 13 px in su.** I 12 px (`text-tiny`) sono solo per assi ed etichette dei grafici, menu in basso del telefono ed etichette minime.
- **Grafici e canvas leggono gli stessi nomi** da `lib/theme.ts`, mai un valore. L'unico valore ripetuto è il fondo della pagina, che il browser vuole prima degli stili: un test
  controlla che sia uguale.
- **Un solo menu a tendina** (`components/picker.tsx`, 2026-12-30): `Picker` nei moduli, `FilterPicker` fra i filtri. Apre un pannello dell'app con la ricerca, mai l'elenco del browser: lo
  controlla il linter.
- **Due larghezze contano** (passo 2, in `theme.css`): da 900 px (`nav`) il menu sta a sinistra, da 1200 px (`lg`) accanto al menu c'è posto per due colonne. Le pagine di schede
  e tabelle usano tutto lo schermo fino a 1720 px, quelle da leggere o compilare restano strette (`Page` in `components/ui.tsx`).
- **I wallet e le reti di "Where it is":** le sei parti più grandi con sei colori diversi, il resto in grigio; accanto c'è sempre l'elenco con nomi e percentuali
  (`components/split-bar.tsx`). Una rete ha il suo colore, quello con cui la si conosce (`lib/network-colors.ts`): qui un verde o un rosso è un marchio, non un guadagno o una
  perdita. Cambiato il 2026-12-30 su richiesta dell'utente: prima era un azzurro solo, sempre più tenue, e le parti si distinguevano male.
- **Una barra di guadagno o perdita sta su un fondo grigio** lungo quanto la scala: si vede dove può arrivare.
- **Il periodo di un grafico si sceglie sotto il grafico**, mai sopra né in testa alla pagina (richiesta dell'utente del 2026-12-30; `UNDER_CHART` in `components/range-picker.tsx`).
- **Sotto un titolo non si spiega a cosa serve la pagina** (richiesta dell'utente del 2026-12-31): lo dice il titolo. Restano avvertenze, istruzioni di un modulo e dati; una regola che
  serve davvero sta dietro la *i* accanto al titolo (`info` di `Page`).
- **Le tabelle guardano lo spazio che hanno, non lo schermo** (`components/list-table.tsx`, passo 3): dove è poco diventano un elenco.
- **Le cifre grandi scorrono quando cambiano** (NumberFlow, licenza MIT, versione esatta); con "riduci movimento" restano ferme.
- **ESLint rifiuta** un colore o una misura di testo scritti a mano.
- **Swap, per ora, tiene i nomi vecchi**, dipinti con i colori nuovi da `app/swap-colors.css`: su quella pagina è in corso un altro lavoro. Quando si converte, il file e la sua
  eccezione in ESLint si tolgono.

## Alternative scartate
- **Cambiare solo i valori della tavolozza di Tailwind:** poche righe, ma il verde resterebbe insieme guadagno e pulsante.
- **Una libreria di componenti già pronta:** porta un suo stile e molte dipendenze per componenti che abbiamo già.
- **Un tema chiaro:** rimandato a una sezione dei temi (nelle [sistemazioni](../piani/fase-sistemazioni.md), senza data). Con i nomi si può aggiungere cambiando un solo file.
- **Il pacchetto npm `geist`:** una dipendenza in più per un solo file.

## Conseguenze
- Una pagina nuova parte già con lo stile giusto; un colore nuovo si aggiunge solo dando un nome a un significato nuovo.
- Il testo più grande occupa più spazio: righe e tabelle fitte vanno guardate a 390 px a ogni modifica.

## Quando rivederla
Se serve un tema chiaro, o se due significati diversi finiscono con lo stesso nome.
