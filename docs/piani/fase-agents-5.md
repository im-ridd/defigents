# Agents 5 — funding fra piattaforme — piano breve

- **Stato:** confermato dall'utente il 2026-12-23. 5-1 in produzione dal 2026-12-23, 5-2 sviluppata lo stesso giorno.
- **Base:** [ricerca 09](../research/09-funding-fra-piattaforme.md), [ADR 0045](../adr/0045-funding-fra-piattaforme.md).
- **Obiettivo:** incassare la differenza di funding fra due DEX di perpetual con due posizioni opposte, come **reddito
  passivo** o anche solo per **fare punti airdrop** a costo quasi nullo (richiesta dell'utente del 2026-12-23).
- **Regola:** ogni blocco si apre solo se quello prima lo giustifica con i numeri.

## Blocchi
1. **5-1 — Bot in paper su cinque DEX.** ✅ In produzione dal 2026-12-23; due prove avviate dall'utente (*Income* e *Points*).
   - Hyperliquid, Pacifica, Extended, Lighter e Aster: prezzi, funding, volumi e book pubblici, senza chiavi.
   - Obiettivo *Income* o *Points*, capitale simulato, piattaforme a scelta; un passo l'ora, revisione delle coppie una volta
     al giorno.
   - Pagina di ogni prova nel **Lab**: risultato, funding, costi, volume che fa punti e suo costo, coppie aperte, conti
     per piattaforma, coppie migliori, diario.
2. **5-2 — Ordini limite simulati.** ✅ Sviluppata il 2026-12-23. Quanti si eseguirebbero davvero sui book: è la
   differenza fra il 10% e il 13–16% dello studio.
   - Ogni mezz'ora fino a 6 coppie delle prove si provano anche con ordini limite; gli scambi veri dicono cosa si esegue.
   - Pagina **Same coin, limit orders** del Lab: costo a mercato e con ordini limite, quante coppie si eseguono da
     tutte e due le parti, quanto aggiungerebbero all'anno, ordini eseguiti per piattaforma.
   - Le prove in corso restano a mercato. Passare agli ordini limite si decide alla verifica, con questi numeri.
   - Corretti due difetti della 5-1: la commissione di Aster su MEME (0,1%, non 0,04%) e i mercati RFQ di Extended.
3. **Verifica dopo circa quattro settimane di 5-1.** Si continua solo se il netto supera chiaramente un deposito di USDC
   (3,6–5,2% il 2026-12-23) o, per i punti, se il costo per volume è accettabile per l'utente.
4. **5-3 — Pacifica con fondi veri.** Spostata in [Agents 8](fase-agents-8.md) il 2026-12-25: serve anche per gli ordini a mano.
5. **5-4 — Motore a due gambe.** Apertura e chiusura insieme, margine ribilanciato, chiusura d'emergenza.
6. **5-5 — Altre piattaforme, una alla volta.** Prima Lighter, che chiede la sua libreria di firma nel signer.

## La prova (5-1)
- Si avvia da **Lab → New trial**. Consigliate due prove da 1.000 USDC simulati: **Same coin, two exchanges** (reddito) e **Same coin, for points**.
- **Pacifica ed Extended entrano dopo tre giorni:** il loro funding si comincia a salvare con il deploy e una piattaforma si
  giudica con almeno 72 ore. Fino ad allora le coppie sono fra Hyperliquid, Lighter e Aster.
- Il tasso annuo compare dopo tre giorni; per giudicare servono settimane.

## Controllato il 2026-12-23
- Un passo vero con le cinque piattaforme e le medie dello studio: 14 secondi, quattro coppie aperte per obiettivo (XMR, ALGO,
  AAVE, ONDO; XMR, ONDO, PUMP, LIT), costi di apertura 0,31 e 0,49 dollari su 1.000.
- 5-2: un giro vero di 6 coppie sulle cinque piattaforme in 5 secondi; 5 misurate, una no (SOL su Extended, troppo trattata
  per 50 scambi). I costi di quel giro non contano: univa i book del momento agli scambi della mezz'ora prima.
