# Agents 5 — funding fra piattaforme — piano breve

- **Stato:** confermato dall'utente il 2026-12-23. 5-1 sviluppata il 2026-12-23.
- **Base:** [ricerca 09](../research/09-funding-fra-piattaforme.md), [ADR 0045](../adr/0045-funding-fra-piattaforme.md).
- **Obiettivo:** incassare la differenza di funding fra due DEX di perpetual con due posizioni opposte, come **reddito
  passivo** o anche solo per **fare punti airdrop** a costo quasi nullo (richiesta dell'utente del 2026-12-23).
- **Regola:** ogni blocco si apre solo se quello prima lo giustifica con i numeri.

## Blocchi
1. **5-1 — Bot in paper su cinque DEX.** ✅ Sviluppata il 2026-12-23.
   - Hyperliquid, Pacifica, Extended, Lighter e Aster: prezzi, funding, volumi e book pubblici, senza chiavi.
   - Obiettivo *Income* o *Points*, capitale simulato, piattaforme a scelta; un passo l'ora, revisione delle coppie una volta
     al giorno.
   - Scheda **Funding** del Bot lab: risultato, funding, costi, volume che fa punti e suo costo, coppie aperte, conti
     per piattaforma, coppie migliori, diario.
2. **5-2 — Ordini limite simulati.** Quanti si eseguirebbero davvero sui book: è la differenza fra il 10% e il 13–16%
   dello studio.
3. **Verifica dopo circa quattro settimane di 5-1.** Si continua solo se il netto supera chiaramente un deposito di USDC
   (3,6–5,2% il 2026-12-23) o, per i punti, se il costo per volume è accettabile per l'utente.
4. **5-3 — Pacifica con fondi veri.** Il signer ha già ed25519.
5. **5-4 — Motore a due gambe.** Apertura e chiusura insieme, margine ribilanciato, chiusura d'emergenza.
6. **5-5 — Altre piattaforme, una alla volta.** Prima Lighter, che chiede la sua libreria di firma nel signer.

## La prova (5-1)
- Si avvia da **Bot lab → Funding → New trial**. Consigliate due prove da 1.000 USDC simulati: una *Income* e una *Points*.
- **Pacifica ed Extended entrano dopo tre giorni:** il loro funding si comincia a salvare con il deploy e una piattaforma si
  giudica con almeno 72 ore. Fino ad allora le coppie sono fra Hyperliquid, Lighter e Aster.
- Il tasso annuo compare dopo tre giorni; per giudicare servono settimane.

## Controllato il 2026-12-23
- Un passo vero con le cinque piattaforme e le medie dello studio: 14 secondi, quattro coppie aperte per obiettivo (XMR, ALGO,
  AAVE, ONDO; XMR, ONDO, PUMP, LIT), costi di apertura 0,31 e 0,49 dollari su 1.000.
