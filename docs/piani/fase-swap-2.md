# Swap S-2, la pagina — piano breve

- **Stato:** confermato dall'utente il 2026-12-28. S-2a in produzione dallo stesso giorno, alle 12:36 UTC. S-2b e S-2c in produzione dal
  29 dicembre, alle 10:47 UTC. Mancano le [prove con fondi veri](../prove-da-fare.md).
- **Base:** [ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md) · [piano S-1](fase-swap.md).
- **Obiettivo:** una pagina Swap dove l'operatore sceglie le coin, vede quanto arriva e ottiene un indirizzo di deposito. Commissione zero.

## Cosa può partire prima del 2 gennaio
La raccolta dei preventivi decide **quali servizi usare**, non com'è fatta la pagina: i servizi sono un elenco nella configurazione del
worker. La pagina con i preventivi può quindi partire subito. L'indirizzo di deposito doveva
aspettare i servizi scelti in S-1c; il 28 dicembre l'utente ha deciso di partire subito.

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

### S-2b — Indirizzo di deposito (sviluppata il 2026-12-29)
**Perché senza aspettare S-1c** (deciso dall'utente il 2026-12-28): la pagina chiede ogni volta il prezzo a tutti, quindi la raccolta serve
solo a decidere quali servizi collegare, e dopo 55 giri su 168 la risposta è già stabile.

- **Servizi:** NEAR Intents e Relay. Chainflip mostra solo il prezzo (*Price only*): serve un conto broker con circa 10 FLIP.
- **Come si apre:** *Review the swap*, controllo dei dati e dei rischi, passkey, poi indirizzo con QR, importo esatto e orario limite.
- **Il preventivo si richiede con gli indirizzi veri.** Se nel frattempo arriva oltre lo 0,5% in meno, non si apre e la pagina lo dice.
- **L'indirizzo si mostra per un'ora**, poi sparisce. Al servizio si chiede una scadenza più lunga: mezz'ora in più, tre ore per BTC e LTC,
  dove una conferma può tardare.
- **Controlli sulla risposta del servizio:** stesse coin, stesso destinatario, nessun memo, indirizzo valido per la rete; per NEAR Intents
  anche stessa cifra, stesso indirizzo di rimborso e scadenza. Se qualcosa non torna non si mostra niente.
- **Controlli sugli indirizzi scritti:** le maiuscole di controllo degli indirizzi EVM (EIP-55), l'indirizzo vuoto e i contratti delle coin.
- **Tabella `deposit_swaps`** (migrazioni 0165 e 0166): del tenant, con RLS. L'app può solo leggere e aggiungere righe. Si salva la risposta
  intera del servizio, con la firma di NEAR Intents, e ogni apertura va nell'audit log.
- **Commissione zero, bloccata due volte:** il worker apre sempre con zero e il database rifiuta una riga con una commissione.
- **Chi prepara i preventivi non può aprire:** sono due oggetti separati, quindi la raccolta del Lab non può creare un indirizzo per errore.
- **Le prove con fondi veri** aspettano S-2c, che segue il deposito.

### S-2c — Stato, rimborsi, avvisi e percentuale (sviluppata il 2026-12-29)
- **Stato in una riga che cambia:** in attesa, deposito visto, in cambio, consegnato, in rimborso, rimborsato, fermo, niente arrivato. Sotto,
  il motivo se qualcosa non va e i link alle transazioni. Se serve scrivere al servizio compare anche il riferimento dello scambio.
- **Promesso e arrivato** restano salvati per ogni scambio.
- **Chi guarda:** il worker chiede lo stato al servizio, ogni 15–20 secondi mentre c'è qualcosa da aspettare, poi più di rado. Gira in un
  ciclo suo, quindi una coda lunga di altri lavori non ritarda la notizia di un deposito.
- **Si cerca per indirizzo di deposito**, non per numero: Relay cambia numero allo scambio se rifà il prezzo.
- **Dopo l'orario limite** si continua a guardare per quattro giorni, perché un deposito tardivo può ancora arrivare. L'indirizzo però non si
  mostra più, e sparisce anche appena si vede il deposito: vale per uno solo.
- **Lento o muto:** la pagina lo dice se uno scambio dura molto più del previsto, o se il servizio non risponde da 15 minuti.
- **Telegram:** categoria nuova *Swaps*, che si spegne da sola. Messaggi per deposito visto, consegnato, arrivato meno del dovuto, rimborso in
  viaggio, rimborsato, fermo, in ritardo. Dentro ci sono importi e nomi, mai indirizzi.
- **La percentuale che ci teniamo la sceglie l'operatore** (chiesto dall'utente il 2026-12-29): *All routes* → *Change %*, da 0 a 10, con la
  passkey (fino al 2 nella prima versione, migrazione 0169). Parte dall'1%. Per ora cambia solo il confronto *With our …%*: gli scambi si aprono sempre senza commissione.
