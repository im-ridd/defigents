# Swap S-3, l'indirizzo nostro — piano breve

- **Stato:** da confermare con l'utente (2026-12-29).
- **Base:** [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [ricerca 24](../research/24-swap-e-aggregatori-onchain.md) ·
  [piano S-2](fase-swap-2.md).
- **Obiettivo:** l'utente deposita a un indirizzo nostro, noi firmiamo, e la piattaforma scambia al prezzo migliore di quel momento. Se il
  migliore è un servizio che dà un suo indirizzo, usa quello.
- **Solo operatore, con fondi suoi e commissione zero**, fino al parere legale.

## Prima di iniziare
S-2b e S-2c online, e almeno due scambi veri dell'utente arrivati: S-3 usa lo stesso elenco, gli stessi stati e gli stessi avvisi.

**Prima ancora, Chainflip (S-2d):** aprirlo abbassa il costo medio di 0,078 punti; firmare noi ne toglie altri 0,016 (ricerca 24). Serve il
conto broker con circa 10 FLIP, che apre l'utente. Secondo la documentazione, da Ethereum e Arbitrum si può usare anche
[senza conto](https://docs.chainflip.io/integration/swapping-and-aggregation/evm-integration/vault-swaps), se la transazione la firmiamo noi: da
provare in S-3d. Per Bitcoin il conto serve.

## Blocchi
### S-3a — I fornitori nuovi, solo prezzi (nessuna chiave, nessun fondo)
- Adapter per Mayan e Across, oltre a KyberSwap, Velora e Jupiter che ci sono già. Uniswap si legge direttamente dalla catena, come riferimento.
- Il costo delle strade firmate da noi conta tutto: gas dello scambio, gas mandato all'indirizzo quando serve, costo fisso del ponte.
- *All routes* mostra anche queste strade, segnate *Price only*.
- Elenco dei fornitori attivi scelto dall'operatore dalla pagina, con esclusione automatica di chi fallisce più volte di fila.
- Il confronto continua dopo il 2 gennaio, con meno scambi al giorno e senza data di fine.
- **Finito quando** la pagina sceglie tra tutte le strade e una raccolta di qualche giorno conferma la ricerca 24.

### S-3b — Il signer
- Indirizzi per scambio, separati dai wallet gestiti, su Ethereum, Arbitrum e Solana.
- Le tre firme ammesse dall'ADR 0063: scambio verso il destinatario fissato, rimborso, commissione. Tetto per scambio e per giorno.
- Prove con transazioni costruite apposta per rubare: devono essere rifiutate tutte.

### S-3c — Il giro completo, stessa rete
- Deposito visto e confermato, prezzo richiesto a tutti, scambio, consegna, rimborso se non si raggiunge il minimo.
- Riavvii in ogni punto del giro, senza mandare due volte.
- Poi prove vere dell'utente: 20–30 $, compreso un rimborso.

### S-3d — Tra Ethereum, Arbitrum e Solana
- Mayan, Across e Chainflip chiamato direttamente, con lo stato del ponte e i suoi rimborsi.

### Dopo, solo se i numeri lo chiedono
- Altre reti EVM: gli adapter le hanno già, va esteso l'elenco delle coin.
- Firmare su Bitcoin, Litecoin e Tron: oggi non farebbe trovare un prezzo migliore (ricerca 24).

## Da decidere con l'utente
1. Va bene usare anche l'indirizzo del servizio quando è il più conveniente, per esempio per Bitcoin?
2. Tetti di partenza proposti: 500 $ per scambio e 2.000 $ al giorno.
3. Quanto tenerci: con l'1% costiamo sempre più di FixedFloat; con lo 0,3% costiamo meno in 193 casi su 228 (ricerca 24).
