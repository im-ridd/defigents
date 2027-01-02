# Piano Swap 7 — THORChain come servizio in più

**Da confermare.** Chiesto dall'utente il 2027-01-02, dopo il limite di 100 $ di NEAR Intents su tutto quello che parte da Tron.

## Cosa aggiunge
- **Coppie sotto i 100 $ da Tron:** TRX verso LTC, BTC, ETH, SOL e le altre, da 1–3 $ in su.
- **Una seconda strada per LTC**, che oggi ha solo NEAR Intents, e prezzi migliori su alcune coppie.
- **Monero, se e quando lo accende:** i nodi l'hanno approvato, ma al 2027-01-02 è spento.

Costo rispetto al prezzo di mercato, senza la nostra commissione (preventivi del 2027-01-02, una sola misura, prezzi di riferimento di NEAR Intents):

| Scambio    | 20 $: THORChain / NEAR | 100 $           | 1.000 $         |
| ---------- | ---------------------- | --------------- | --------------- |
| TRX → BTC  | 2,46% / rifiutato      | 0,58% / 1,25%   | 0,21% / 0,45%   |
| TRX → SOL  | 1,51% / rifiutato      | 0,61% / 0,36%   | 0,46% / 0,35%   |
| SOL → BTC  | 2,42% / 4,80%          | 0,54% / 1,22%   | 0,15% / 0,43%   |
| BTC → LTC  | 1,50% / 0,28%          | 0,52% / 0,33%   | 0,41% / 0,33%   |
| DOGE → LTC | 1,40% / 0,33%          | 0,43% / 0,30%   | 0,42% / 0,85%   |

Sulle cifre piccole pesa un costo fisso di circa 0,20–0,40 $. Il confronto che già abbiamo sceglie da solo la strada che fa arrivare di più.

## Come si deposita
Lo scambio si registra prima sulla rete di THORChain, che dà un numero di cinque cifre. L'utente manda un importo che finisce con quelle cifre, senza messaggi
([guida](https://dev.thorchain.org/swap-guide/memoless-swaps.html)). Da sapere:
- **L'importo deve essere esatto.** Con cifre sbagliate torna indietro meno il costo della rete. Nel progetto originale è scritto anche che, se le cifre
  sono per caso quelle di un altro scambio aperto, i soldi vanno all'altro.
- **Solo la coin della rete:** TRX, BTC, LTC, ETH, SOL, DOGE, XRP. Non USDT né USDC, finché THORChain non aggiorna i suoi contratti.
- **Un deposito in ritardo può restare bloccato.** La registrazione dura circa sei ore: noi smettiamo di mostrare l'indirizzo dopo un'ora, come per gli altri.
- **Serve un nostro wallet con pochi RUNE**, perché ogni registrazione è una transazione firmata.
- La documentazione non nomina Tron: va provato.

## Blocchi
1. **S-7a — Solo i prezzi.** Adapter con contract test e fixture, righe nel confronto dell'operatore. Nessuna chiave, nessun soldo.
   Se la rete è ferma (`halted`), il servizio sparisce da solo.
2. **S-7b — Lo scambio vero, solo per l'operatore.** Il wallet RUNE nel signer (uno sblocco), registrazione, controllo che il numero sia quello giusto
   prima di mostrare l'indirizzo, importo esatto con il pulsante per copiarlo, stato dello scambio e rimborsi. ADR prima di iniziare.
3. **Prova con soldi veri:** 10 $ di TRX → LTC, poi un deposito con l'importo sbagliato apposta, per vedere cosa torna e dopo quanto.
4. **S-7c — Aperto a tutti i conti**, solo se la prova va bene. La nostra commissione passa da THORChain, che ne tiene il 12%.

## Da decidere più avanti
Dai nostri indirizzi il messaggio lo metterebbe il signer, quindi niente cifre esatte e anche USDC e USDT. È un lavoro a parte.

## FixedFloat
Lasciato fuori. TRX → LTC lo fa da 21 TRX, ma oggi non ha Monero, tiene i fondi durante lo scambio, può bloccarli per un controllo ed è stato derubato due
volte nel 2024. Con una nostra commissione costa all'utente 0,80–0,90% ([ADR 0056](../adr/0056-swap-con-indirizzo-di-deposito.md)). Si riguarda se la prova di THORChain va male.
