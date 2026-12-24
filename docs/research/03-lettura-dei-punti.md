# Leggere i punti degli airdrop dalle piattaforme (A10, 2026-12-11)

Domanda: per ogni scheda pubblicata, si possono leggere i punti di un account **senza login e senza firme**, solo
dall'indirizzo pubblico? Metodo: documentazione ufficiale, poi le chiamate che l'app web della piattaforma fa
(lette dal suo codice JavaScript pubblico), provate solo con indirizzi pubblici presi da classifiche o da eventi on
chain, mai con quelli dell'utente. Non si aggirano i controlli delle piattaforme (niente `Origin` finto, niente
sessioni copiate).

| Piattaforma | Punti per indirizzo, senza login | Come | Limiti |
| --- | --- | --- | --- |
| **Imperial** | **Sì** | `GET https://api.imperial.space/api/v1/points/leaderboard?period=season\|week&week_number=N&search=<wallet>` restituisce i punti della stagione o di una settimana (`pointsMicros`, milionesimi), oltre a volume, PnL, operazioni; `GET /api/v1/points/weeks` dà le settimane (inizio, fine, `finalized`). | API non documentata, usata dall'app: può cambiare. Chi sceglie l'anonimato compare come `anon-…` e non si trova per indirizzo. |
| **Pacifica** | **No** | L'app usa `POST /api/v1/account/points` e `/points/history`, ma l'API risponde 403 "Unauthorized request origin" fuori dal sito; i punti non sono nell'API documentata. La classifica pubblica dà PnL, volume ed equity, non i punti. | Si potrebbe chiedere a Pacifica (canale API su Discord) un endpoint ufficiale. Il trading è già letto dall'API pubblica (A5). |
| **TxFlow** | **No** | Punti (`userPointsInfo`, `getUserPointsHistory`) solo con la sessione dell'utente (login firmando col wallet): senza, "unauthorized" o zeri. Pubblico per indirizzo invece lo stato dell'account (`clearinghouseState`: equity, posizioni), come su Hyperliquid. | Con una sessione si leggerebbero; non la conserviamo. Il trading si potrebbe leggere come Pacifica (blocco a parte). |
| **Metric** | **No** | Punti solo da `me/points` con il token ottenuto firmando un messaggio SIWE (`auth/siwe/verify`); nessuna classifica pubblica. | Le operazioni (swap, liquidità) sono on chain su Ethereum, BNB Chain e Robinhood Chain: leggibili come attività dei contratti (A4), non come punti. |
| **Arch** (2026-12-24) | **Sì** | `GET https://app.arch.network/api/rewards/v1/rewards/standings` e `/leaderboard` danno i punti per chiave pubblica; `/seasons/current` le regole della stagione. | API non documentata, usata dall'app. Serve l'indirizzo su Arch, una rete che l'app non conosce: la lettura è un blocco a parte. |

## Conclusioni
- **Imperial**: lettura automatica fattibile ora (punti della stagione e della settimana per ogni wallet Solana
  usato per la scheda). **Fatta nel blocco A10**: punti della stagione, ogni 6 ore e subito dopo aver seguito la
  scheda ([ADR 0038](../adr/0038-schede-curate-e-radar-degli-airdrop.md), sezione A10).
- **Pacifica, TxFlow, Metric**: resta la nota a mano, con l'avviso dopo 7 giorni.
- **Arch**: per ora nota a mano; l'adapter si valuta se l'utente ci farma con fondi veri.
- Con i futuri wallet creati nell'app (idea dei wallet per obiettivo) il signer potrebbe firmare il messaggio di
  login di TxFlow e Metric e leggere i punti di quei wallet: è una firma di autenticazione, non una transazione, ma
  passa comunque dal signer e va decisa nell'ADR sulla custodia.
- Nella skill `airdrop-card` la ricerca di ogni scheda nuova risponde anche a "i punti si leggono per indirizzo?".
