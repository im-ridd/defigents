# Ricerca 02 — Fonti per la sezione Airdrops

- **Data:** 2026-12-05
- **Perché:** l'utente vuole la sezione Airdrops come **raccoglitore degli airdrop più seguiti**, di tipi diversi
  (programmi a punti dei perp DEX e altro), con un agente che in futuro aggiorni dati e news
  ([fase-2.md](../piani/fase-2.md), ripensamento del 2026-12-02).
- **Domanda:** esiste una fonte di dati (gratuita o a prezzo ragionevole) da cui riempire il catalogo, o va curato da
  noi?

## Risultato in breve
Non esiste una fonte gratuita e strutturata degli airdrop da seguire. Le fonti utili sono a pagamento (CryptoRank),
chiuse ai client automatici (DefiLlama) o servono solo per i claim già aperti (Merkl). Il catalogo va **curato**:
inserito e aggiornato in app, con un agente che in seguito propone gli aggiornamenti da fonti libere e li fa
approvare.

## Fonti esaminate

| Fonte | Cosa dà | Costo | Note |
|---|---|---|---|
| [CryptoRank API v3, drophunting](https://docs.cryptorank.io/api-reference/drophunting/drophunting-activity-profile) | elenco attività (stato, tipo di ricompensa), scheda (costo stimato, tempo, data della ricompensa, fondi raccolti, link di claim), task con date, chain e costo | elenco da **Advanced $149/mese**, scheda da **Pro $475**, task da **Business $949**; Sandbox gratis solo la "map" (id e nomi) | la fonte più strutturata; troppo cara per uso personale, da rivalutare per il SaaS |
| DefiLlama (pagina airdrops e checker per indirizzo) | elenco airdrop e controllo dei claim per indirizzo EVM/Solana | gratis sul sito | nessun endpoint pubblico documentato; la pagina rifiuta i client automatici (HTTP 403 il 2026-12-05) |
| [Merkl API](https://api.merkl.xyz/v4/opportunities) | campagne di incentivi (già lette, blocco 3h) e ricompense da riscuotere per indirizzo | gratis | copre i claim Merkl, non gli airdrop dei progetti |
| [drops.bot](https://www.drops.bot/) | idoneità di un indirizzo a ~430 airdrop recenti, ha un'API REST | controllo gratis, **rivelare gli airdrop costa da $5 per wallet** | API non documentata pubblicamente |
| [Alpha Drops](https://alphadrops.net/docs/api) | scansione dell'idoneità per indirizzo, elenco dei programmi a punti | scansione solo piani Pro/Enterprise | |
| DropsTab [commercial API](https://dropstab.com/products/commercial-api) | mercato, sblocchi, round di finanziamento | a pagamento | non elenca gli airdrop |
| Scraper di terzi (Apify: Galxe/Layer3/Zealy, airdrops.io) | campagne di quest, liste di airdrop | pochi dollari al mese | fragili e di terzi: non adatti come fonte principale |
| [X API](https://docs.x.com/x-api/getting-started/pricing) | post degli account ufficiali dei progetti | **a consumo**, crediti prepagati, tetto di 3 milioni di letture al mese; circa $0.005 per post letto (prezzo da fonti di terzi) | 50 account con ~5 post al giorno sono ~7.500 letture al mese, circa **$40 al mese** |

## Programmi a punti (contesto, da verificare)
Liste del 2026 (per lo più di febbraio, quindi forse superate) citano per i perp DEX: Paradex (Season 2, token DIME),
Extended, Pacifica (Solana), Variational, Reya, Ethereal, Hyena, Nado; edgeX ha chiuso l'airdrop a marzo 2026.
Fonti: [DropsTab research](https://news.dropstab.com/research/top-perpetual-dex-platforms-for-point-farming),
[perpfinder](https://perpfinder.com/best-perp-dex/points-airdrops),
[airdrops.io](https://airdrops.io/blog/the-ultimate-airdrop-tier-list-for-2026/). Quasi nessuno ha un'API pubblica
dei punti: inserimento manuale sempre, adapter solo dove c'è un endpoint (come già detto nel brief §8.3).

## Cosa ne segue per il progetto
1. **Catalogo globale curato**, uguale per tutti i tenant (tabelle globali scritte solo tramite funzioni
   `SECURITY DEFINER`, ADR 0008), modificabile solo da chi gestisce la piattaforma: oggi l'utente, nel SaaS un
   ruolo di "curatore". Serve un ruolo di piattaforma che oggi non esiste.
2. **Il seguito personale** (sto farmando questo, con questi wallet, i miei punti, i miei task) resta del tenant,
   con RLS.
3. **L'agente** non scrive nel catalogo: raccoglie da fonti libere (blog e annunci ufficiali via RSS, Merkl, X a
   consumo se l'utente vuole), fa estrarre a un modello le novità (date, stagioni, snapshot, claim aperti) e le mette
   in una coda di **proposte** che il curatore approva. È la stessa infrastruttura del Radar (Fase 5).
4. CryptoRank resta l'opzione a pagamento da rivalutare per il SaaS (Advanced $149/mese per l'elenco).

## Non verificato
- Prezzi delle letture X: da fonti di terzi; la pagina ufficiale conferma solo il modello a consumo e il tetto.
- API di drops.bot e dati della pagina di DefiLlama: non leggibili da qui.
- Lo stato attuale (dicembre 2026) dei programmi a punti citati.
