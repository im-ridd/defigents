# Swap S-3, l'indirizzo nostro — piano breve

- **Stato:** confermato dall'utente il 2026-12-29. In corso: S-3a.
- **Base:** [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [ricerca 24](../research/24-swap-e-aggregatori-onchain.md) ·
  [piano S-2](fase-swap-2.md).
- **Bitcoin, Litecoin e Tron:** nessun indirizzo nostro, si va dal servizio. Nella ricerca 24 firmare noi non vince mai: ci sarebbero una transazione in
  più da pagare e altre conferme da aspettare. Gli indirizzi nostri sono solo su Ethereum, Arbitrum e Solana.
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
**Prima parte, sviluppata il 2026-12-29:**
- Adapter per Mayan e Across, oltre a KyberSwap, Velora e Jupiter che c'erano già. Ognuno è una strada a sé, anche quando si vende un token.
- Il prezzo conta tutto: gas dello scambio, gas mandato all'indirizzo, approvazione, invio della commissione, costo fisso del ponte. Il gas ha
  un margine del 50%.
- *All routes* mostra anche queste strade, segnate *Price only*. I servizi che non hanno quelle coin stanno in una riga sola.
- Uniswap letto dalla catena non serve: nella ricerca 24 gli aggregatori lo battono quasi sempre.
- **Non contato:** aprire il conto USDC su Solana di chi riceve, se non ce l'ha (circa 0,002 SOL). Va visto all'apertura, in S-3c.

**Seconda parte, in produzione dal 2026-12-29 (13:25 UTC):**
- *All routes* → *Choose providers*: l'operatore accende e spegne ogni fornitore, e vale dal preventivo dopo. Spegnere non chiede la passkey,
  riaccendere sì. Un fornitore spento non si può usare per aprire uno scambio; quelli già aperti vanno avanti.
- Chi non risponde tre volte di fila resta fuori cinque minuti, poi si riprova. L'operatore riceve un avviso su Telegram, al massimo uno ogni sei
  ore per fornitore. Un rifiuto, per esempio "importo troppo piccolo", non conta. Conta a parte chi dà il prezzo ma non riesce ad aprire.
- Il confronto nel Lab chiede anche le cinque strade nuove. Fino al 2 gennaio un giro ogni ora, poi uno ogni sei ore senza data di fine. Interroga
  anche i fornitori spenti, così si vede se migliorano. La pagina mostra gli ultimi sette giorni.
- **Relay, corretto il 2026-12-29** dopo la prima prova dell'utente. Il preventivo non contava quanto Relay spende per raccogliere il deposito
  dal suo indirizzo: circa 0,03 $ su Arbitrum e 1,20 $ su Ethereum. Su 5 $ l'apertura dava lo 0,6% in meno, oltre la nostra soglia dello 0,5%, e veniva
  sempre rifiutata con *The price moved*. Ora il preventivo chiede il prezzo con l'indirizzo compreso, senza crearlo (`indicativeQuote`).
- Chi all'apertura offre troppo poco per tre volte di fila esce dalla scelta come chi non risponde, e all'utente si propone il secondo migliore.
- Relay accetta circa 5 richieste al minuto dagli stessi indirizzi, e il preventivo indicativo pesa come uno normale (misurato il 2026-12-29). Se
  chiediamo troppo in fretta manca il suo prezzo per un minuto, ma non conta come guasto e non arrivano avvisi.
- **Per S-1c:** nei giri prima di questa correzione Relay sembra più economico di quanto è, soprattutto da Ethereum e su importi piccoli. Vale anche
  per la ricerca 24.
- **Da togliere dopo S-1c:** la voce `direct`, cioè la migliore delle nostre strade su una rete. Resta solo per non cambiare la settimana in corso.
- **Finito quando** la pagina sceglie tra tutte le strade e una raccolta di qualche giorno conferma la ricerca 24.

### S-3b — Il signer
- Indirizzi per scambio, separati dai wallet gestiti, su Ethereum, Arbitrum e Solana.
- Le firme ammesse dall'ADR 0063: scambio verso il destinatario fissato, rimborso, commissione divisa tra noi e chi ha invitato, gas. Tetto per scambio e per giorno.
- Prove con transazioni costruite apposta per rubare: devono essere rifiutate tutte.

### S-3c — Il giro completo, stessa rete
- Deposito visto e confermato, prezzo richiesto a tutti, scambio, consegna, rimborso se non si raggiunge il minimo.
- **Rimborso a chi ha inviato** (chiesto dall'utente il 2026-12-29): con un indirizzo nostro leggiamo dalla rete da dove è arrivato il deposito e
  rimborsiamo lì, con una spunta e senza scrivere un indirizzo. Mai se l'invio viene da un exchange. Sulle strade dei servizi non si può: NEAR Intents vuole
  un indirizzo scelto prima; Relay lo sa fare, ma pretende comunque un secondo indirizzo di riserva (provato il 2026-12-29), e non da Tron.
- Riavvii in ogni punto del giro, senza mandare due volte.
- Poi prove vere dell'utente: 20–30 $, compreso un rimborso.

### S-3d — Tra Ethereum, Arbitrum e Solana
- Mayan, Across e Chainflip chiamato direttamente, con lo stato del ponte e i suoi rimborsi.

### S-3e — Commissione e referral, pronti ma spenti
Chiesto dall'utente il 2026-12-28 e di nuovo il 2026-12-29: chi porta qualcuno a usare Swap riceve una fetta della nostra commissione.
- **Un link personale** che apre Swap. Ogni scambio salva chi ha portato l'utente e la fetta valida in quel momento: cambiarla dopo non
  tocca gli scambi già fatti.
- **La fetta esce dalla nostra commissione**, mai dal prezzo: chi arriva dal link paga come tutti, e vede che chi lo ha invitato guadagna.
- **Un solo livello**, e nessuno guadagna dai propri scambi.
- **Si paga subito, scambio per scambio** (scelto dall'utente il 2026-12-29): dopo lo scambio, dallo stesso indirizzo partono la nostra parte
  verso il wallet dell'utente e la fetta verso quello di chi ha invitato. Niente conti da tenere e niente soldi di altri fermi da noi. Un
  rimborso non paga nessuno.
- **Chi invita indica dove ricevere:** un indirizzo per Ethereum e Arbitrum, uno per Solana. Li cambia solo con la sua passkey. La fetta
  arriva nella coin depositata.
- **Sulle strade dei servizi** la dividono loro, con due destinatari nello stesso preventivo. Provato il 2026-12-29 senza fondi con NEAR Intents
  e Relay; Chainflip lo documenta. I soldi però restano sul conto di chi invita presso il servizio, che li ritira da lì. Come si ritira va
  provato prima di prometterlo.
- **Dove finisce la commissione sulle strade dei servizi** (documentazione letta il 2026-12-29, mai provato con soldi): NEAR Intents la toglie dalla coin
  depositata, ne tiene metà e accredita il resto su un conto dentro NEAR Intents; Relay accredita USDC a un indirizzo EVM, che li ritira con una
  firma pagando il costo di rete, e sulla stessa rete non prende niente sotto 0,025 $; Chainflip accredita sul conto broker, e la fetta di chi invita in USDC.
- **Fette piccolissime:** il costo di rete dell'invio esce dalla fetta. Se la supera non si manda niente, e chi invita lo sa prima. Oggi
  l'invio costa circa un centesimo. Su Solana chi riceve USDC deve avere già il suo conto USDC aperto.
- **Un invio della fetta che fallisce non ferma lo scambio:** prima arriva l'utente, poi le due parti.
- Una pagina per chi invita: link, scambi arrivati (senza indirizzi né nomi), fette ricevute con la transazione.
- **Finito quando** su scambi di prova la somma tra fetta e parte nostra è sempre uguale alla commissione, e tutto resta spento.
- **Si accende insieme alla commissione**, dopo il parere legale: va chiesto anche se si possono pagare persone che portano clienti, e con
  quali documenti fiscali.

Partenza, confermata dall'utente il 2026-12-29:

| Scelta | Valore | Perché |
| --- | --- | --- |
| Quanto prende chi invita | 25% della nostra commissione, modificabile dall'operatore | su 1.000 $ con l'1% sono 2,50 $ a chi invita e 7,50 $ a noi; con lo 0,3% sono 0,75 $ e 2,25 $ |
| Per quanto tempo | 12 mesi dal primo scambio | abbastanza per interessare chi invita, senza un costo per sempre |
| Quale link | uno a parte, diverso dall'invito che apre un conto nell'app | serve anche se Swap si potrà usare senza conto |
| Quando si paga | subito, a ogni scambio | niente conti e niente soglia: sostituisce i 20 $ proposti prima |

## I nostri wallet (deciso con l'utente il 2026-12-29)
**L'unico da ricaricare è il wallet del gas.** Il resto non chiede manutenzione:

| Cosa | Chi ha la chiave | Cosa ci passa |
| --- | --- | --- |
| Wallet del gas, uno per Ethereum e Arbitrum e uno per Solana | il signer | un po' di ETH e SOL messi da noi, con un tetto al giorno |
| Indirizzi di deposito, uno nuovo per ogni scambio | il signer | il deposito, per pochi minuti |
| Wallet dell'utente che riceve la commissione | solo l'utente | la nostra parte: l'app conosce l'indirizzo e non può spendere |
| Wallet di chi invita | chi invita | la sua fetta |

- **Un indirizzo per scambio e non uno solo per tutti:** si sa sempre di chi è un deposito, un rimborso torna alla persona giusta, e una chiave
  rubata tocca un solo scambio.
- **Il gas serve solo per i depositi in token**, come USDC. Con ETH o SOL l'indirizzo ha già di che pagare.
- **Gli indirizzi che ricevono** si salvano con lo scambio, e il signer manda solo lì. Quello dell'utente si cambia solo con la passkey.
- **Avviso** su Telegram quando il wallet del gas sta per finire: senza gas gli scambi in token si fermano.

## Dopo, solo se i numeri lo chiedono
- Altre reti EVM: gli adapter le hanno già, va esteso l'elenco delle coin.
- Firmare su Bitcoin, Litecoin e Tron: oggi non farebbe trovare un prezzo migliore (ricerca 24).

## Deciso con l'utente il 2026-12-29
1. **L'indirizzo del servizio si usa** quando è la strada più conveniente, per esempio per Bitcoin.
2. **Tetti di partenza:** 500 $ per scambio e 2.000 $ al giorno.
3. **La commissione si sceglie dalla pagina, da 0 a 10%.** Parte dall'1% e resta spenta fino al parere legale.

**Cosa comporta la commissione** (prove senza fondi del 2026-12-29, e ricerca 24):
- **Sopra il 2,5% per noi NEAR Intents esce dalla scelta.** Accetta al massimo il 5% e ne tiene metà. La pagina lo scrive accanto al suo nome.
  Con LTC, dove c'è solo lui, non resta nessuna strada.
- Relay ha accettato fino al 20%. Sulle strade firmate da noi non c'è un limite del fornitore.
- **Più teniamo, meno siamo convenienti:** con lo 0,3% costiamo meno di FixedFloat in 193 casi su 228, con lo 0,5% in 80, con l'1% in nessuno.
