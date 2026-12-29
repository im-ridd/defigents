# Swap S-3, l'indirizzo nostro — piano breve

- **Stato:** confermato dall'utente il 2026-12-29. In corso: S-3a.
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
**Prima parte, sviluppata il 2026-12-29:**
- Adapter per Mayan e Across, oltre a KyberSwap, Velora e Jupiter che c'erano già. Ognuno è una strada a sé, anche quando si vende un token.
- Il prezzo conta tutto: gas dello scambio, gas mandato all'indirizzo, approvazione, invio della commissione, costo fisso del ponte. Il gas ha
  un margine del 50%.
- *All routes* mostra anche queste strade, segnate *Price only*. I servizi che non hanno quelle coin stanno in una riga sola.
- Uniswap letto dalla catena non serve: nella ricerca 24 gli aggregatori lo battono quasi sempre.
- **Non contato:** aprire il conto USDC su Solana di chi riceve, se non ce l'ha (circa 0,002 SOL). Va visto all'apertura, in S-3c.

**Seconda parte, da fare:**
- Elenco dei fornitori attivi scelto dall'operatore dalla pagina, con esclusione automatica di chi fallisce più volte di fila.
- Il confronto continua dopo il 2 gennaio, con le strade nuove dentro, meno scambi al giorno e senza data di fine.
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

### S-3e — Commissione e referral, pronti ma spenti
Chiesto dall'utente il 2026-12-28 e di nuovo il 2026-12-29: chi porta qualcuno a usare Swap riceve una fetta della nostra commissione.
- **Un link personale** che apre Swap. Ogni scambio salva chi ha portato l'utente e la fetta valida in quel momento: cambiarla dopo non
  tocca gli scambi già fatti.
- **La fetta esce dalla nostra commissione**, mai dal prezzo: chi arriva dal link paga come tutti, e vede che chi lo ha invitato guadagna.
- **Un solo livello**, e nessuno guadagna dai propri scambi.
- **La segniamo noi**, in un registro per persona: funziona uguale con ogni fornitore, anche con quelli che non sanno dividerla. Matura solo
  quando lo scambio è *Delivered*; un rimborso non dà niente.
- **Il pagamento** è in USDC, da una soglia minima in su. Parte dal nostro conto delle commissioni, mai dai depositi degli utenti.
- Una pagina per chi invita: link, scambi arrivati (senza indirizzi né nomi), maturato, pagato.
- **Finito quando** su scambi di prova la somma tra fetta e parte nostra è sempre uguale alla commissione, e tutto resta spento.
- **Si accende insieme alla commissione**, dopo il parere legale: va chiesto anche se si possono pagare persone che portano clienti, e con
  quali documenti fiscali.

Partenza, confermata dall'utente il 2026-12-29:

| Scelta | Valore | Perché |
| --- | --- | --- |
| Quanto prende chi invita | 25% della nostra commissione, modificabile dall'operatore | su 1.000 $ con l'1% sono 2,50 $ a chi invita e 7,50 $ a noi; con lo 0,3% sono 0,75 $ e 2,25 $ |
| Per quanto tempo | 12 mesi dal primo scambio | abbastanza per interessare chi invita, senza un costo per sempre |
| Quale link | uno a parte, diverso dall'invito che apre un conto nell'app | serve anche se Swap si potrà usare senza conto |
| Soglia di pagamento | 20 $ | sotto, il costo di rete pesa troppo |

## I nostri wallet (chiesto dall'utente il 2026-12-29)
Servono wallet nostri, con tre compiti diversi. Tenerli separati limita il danno se una chiave viene rubata. Proposta, da confermare prima di S-3b:

| Wallet | A cosa serve | Chi ha la chiave | Quando |
| --- | --- | --- | --- |
| Commissioni | riceve la nostra parte da ogni scambio firmato da noi: un indirizzo per Ethereum e Arbitrum, uno per Solana | solo l'utente, su un wallet hardware: l'app conosce l'indirizzo e non può spendere | S-3e |
| Gas | manda un po' di ETH o SOL agli indirizzi che ricevono un token | il signer, con pochi fondi e un tetto al giorno | S-3c |
| Pagamento dei referral | paga in USDC chi invita | il signer, con quanto serve a un giro di pagamenti; all'inizio l'utente può pagare a mano | S-3e |

- **L'indirizzo delle commissioni** si cambia solo con la passkey, e il signer lo controlla prima di firmare.
- **Sulle strade dei servizi** la commissione si accumula da loro e si ritira: un indirizzo EVM per Relay, un conto NEAR, il conto broker di
  Chainflip ([ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md), sezione 8).
- **In quale coin:** la commissione arriva nella coin dello scambio. Una pagina per l'operatore mostra quanto c'è in ogni posto e quanto spetta
  ancora ai referral.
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