- **Tabelle** (migrazioni 0167 e 0168): `deposit_swap_progress`, del tenant, con lo stato; `swap_fee_choices`, globale, con ogni percentuale
  scelta. `deposit_swaps` resta com'era: l'indirizzo salvato non si può cambiare.

**Due cose lette nella documentazione dei servizi:**
- **Relay rifà il prezzo quando arriva il deposito.** L'*At least* con Relay è una stima e non una promessa, e la pagina lo scrive. Con NEAR
  Intents invece vale: se non ci arriva, rimborsa.
- **NEAR Intents** può tenere fermo fino a tre giorni un deposito più piccolo del dovuto, prima di rimandarlo.

**Controllato senza fondi:** la lettura dello stato di Relay su 350 scambi veri pubblicati (riusciti, rimborsati e falliti), e i due servizi veri
su indirizzi mai pagati. **Da controllare con fondi veri:** un giro completo su ogni servizio e un rimborso ([prove](../prove-da-fare.md)).

### S-2d — Chainflip
Conto broker con circa 10 FLIP, che deve aprire l'utente. Con l'1% per noi è la strada migliore in circa metà dei casi (sotto).

## Quanto chiediamo e quanto costa
Deciso dall'utente il 2026-12-28: **l'1% resta sempre a noi**, e l'app usa la strada che costa meno. Si accende solo dopo il parere legale;
fino ad allora l'operatore vede l'effetto con *With our 1%*. Dal 29 dicembre la percentuale si cambia dalla pagina.

Stima dai 55 giri raccolti fino al 28 dicembre (1.623 casi). Costo medio per l'utente, con l'1% per noi compreso:

| Cifra | NEAR Intents | Relay | Chainflip | La migliore ogni volta | Solo NEAR e Relay | FixedFloat |
| --- | --- | --- | --- | --- | --- | --- |
| 120 $ | 2,28% | 1,31% | 2,59% | 1,44% | 1,46% | 0,73% |
| 1.000 $ | 2,08% | 1,22% | 1,19% | 1,20% | 1,32% | 0,59% |
| 5.000 $ | 2,07% | 1,22% | 1,07% | 1,15% | 1,31% | 0,58% |

- La media di un servizio conta solo le coppie che ha: Relay e Chainflip non hanno LTC, che ha solo NEAR Intents. Per questo la media di
  Relay può essere più bassa di quella della strada migliore.
- **Chi vince:** Chainflip nel 48% dei casi, Relay nel 42%, NEAR Intents nel 10%.
- **NEAR Intents diventa caro**, perché tiene sempre metà di quello che chiediamo: per averne l'1% bisogna chiedere il 2%.
- **Con l'1% costiamo sempre più di FixedFloat**, circa il doppio, in tutti i 1.623 casi. La soglia di S-1 chiedeva di costare meno in
  almeno l'80% dei casi; con lo 0,40% chiesto al servizio era l'83%. Da riguardare con l'utente prima di accendere la commissione.
- È un calcolo sui preventivi raccolti con lo 0,40%, non una misura con l'1% dentro.

## Dove sta la pagina
Deciso dall'utente il 2026-12-28: **Swap** nel menu principale, per ora visibile solo all'operatore. La barra non deve arrivare a sei voci,
quindi **Airdrops** esce dal menu e diventa la quarta scheda di **Earn**. I vecchi indirizzi continuano a funzionare.

## Referral sugli swap (chiesto dall'utente il 2026-12-28, non sviluppato)
**Aggiornamento del 2026-12-29:** è il blocco S-3e del [piano S-3](fase-swap-3.md), con le proposte per le scelte ancora aperte.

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
| [NEAR Intents](https://docs.near-intents.org/integration/distribution-channels/1click-api/fee-config) | Sì, provato il 2026-12-29 senza fondi: due destinatari, anche un indirizzo EVM, entro il 5% in tutto. Come si ritira è da provare |

L'alternativa è incassare tutto e pagare
noi chi invita: funziona con ogni servizio, ma dobbiamo tenere i conti e fare i pagamenti.

**Da decidere con l'utente, prima di S-4:** quanto grande è la fetta, per quanto tempo vale un invito, e se l'invito è quello che già apre
un conto nell'app o un link a parte. Un link a parte serve se lo swap si potrà usare senza conto.
