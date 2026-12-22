# 0040 — Sezione Agents: wallet gestiti per tutti e motore delle strategie

- **Stato:** Accettato (2026-12-11, con le indicazioni dell'utente su strategie curate, gratuità e agent wallet).
  Aggiornato il 2026-12-11: niente tetti della beta (scelta dell'utente).
- **Data:** 2026-12-11
- **Base:** [ADR 0039](0039-wallet-gestiti-e-custodia-delle-chiavi.md) (wallet gestiti e custodia) ·
  [brief §1, §7 e Fase 7](../PROJECT_BRIEF.md) · [ADR 0003](0003-identificativi-e-importi.md) (importi e prezzi) ·
  [ADR 0007](0007-esecuzione-ibrida.md) (esecuzione ibrida) · [ADR 0032](0032-wallet-seguiti-smart-money.md)
  (Smart Money) · [ADR 0034](0034-contesto-di-mercato.md) (contesto di mercato, funding)
- **Sostituisce:** la parte "Chi può averli" dell'ADR 0039. Il resto dell'ADR 0039 resta valido.

## Contesto
L'ADR 0039 ha deciso come custodire le chiavi dei wallet gestiti, limitandoli al workspace dell'operatore. L'utente
(2026-12-11) chiede tre cose in più:
- la funzione **attiva da subito per tutti gli utenti**: ognuno crea i propri wallet e li fa gestire all'app;
- una sezione dell'app dedicata, **Agents**, con le strategie che gli agenti possono eseguire;
- strategie di trading **molto scalabili**: costruite combinando parametri e indicatori, con le funzioni dei bot di
  trading professionali (trailing stop e simili), e un'esecuzione veloce (sezione "Velocità di esecuzione"
  dell'ADR 0039);
- per gli utenti **strategie già pronte**, scritte e collaudate da noi e poi pubblicate, con una personalizzazione
  minima: niente migliaia di opzioni.

Due fatti pesano sulla scelta:
- **Legale:** in Europa MiCA tratta come servizio da autorizzare la custodia per conto di clienti, compreso il
  controllo delle chiavi private. Un signer sbloccato sul server dell'operatore probabilmente ci rientra. Lo stesso
  vale per segnali e copy trading offerti a terzi (brief, Fase 9).
- **Rischio concentrato:** il signer tiene in memoria le chiavi di tutti gli utenti sbloccati; un accesso root al
  VPS le espone tutte insieme.

## Decisione

### Agents per tutti gli utenti, con protezioni
- **Attivazione volontaria:** ogni utente attiva Agents da sé, dopo un avviso chiaro sui rischi (fondi su un server,
  nessun recupero della passphrase, frase da salvare). Senza attivazione la sezione mostra solo la presentazione.
- **Ogni utente ha la sua passphrase** (salt per workspace, ADR 0039) e sblocca solo i propri wallet. Il signer
  tiene le chiavi separate per tenant e ogni richiesta porta il tenant, verificato contro il wallet.
- **Niente tetti della beta** (scelta dell'utente del 2026-12-11, al posto dei tetti per wallet e sulla piattaforma
  decisi prima): nessun limite al numero di wallet né al saldo. Restano i limiti della policy di ogni wallet (ADR
  0039: tetti per operazione e per giorno, decisi dall'utente) e quelli delle strategie. Il valore totale sui wallet
  gestiti si mostra comunque nella pagina operatore, perché decide quando il signer passa su una macchina dedicata.
- **Prelievi solo verso indirizzi dell'utente** (ADR 0039): nemmeno l'app può mandare fondi a terzi.
- **Niente pagamenti per Agents** finché un parere legale non chiarisce MiCA (custodia, copy trading). Prima di
  aprire l'app a persone fuori dalla cerchia dell'operatore, lo stesso parere è una condizione.
- **Signer su una macchina dedicata** appena il valore totale supera la soglia che l'operatore fissa nel piano degli
  invii: con più utenti è la prima difesa contro il rischio concentrato.
- **Tutto in casa, con chiavi di sola operatività dove la piattaforma le offre:** i fondi stanno sempre su wallet
  gestiti dall'app, per ogni piattaforma. Dove la piattaforma lo permette (es. gli **agent wallet** di Hyperliquid:
  una chiave autorizzata dal conto che apre e chiude ordini ma non può prelevare né trasferire), il motore firma gli
  ordini con quella chiave, e la chiave principale del wallet serve solo per depositi e prelievi. Chi ruba la chiave
  usata a ogni tick non può portare via i fondi. Lo stesso meccanismo permetterà, più avanti, di far operare un bot
  sul conto Hyperliquid di un utente senza custodirne i fondi (ADR 0007), ma non è la strada principale.

### La sezione Agents
- **Navbar a 5 sezioni:** Portfolio, Agents, Earn, Smart Money, Airdrops. **Activity esce dalla navbar**: si apre
  dall'anteprima nella home e dalla pagina di una coin, e mentre la si guarda resta evidenziato Portfolio.
- **Tre concetti:**
  - **Wallet:** chiavi, obiettivo e **policy** (reti, contratti, tetti in dollari, indirizzi di prelievo). È il
    confine di sicurezza.
  - **Bot:** una strategia in esecuzione, con i suoi parametri, il suo budget e uno stato (`paper`, `live`,
    `paused`, `stopped`). Usa uno o più wallet; un wallet serve **al massimo un bot live alla volta**, così risultati e
    nonce non si mescolano (i bot in paper non muovono fondi e possono stare insieme, ADR 0044).
  - **Operazione:** il percorso di ogni azione (intento, policy, simulazione, transazione, conferma) con le latenze.
- **Schede** (su mobile un selettore in alto, come nelle altre sezioni):
  - **Overview:** stato del signer con sblocco e blocco, kill switch globale, valore dei wallet gestiti, bot attivi,
    risultato del giorno, avvisi;
  - **Wallets:** wallet per obiettivo; per ognuno indirizzi, saldi, policy, esportazione, pausa e ritiro; creazione e
    importazione;
  - **Bots:** catalogo delle strategie pubblicate, ognuna con i suoi risultati; i bot dell'utente con stato,
    risultati e parametri;
  - **Log:** operazioni con esito e latenze, filtri per wallet e per bot;
  - **Security** (icona a ingranaggio): passphrase, rubrica degli indirizzi di prelievo (attivi dopo 24 ore), limiti
    predefiniti per obiettivo.
- **Primo accesso:** attivazione e avviso, scelta della passphrase, primo wallet, frase salvata e confermata.
- Si mostrano solo le schede che funzionano: niente schede vuote "in arrivo".

### Catalogo delle strategie
Ogni strategia ha i livelli di autonomia del brief (`manuale`: propone e l'utente approva; `semi-auto`; `autonomo`),
un budget, una perdita massima, un numero massimo di ordini e il kill switch.

| Gruppo | Strategia | Dati che abbiamo già | Velocità |
|---|---|---|---|
| Airdrop | Esecuzione dei task delle schede (swap, bridge, depositi) con orari e importi variati | Schede, task, tracking, punti | Bassa |
| Airdrop | Volume delta neutral sui perp DEX | Punti, costo per punto (da completare) | Media |
| Rendimento | Raccolta del funding (spot contro perp, o perp contro perp tra piattaforme) | Funding orario Hyperliquid, Binance, Bybit | Media |
| Rendimento | Rotazione delle stablecoin sui pool di Earn con rendimento sostenibile | Pool, sostenibilità | Bassa |
| Trading | Strategie costruite con i blocchi (sotto): DCA, grid, trend, mean reversion, breakout… | Prezzi, candele, contesto di mercato | Alta |
| Trading | Copia dei wallet Smart Money | Coorti e punteggio; validazione SM-3 | Alta |
| Trading | Ribilanciamento ai pesi obiettivo | Portafoglio | Bassa |

**Ordine:**
1. gestione degli ordini (DCA, take profit, stop loss, trailing, ordini limite): i mattoni di tutto il resto;
2. esecuzione dei task degli airdrop;
3. raccolta del funding su Hyperliquid, poi tra più piattaforme;
4. copia dei wallet Smart Money, **solo se SM-3 mostra un vantaggio reale**;
5. poi rotazione delle stablecoin, grid, ribilanciamento, volume delta neutral.

**Escluse:**
- sniping di token nuovi e arbitraggio CEX↔DEX o tra DEX: gare di latenza vinte da chi sta accanto ai validatori,
  con molte truffe nello sniping;
- volume fittizio contro le regole di un programma, e più wallet dello stesso utente per moltiplicare i punti dello
  stesso airdrop.

### Strategie curate: costruite da noi, scelte dagli utenti
Come per le schede degli airdrop, **le strategie le scrive e le collauda l'operatore**; gli utenti le scelgono da un
catalogo. Niente editor con centinaia di opzioni.

- **Ciclo di vita di una strategia:**
  1. `draft`: scritta e coperta da test;
  2. **backtest** sulle candele storiche;
  3. `paper` sui wallet dell'operatore, con dati veri;
  4. `live` sui wallet dell'operatore, con pochi fondi;
  5. **`published`**: visibile a tutti nel catalogo, con i risultati raccolti nei passi 2–4;
  6. `retired`: non si può più avviare; i bot attivi ricevono l'avviso e si fermano o passano alla versione nuova.
- **Personalizzazione minima:** ogni strategia dichiara i pochi **parametri esposti** all'utente, ciascuno con
  limiti (es. budget, mercato tra quelli ammessi, livello di rischio basso/medio/alto, trailing sì/no). Il resto è
  fissato e collaudato. L'API rifiuta valori fuori dai limiti.
- **Versioni:** un bot usa **una versione fissa** della strategia; una versione nuova si propone all'utente, non si
  applica da sola.
- **Dove stanno:** le definizioni stanno nel repository (un pacchetto `strategies`), riviste e testate in CI come il
  resto del codice. Pubblicare o ritirare una versione si fa dalla pagina operatore. Nessun editor da costruire.

### Blocchi del motore
Per l'operatore una strategia **non è codice scritto per ogni caso**: è una **definizione** (validata con Zod,
versionata) che combina blocchi da registri estendibili. Aggiungere un indicatore, una condizione o un tipo di
ordine significa scrivere un blocco con i suoi test, senza toccare il motore (brief §1, plugin). Così il catalogo
cresce in fretta, mentre l'utente vede solo i parametri esposti.

- **Mercato e dati:** coppia o perp, piattaforma, timeframe delle candele; fonti extra (funding, open interest,
  segnali Smart Money, calendario dei task).
- **Indicatori** (registro): medie SMA/EMA/WMA, RSI, MACD, Bollinger, ATR, VWAP, Supertrend, Donchian, volume,
  variazione percentuale, funding. Calcolo **incrementale**: a ogni candela o tick si aggiorna lo stato, non si
  ricalcola la serie.
- **Condizioni:** confronti (`>`, `<`), incroci (`crosses above/below`), soglie, durate ("per N candele"),
  combinate in un albero `and` / `or` / `not`. Servono per ingresso, uscita e filtri (fasce orarie, volatilità,
  trend del timeframe superiore).
- **Dimensione della posizione:** importo fisso, percentuale del budget, **rischio fisso** (percentuale del budget
  persa se scatta lo stop), scalata sulla volatilità; leva massima per i perp.
- **Gestione della posizione e ordini avanzati:**
  - market, limit, post-only, reduce-only;
  - stop market e stop limit;
  - **trailing stop** in percentuale, in valore assoluto o in multipli di ATR, con attivazione dopo un certo
    guadagno;
  - **take profit a scalini** (uscite parziali) e trailing take profit;
  - **bracket / OCO** (take profit e stop insieme: quando scatta uno si cancella l'altro);
  - **stop a pareggio** dopo un guadagno fissato;
  - **ingressi scalati** (ordini di sicurezza con passo e moltiplicatore, come i bot DCA);
  - **uscita a tempo** (durata massima della posizione) e **pausa dopo una perdita**;
  - ordini spezzati nel tempo (TWAP) per importi grandi.
- **Protezioni della strategia:** perdita massima giornaliera e totale, numero massimo di posizioni aperte e di
  ordini al minuto, nessuna nuova posizione oltre i tetti; il kill switch chiude o lascia aperte le posizioni a
  scelta dell'utente.
- **Niente codice degli utenti:** gli utenti non scrivono né compongono strategie; codice e definizioni nuove li
  scrive solo chi sviluppa l'app.

### Numeri: indicatori e ordini
- **Gli indicatori si calcolano in `number` a doppia precisione**, come fanno TA-Lib e le piattaforme di charting:
  circa 15 cifre significative, molto più fini del tick di qualunque mercato. Servono solo a decidere e non
  finiscono mai in un ordine o nel database come importo. È un'eccezione esplicita all'ADR 0003, limitata ai
  registri degli indicatori.
- **Ogni indicatore ha test contro valori di riferimento** (serie note calcolate con TA-Lib), con tolleranza
  dichiarata: la precisione si dimostra, non si assume. Gli stessi test fissano le convenzioni che cambiano tra
  piattaforme (es. il primo valore di EMA e RSI).
- **Ogni prezzo e quantità che entra in un ordine** (anche lo stop di un trailing calcolato con l'ATR) diventa un
  decimale esatto, arrotondato al tick e al lotto della piattaforma, prima di uscire dal motore (ADR 0003).

### Motore delle strategie
- **Servizio a sé (`apps/engine`)**, processo sempre acceso, distinto dal worker (che resta per i job pianificati):
  1. riceve i dati di mercato in streaming (websocket delle piattaforme e dei nodi);
  2. aggiorna in memoria indicatori e stato dei bot;
  3. valuta le condizioni e produce **intenti** (`OrderIntent`, brief);
  4. il **gestore degli ordini** li traduce in ordini reali;
  5. passa le transazioni costruite al signer con la chiamata diretta dell'ADR 0039.
- **Ordini nativi quando ci sono:** se la piattaforma supporta take profit, stop o trailing lato suo (es. gli ordini
  trigger di Hyperliquid), il gestore li usa, perché **restano attivi anche se il nostro server cade**. Quelli che
  la piattaforma non ha (trailing su uno swap Solana, OCO tra piattaforme) il motore li simula a ogni tick.
- **Esecuzione per capacità** (ADR 0002): un adapter per piattaforma (Hyperliquid, aggregatore di swap Solana,
  aggregatore EVM; gli exchange centralizzati più avanti), con contract test. Gli adapter costruiscono transazioni o
  ordini, non firmano.
- **Stato persistente:** ogni cambio di stato di un bot (posizione, ordini aperti, livello del trailing) si salva;
  dopo un riavvio il motore riprende da lì e riconcilia con la piattaforma prima di agire.
- **Prova, backtest e live con lo stesso codice:**
  - `paper`: dati veri, esecuzioni simulate con commissioni e slippage stimati;
  - **backtest**: lo stesso motore rigioca le candele storiche;
  - `live`: solo dopo un periodo in `paper`, con la ri-autenticazione.

### Rilasci
I passi dell'ADR 0039 restano, con la sezione Agents che cresce insieme:
1. **1a:** Agents nella navbar (Activity esce), primo accesso, Overview con sblocco e blocco, Wallets (creazione,
   importazione, esportazione), Security con la passphrase. **1b:** saldi, totale nell'Overview, gruppo a parte
   nella home.
2. **Invii e prelievi:** rubrica degli indirizzi, policy, scheda Log.
3. **Esecuzione sulle piattaforme:** adapter di swap e di ordini perp, gestore degli ordini con take profit, stop e
   trailing usati a mano dall'utente; task degli airdrop.
4. **Motore delle strategie:** blocchi, backtest e `paper`, collaudo dell'operatore, poi la scheda Bots con il
   catalogo pubblicato; strategie nell'ordine del catalogo.

Ogni passo ha il suo piano breve da confermare.

## Alternative scartate
- **Agents solo per l'operatore** (ADR 0039): l'utente vuole la funzione per tutti; le protezioni sopra limitano
  il rischio finché non c'è un parere legale.
- **Strategie scritte in codice una per una:** veloce per le prime due, ma ogni variante diventa codice nuovo; con i
  blocchi le varianti sono dati.
- **Strategie personalizzabili dagli utenti** (editor completo, tipo 3Commas): migliaia di combinazioni non
  collaudate, supporto difficile, e utenti che perdono soldi con configurazioni sbagliate. L'utente vuole strategie
  provate da noi con pochi parametri.
- **Un linguaggio di scripting per gli utenti** (tipo Pine Script): eseguire codice degli utenti accanto alle chiavi
  è un rischio che non vale la pena correre.
- **Indicatori in decimali esatti:** decine di volte più lenti e non più precisi in pratica, visto che la doppia
  precisione supera di molto il tick dei mercati; i test di riferimento garantiscono la correttezza.
- **Agent wallet di Hyperliquid sul conto dell'utente come strada principale:** due modelli diversi da gestire (in
  casa per le altre piattaforme, sul conto dell'utente per Hyperliquid). Si tiene tutto in casa e si usa l'agent
  wallet come chiave di sola operatività dei nostri wallet.
- **Strategie dentro il worker (BullMQ):** le code aggiungono latenza a ogni passo; vanno bene per i job
  pianificati, non per reagire ai tick.
- **Bot di terzi** (3Commas, Hummingbot): costo o fornitore esterno, e non usano i nostri dati (schede, Smart
  Money, funding).

## Conseguenze
- Un servizio nuovo (`apps/engine`) oltre al signer, con dipendenze minime e la regola dei 7 giorni.
- Tabelle nuove del tenant (bot, posizioni, ordini, operazioni) con RLS forzata; catalogo delle strategie
  pubblicate e loro risultati come dati globali, scritti dall'operatore.
- Ogni strategia passa dai wallet dell'operatore prima di arrivare agli altri: il collaudo costa tempo e un po' di
  capitale, ed è voluto.
- Servono candele storiche per il backtest e flussi in tempo reale per le piattaforme scelte: nuove capacità nei
  pacchetti degli adapter.
- Con più utenti il signer pesa di più: la macchina dedicata entra nel piano degli invii.
- Senza parere legale Agents resta gratuita. Senza tetti della beta il rischio concentrato sul signer cresce con i
  fondi degli utenti: la soglia per la macchina dedicata è l'unico freno a livello di piattaforma.

## Quando rivederla
- Prima di far pagare Agents o di aprire l'app a persone fuori dalla cerchia dell'operatore (parere legale).
- Quando il valore totale si avvicina alla soglia della macchina dedicata per il signer.
- Se le misure mostrano che il motore in TypeScript non regge le latenze richieste: si valuta un linguaggio più
  veloce solo per il percorso caldo.
- Se una strategia richiede logica che i blocchi non riescono a esprimere (si aggiunge un blocco, non un caso
  speciale).
- Se gli utenti chiedono più personalizzazione di quella prevista dai parametri esposti.
