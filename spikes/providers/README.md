# Spike provider — confronto dei fornitori di dati

Script usa e getta, **fuori dall'app**, per scegliere i provider con dati reali.
Motivazioni e candidati: [docs/research/01-provider-dati-ed-esecuzione.md](../../docs/research/01-provider-dati-ed-esecuzione.md).

## Cosa compilare

| File | Da dove | Contenuto |
|---|---|---|
| `.env` (nella radice del repo) | copia di [`.env.example`](../../.env.example) | chiavi API di **sola lettura** |
| `spikes/providers/wallets.yaml` | copia di [`wallets.example.yaml`](wallets.example.yaml) | indirizzi pubblici, perp DEX, protocolli usati |
| `spikes/providers/imports/variational/` | export CSV dal sito | storico Variational (facoltativo) |

`.env`, `wallets.yaml` e i CSV sono esclusi da git.

## Priorità delle chiavi
Non servono tutte subito: lo spike salta i provider senza chiave.

1. **Indispensabili:** `ALCHEMY_API_KEY`, `BLOCKSCOUT_API_KEY`, `ZERION_API_KEY`, `HELIUS_API_KEY`.
2. **Utili:** `ETHERSCAN_API_KEY`, `COINGECKO_DEMO_API_KEY`.
3. **Facoltative:** dRPC, GoPlus, Aster, edgeX.

**Alchemy:** nella dashboard (app → Networks) abilita tutte le reti che usi, altrimenti rispondono 403.

## Come si esegue
Serve Node 24 (esegue TypeScript direttamente, senza build).

```bash
cd spikes/providers
npm ci            # prima volta
npm run typecheck
npm start          # saldi, Aave, Hyperliquid, Steem/Hive
npm run history    # storico transazioni dei wallet EVM
npm run receipts   # ricostruisce dalle receipt le tx più interessanti dello storico (richiede prima `history`)
```

### Smart money (SM-0)
```bash
npm run smart-money                      # 40 candidati dalla classifica Hyperliquid
npm run smart-money -- --candidates=60   # più candidati (circa 1 minuto ogni 4-5)
npm run smart-money -- --force-nansen    # rispende i crediti Nansen anche se oggi c'è già un risultato
npm run smart-money-oos                  # scelta sui 30 giorni prima, risultato nei 14 dopo (400 trader a caso)
npm run smart-money-oos -- --nansen-pool --skip-copy   # stesso test sui trader smart money di Nansen
npm run smart-money-forward -- --save    # congela oggi i gruppi da confrontare (dopo smart-money-oos)
npm run smart-money-forward              # fra qualche settimana: rendimento di ogni gruppo da quel giorno
```
Scarica la classifica pubblica di Hyperliquid (~40 MB), filtra i candidati, legge trade e posizioni degli ultimi
14 giorni, calcola le metriche e simula chi li copia con 0, 5, 15 e 60 minuti di ritardo. Con `NANSEN_API_KEY`
nel `.env` fa anche un solo giro sugli endpoint smart money di Nansen (circa 50 dei 100 crediti di prova, si ferma
con meno di 15 crediti) e lo salva in `output/nansen-<data>.json`: rilanciando nello stesso giorno lo riusa.
Ricerca: [docs/research/03-smart-money.md](../../docs/research/03-smart-money.md).

`npm start` usa circa 7 chiamate Zerion su ~300 al giorno; `npm run history` ne usa fino a 10.
I risultati finiscono in `spikes/providers/output/` (escluso da git):
- `report-<data>.md`: confronto leggibile;
- `raw-<data>.json`: tutti i dati grezzi.

Le chiavi vengono tolte da ogni messaggio prima di scrivere su disco.

## Perp DEX inclusi in questa prima prova
Scelti tra i più usati per volume a novembre 2026:

| Venue | Lettura | Note |
|---|---|---|
| Hyperliquid (+ mercati HIP-3) | pubblica, dall'indirizzo | agent wallet: fa trading, non preleva |
| Lighter | pubblica, dall'indirizzo L1 | l'account esiste solo dopo il primo deposito |
| Aster | serve una chiave | solo se restringibile a lettura |
| edgeX | serve una chiave | mai la chiave StarkEx/signer |
| Variational | niente API | CSV manuale |
| GMX | on-chain | modello diverso (pool, non order book): utile come confronto |

Da valutare in seguito: Paradex, Extended, Drift, Jupiter Perps, Pacifica, dYdX, Avantis, Ostium.

## Regole di sicurezza
- **Mai** chiavi private, seed phrase, chiavi StarkEx/signer o chiavi con permesso di prelievo.
- Le chiavi degli exchange e dei perp DEX vanno create **senza** permessi di trading e prelievo. Se non si può, lascia vuoto.
- Non incollare le chiavi in chat: compila i file in locale.
- Gli indirizzi con `privacy: rpc-only` non vengono inviati ad aggregatori di terze parti.
