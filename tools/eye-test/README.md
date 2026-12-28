# Eye test: preparare le prove

L'**Eye test** è nell'app: Agents → Lab → *Eye test* ([ADR 0061](../../docs/adr/0061-prova-dell-occhio.md), con le condizioni per passare). Mostra
grafici veri del passato senza dire moneta né data: si decide long, short o passo, e si vede com'è andata.

Qui si preparano le prove: si cercano i momenti nelle candele su questo PC e si scrive il file da caricare. Niente soldi, chiavi o rete.

## Provare un'altra strategia
Una prova è un file in `decks/`: titolo, domanda, momenti da cercare, durata, motivi da offrire, regola di confronto.

1. Copiare un file, cambiare `id` e `seed` e il resto.
2. `npm run draw`: estrae le domande. `npm run pack <id>`: scrive `data/packed/<id>.json`, circa 15 MB per 200 domande.
3. Caricarla: `ssh root@<vps> bash /opt/defigents/app/deploy/eye-test-deck.sh < data/packed/<id>.json`. Compare subito nell'app.

**Una prova caricata non cambia più:** per correggerla serve un `id` nuovo. Tipi di momento già pronti (`moments`, mescolati secondo `share`):

| `kind` | Quando | Numero da scegliere |
|---|---|---|
| `any` | un momento qualunque | – |
| `sharp-move` | il movimento di 4 candele supera tante volte il normale | `times` |
| `stretched-rsi` | RSI sotto una soglia, o sopra 100 meno quella soglia | `below` |
| `breakout` | chiusura fuori dai massimi o minimi delle ultime candele | `candles` |

Per un tipo nuovo: una variante in `packages/eye-test/src/deck.ts`, il suo caso in `src/moments.ts` e il nome nei risultati dell'app
(`packages/api-contract/src/eye-test.ts`, `apps/web/src/lib/eye-test/text.ts`).

## Come sono fatti i conti
- Candele da 5 minuti di 30 monete, 2021 – 2026, fra le più scambiate di ogni anno e comprese quelle crollate: quelle delle ricerche 15 e 16.
- Costi per lato: 0,065% su BTC ed ETH, 0,085% sulle altre a mercato; 0,015% per ordini limite e obiettivi. Il funding non c'è.
- Stop e obiettivo nella stessa candela: vale lo stop. Un prezzo che salta lo stop paga il salto. Un ordine limite vale solo se il prezzo lo supera.
- Le domande di una prova non si sovrappongono mai nel tempo, su nessuna moneta.
- Confronto con una regola semplice: sempre contro (o sempre con) le ultime 4 ore, con lo stop e l'obiettivo abituali di chi risponde.
- Le tabelle per motivo, verso e momento servono a farsi idee, **non sono prove**: 155 operazioni a caso danno 0,00 R in media, ma +0,35 R su uno
  dei motivi.

## Struttura
Fuori dal workspace; Node 24 esegue il TypeScript così com'è. Operazioni, verdetto e formato delle domande sono in `packages/eye-test`, in comune
con l'app (serve `pnpm install`). Qui: `src/moments.ts` e `src/drawing.ts` (quali momenti), `src/candle-store.ts` e `src/research-files.ts` (candele),
`src/cli` (comandi). `data/` non è in git: candele, domande estratte, file pronti (`EYE_TEST_DATA` per usarne un'altra).

Comandi: `npm run import` (copia le candele da `spikes/strategies/output`), `npm run draw`, `npm run pack <id>`, `npm test`.
Dalla radice: `npx tsc -p tools/eye-test` e `npx eslint tools/eye-test`.
