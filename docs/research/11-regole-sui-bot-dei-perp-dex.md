# Perp DEX e bot: cosa dicono le regole (Agents 6-2, 2026-12-24)

Domanda: quali perp DEX con una campagna a punti vietano di usare un bot? Fonti: termini d'uso, regole dei punti e documentazione
delle API, letti il 2026-12-24 sui siti ufficiali. **Non è un parere legale**, e le regole cambiano: si rileggono prima di
aggiungere un DEX al piano punti ([ADR 0047](../adr/0047-piano-punti.md)) e prima di usare fondi veri.

**Regola nostra:** dove il bot è vietato non lo usiamo e non lo nascondiamo.

## Vietano i bot

| DEX | Frase esatta | Fonte |
|---|---|---|
| **TxFlow** | "To use any automated means, including but not limited to bots, scrapers, or spider to access or use TxFlow without our written and express permission" | [Termini, 3.1(l)](https://txflow.com/terms) |
| **RISEx** | "bots; i.e. any code and/or software, not expressly authorized by the Company, that allows the automated control of your User Account or any Service or Content of the Platform" | [Termini, sezione 5](https://rise.trade/en/terms) (25 marzo 2026) |
| **Bulk** | La stessa frase di RISEx. La documentazione però offre librerie e un'[integrazione per agenti AI](https://docs.bulk.trade/api-reference/agent-integration.md) | [Termini](https://bulk.trade/terms) (17 agosto 2026) |
| **PERPTools** | "No abuse. Multiple accounts for one person, self-referrals, wash trading, bots, Sybil networks and the use of bugs or exploits are not allowed." | [Termini, sezione 9](https://docs.perptools.ai/docs/legal/terms-of-use), sui punti |
| **Ondo Perps** | "Engage in any automated use of the Site or the Services, such as using any data mining, spider, robots, scraper or similar data gathering and extraction tools." | [Termini, 3(k)](https://ondoperps.xyz/legal/terms-of-use) (21 agosto 2026) |
| **Antarctic** | "use deep linking, web crawlers, bots, spiders, or other automatic devices, programs, scripts, algorithms, or methods" per "access, obtain, copy, or monitor any part of the properties". Pensata per chi copia i dati, ma scritta larga | [User Agreement](https://www.antarctic.exchange/user-agreement) |
| **Meridian** (ex Ethereal) | "use any robot, spider, or other automatic device, process, or means to access the Services for any purpose". Ha però API pubbliche per il trading | [Termini](https://app.meridian.xyz/terms) (7 febbraio 2025) |

## Vietano i bot che gonfiano i punti o i volumi

| DEX | Frase esatta | Fonte |
|---|---|---|
| **Decibel** | "You agree that you will not create or use multiple accounts, wallets, identities, any automated means, or act in any other way to circumvent any limitation of the Points Program or to artificially inflate your Points balance." | [Termini](https://decibel.trade/terms-of-service) (9 dicembre 2026) |
| **Lighter su Robinhood Chain** | "Using bots, scripts, or automated systems to manipulate Program metrics." e "Activity primarily intended to farm points rather than participate in markets." | [Regole dei punti, 2.D](https://docs.lighter.xyz/programs/lighter-on-robinhood-chain-points.md) (10 agosto 2026) |
| **Vest** | "using automated tools, contracts, or bots to artificially inflate or deflate prices or volumes". Nessun programma a punti trovato | [Termini, sezione 9](https://next.vestmarkets.com/terms-of-service) (6 ottobre 2026) |

## Vieta altro
- **Arcus:** le posizioni coperte fatte per i punti, a mano o con un bot. "engage in delta-neutral, hedged, circular, self-canceling, or
  economically irrational activity that Arcus determines is undertaken primarily to farm Points rather than for bona fide product
  usage" ([termini, allegato C, 8(c)](https://arcus.xyz/legal/protocol-terms)). È proprio quello che fa il nostro piano.

## Ammettono i bot, o non li vietano

| DEX | Cosa dicono | Fonte |
|---|---|---|
| **Imperial** | **Li ammette per iscritto:** "nothing in this Clause 5.1.5 restricts the use of automated or algorithmic trading strategies, trading bots, or programmatic access to the Protocol" | [Termini, 5.1.5](https://docs.imperial.trade/legal/terms-of-service.md) (29 novembre 2026) |
| **Pacifica** | "Earn points by engaging in organic trading activities on Pacifica via GUI or API." Vietati wash trading e scambi coordinati; i bot non sono nominati | [Punti](https://pacifica.gitbook.io/docs/programs/points-program), [termini](https://app.pacifica.fi/term) (11 giugno 2026) |
| **Arch** | "The Arch Prime app uses it, and your bots and trading tools can use it too." Nessun termine d'uso pubblicato | [API](https://www.arch.network/docs/perps-api) |
| **Reya** | "Build trading clients, market-data tools, dashboards, and automated strategies". Pagina dei termini non trovata | [API](https://docs.reya.xyz/developers/getting-started/readme.md) |
| **GMTrade** | Nessuna parola sui bot; vietati wash trading e scambi concordati | [Termini](https://docs.gmtrade.xyz/legal/user_terms/) |
| **LeverUp** | Vietato solo l'accesso automatico che sovraccarica il sito; ammonisce chi monta posizioni "assembled to manufacture risk-free return". Il token esiste già | [Termini](https://docs.leverup.xyz/reference/terms-of-use) (3 agosto 2026) |

**Ethereal** è chiuso: dal 2026-07-28 si possono solo chiudere posizioni, ed è diventato Meridian.

## Cosa fare dove il bot è vietato (proposta, da confermare)

| DEX | Proposta | Perché |
|---|---|---|
| **Bulk, RISEx, TxFlow** | Chiedere il permesso | I loro termini lo prevedono: vietano i bot "non autorizzati" o "senza permesso scritto" |
| **TxFlow**, se dice no o non risponde | L'app calcola le operazioni e le ricorda, l'utente le fa a mano | Si entra senza invito e la scheda c'è già. La sua pagina dei punti avverte però che l'attività fatta solo per i punti ne riceve meno o nessuno |
| **PERPTools, Ondo Perps, Antarctic, Meridian, Decibel, Lighter su Robinhood Chain, Arcus** | Lasciar perdere | Nessuna via prevista per un permesso, oppure è vietata l'attività stessa e non solo il bot |

Finché non c'è una risposta scritta, un DEX non entra nel piano. Il promemoria a mano è un blocco di codice a parte, da pianificare.
La prossima campagna da aggiungere al piano è piuttosto **Imperial**, che i bot li ammette e ha un'[API](https://docs.imperial.trade/developers/api.md).

### Testo per chiedere il permesso (lo manda l'utente)
> Hi, I'd like to trade on [TxFlow / RISEx / Bulk] through your API with my own small trading program, from a single account with my
> own funds. Your terms require your authorization for automated trading. The program opens a few perp positions a week and holds
> them for days, sometimes hedged on another exchange. It never trades with itself. Do you allow this, and does that volume count for
> points? If so, could you confirm it in writing and tell me about any limits I should respect? Thank you.

## Non verificato
- **Reya e Arch:** termini d'uso non trovati. L'assenza di un divieto scritto non è un permesso.
- **Antarctic:** le regole dei punti rimandano a "Risk Control Rules" non pubblicate.
- **Meridian:** la pagina dei punti esiste nell'app, ma le sue regole non sono scritte in pubblico.
- **Paradex e gli altri DEX del piano** non sono stati riletti in questa ricerca.
