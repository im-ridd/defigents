# Swap S-2, la pagina — piano breve

- **Stato:** confermato dall'utente il 2026-12-28. S-2a sviluppata lo stesso giorno, da mandare in produzione.
- **Base:** [ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md) · [piano S-1](fase-swap.md).
- **Obiettivo:** una pagina Swap dove l'operatore sceglie le coin, vede quanto arriva e ottiene un indirizzo di deposito. Commissione zero.

## Cosa può partire prima del 2 gennaio
La raccolta dei preventivi decide **quali servizi usare**, non com'è fatta la pagina: i servizi sono un elenco nella configurazione del
worker. La pagina con i preventivi può quindi partire subito. L'indirizzo di deposito no: si apre solo con i servizi scelti in S-1c.

## Blocchi
### S-2a — Pagina con i preventivi veri (sviluppata il 2026-12-28)
- **Pagina `/swap`, solo per l'operatore:** quanto mando e di quale coin, quale coin ricevo, indirizzo di arrivo, indirizzo di rimborso.
- **Risultato:** quanto arriva circa, quanto arriva almeno, quanto costa rispetto al mercato, tempo stimato. Si aggiorna ogni minuto,
  solo con la pagina aperta. Sotto il minimo o senza strada, la pagina dice perché.
- **Riga chiusa per l'operatore:** tutte le strade, con quanto arriva da ognuna e quanto resterebbe a noi con lo 0,40%.
- **Nove coin**, quelle già misurate: BTC, LTC, ETH (Ethereum e Arbitrum), SOL, USDT (Tron), USDC (Ethereum, Arbitrum e Solana). Monero
  resta fuori: lo ha solo Exolix, che è una decisione a parte.
- **Servizi:** NEAR Intents, Relay e Chainflip.
- **Gli indirizzi scritti non escono dall'app:** l'API controlla che siano validi per la rete, i preventivi si chiedono con gli indirizzi
  pubblici già usati nella raccolta.
- **Com'è fatta:** l'API passa la domanda al worker, perché le chiavi dei servizi stanno lì. Usa la coda delle ricerche e non quella di
  Agents, così una pagina lasciata aperta non rallenta gli ordini veri. Nessuna tabella nuova, signer non toccato, `swap_quote_samples` non toccata.
- **Deploy lontano dal minuto 20** di ogni ora, quando gira la raccolta, per non perdere un giro.
- **Finito quando** la pagina mostra preventivi veri per le nove coin, a schermo grande e a 390 px, e `pnpm check` è verde.

**Prova con i servizi veri, 2026-12-28:** tutte e nove le coin hanno avuto un preventivo, in 0,4–2,3 secondi. Per 0,012 BTC in ETH,
rispetto al prezzo di mercato:

| Strada | Senza commissione | Con il nostro 0,40% | Resta a noi | Tempo |
| --- | --- | --- | --- | --- |
| Chainflip | +0,09% | −0,32% | 0,40% | 17 min |
| NEAR Intents | −0,21% | −0,41% | 0,20% | 14 min |
| Relay | −0,47% | −0,86% | 0,40% | 5 s |

È un solo momento: per scegliere vale la raccolta di sette giorni. LTC passa solo da NEAR Intents.

### S-2b — Indirizzo di deposito (dopo S-1c)
- **Controlli in più sugli indirizzi:** le maiuscole di controllo degli indirizzi EVM (EIP-55), che oggi l'app non verifica, e il rifiuto
  dell'indirizzo del contratto della coin. In S-2a non servono, perché nessuno manda ancora fondi.
- Apertura dello scambio con i servizi scelti: passkey, preventivo richiesto con gli indirizzi veri, avviso sui rischi, poi indirizzo con
  QR e scadenza.
- Tabella del tenant con RLS. L'indirizzo salvato non si può modificare e ogni apertura va nell'audit log (ADR 0056, sezione 5).
- Chainflip entra solo se resta tra i servizi scelti: serve un conto broker con circa 10 FLIP.

### S-2c — Stato, rimborsi e prove
- Stato in una riga che cambia (in attesa, arrivato, in cambio, consegnato, rimborsato), elenco degli scambi, avvisi su Telegram.
- Per ogni scambio, promesso e arrivato.
- Prove vere dell'utente con importi piccoli, compreso un rimborso.

## Dove sta la pagina
Deciso dall'utente il 2026-12-28: **Swap** nel menu principale, per ora visibile solo all'operatore. La barra non deve arrivare a sei voci,
quindi **Airdrops** esce dal menu e diventa la quarta scheda di **Earn**. I vecchi indirizzi continuano a funzionare.

## Referral sugli swap (chiesto dall'utente il 2026-12-28, non sviluppato)
Un utente invita qualcun altro a usare il nostro swap e riceve una fetta della nostra commissione.

**Proposta:**
- La fetta esce dalla **nostra** commissione: chi è invitato paga lo stesso prezzo di tutti.
- Un solo livello: si guadagna da chi si invita, non dagli invitati degli invitati.
- Parte insieme alla commissione, quindi **dopo il parere legale**. Al parere va chiesto anche del referral.
- Chi è invitato vede che chi lo ha invitato guadagna qualcosa.

**Chi paga la fetta.** Se la divide il servizio, i soldi degli altri non passano da noi. Dalla documentazione letta il 2026-12-28, niente è
stato provato:

| Servizio | Può dividere la commissione? |
| --- | --- |
| [Relay](https://docs.relay.link/features/app-fees) | Sì: più destinatari nello stesso preventivo, solo indirizzi EVM. Ognuno ritira i suoi USDC |
| [Chainflip](https://docs.chainflip.io/brokers/broker-affiliates) | Sì: chi invita si registra con un indirizzo Ethereum che poi non si cambia. Il ritiro, in USDC, lo avviamo noi. Al massimo 256 persone |
| [NEAR Intents](https://docs.near-intents.org/integration/distribution-channels/1click-api/fee-config) | Non è scritto: da provare o da chiedere a loro |

Con NEAR Intents a noi resta la metà (0,20%), quindi anche la fetta di chi invita è più piccola. L'alternativa è incassare tutto e pagare
noi chi invita: funziona con ogni servizio, ma dobbiamo tenere i conti e fare i pagamenti.

**Da decidere con l'utente, prima di S-4:** quanto grande è la fetta, per quanto tempo vale un invito, e se l'invito è quello che già apre
un conto nell'app o un link a parte. Un link a parte serve se lo swap si potrà usare senza conto.
