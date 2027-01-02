# Fase Swap 6 — La commissione arriva all'operatore

- **Stato:** confermato dall'utente il 2027-01-02. S-6a e S-6b scritti e provati senza soldi, **da pubblicare**. S-6c è la prova dell'utente.
- **Base:** [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) · [piano S-3](fase-swap-3.md), blocco S-3j.
- **Perché:** il primo scambio con la commissione (2027-01-02, 20 USDT → SOL) è andato bene, ma gli 0,20 USDT sono finiti nel wallet del gas.
  Dall'app da lì non si ritirano: si possono solo trasformare in gas.

## Dove va oggi
| Chi fa lo scambio | Dove va la commissione | Come si prende |
| --- | --- | --- |
| Noi, da Ethereum, Arbitrum o Solana | wallet del gas, nella coin mandata | solo con la frase di recupero |
| Relay | saldo in USDC presso di loro, a nome del wallet Ethereum dell'operatore | relay.link/claim-app-fees |
| NEAR Intents | saldo presso di loro, nella coin mandata, a nome dello stesso wallet | da provare |

## Blocchi
### S-6a — Dritta al wallet dell'operatore
Al posto del pulsante *Withdraw* pensato all'inizio: la commissione non passa più dal wallet del gas.

1. *Operator* → *Our fee* chiede due wallet: Ethereum (già salvato) e Solana (nuovo), con la passkey.
2. Negli scambi con il nostro indirizzo gli invii diventano due: la **commissione** al wallet dell'operatore su quella rete, il **gas recuperato** al wallet del gas
   come oggi (scelta dell'utente del 2027-01-02).
3. Gli invii sono due solo se ognuno porta almeno il doppio di quanto costa. Altrimenti commissione e gas partono insieme verso il wallet del gas, come oggi; se nemmeno
   insieme ne vale la pena, tutto resta nello scambio, a favore di chi scambia.
4. Se per quella rete manca il wallet, tutto resta com'è oggi. Gli scambi già aperti seguono le regole di quando sono stati aperti.
5. *What the swaps cost* distingue ciò che torna al wallet del gas da ciò che arriva all'operatore.

**Quanto costa l'invio in più** (misurato sugli scambi veri): su Arbitrum 0,0019 $ per recuperarne circa 0,035; su Solana 0,0003 $ per recuperarne circa 0,007. Su Ethereum non è
ancora misurato, ma lì il gas è la spesa più grossa e recuperarlo conta di più. Il prezzo mostrato
non sale: il margine che conta già per le transazioni basta anche per questo invio.

**Il signer cambia:** oggi accetta un solo invio di questo tipo per scambio, verso un solo indirizzo. Ne accetterà due, ognuno una volta sola: la commissione verso il wallet fissato
all'apertura, il gas solo verso il wallet del gas, che il signer calcola da sé. I due insieme restano entro il tetto del 10%. Serve **uno sblocco** dopo la pubblicazione.

**Il conto del token su Solana:** la prima volta che l'operatore riceve un certo token bisogna aprirgli il conto (circa 0,04 $, una volta per token). Lo paga il gas
mandato all'indirizzo dello scambio; se non basta, il wallet del gas ne manda altro. Provato nei test, da vedere con soldi veri. Il wallet Solana scelto deve avere già un po' di
SOL: la rete rifiuta un primo invio troppo piccolo verso un wallet vuoto, e quella commissione tornerebbe a chi ha scambiato.

### S-6b — La pagina dice dove sono i soldi
*Our fee* mostra una riga per posto: nei wallet dell'operatore (quanto è arrivato in tutto), presso Relay e presso NEAR (quanto c'è da ritirare, letto da loro), con
il link per ritirare. Ogni lettura sta in un adapter con fixture e contract test. Un servizio che non risponde dice *Could not be read*, mai zero. I valori in dollari di
Relay non si mostrano: su un conto pubblico dava 0,23 USDe per 351 $.

### S-6c — La prova del ritiro da NEAR (la fa l'utente)
Secondo la documentazione il saldo è controllato dalla chiave del wallet Ethereum, senza registrarsi. Uno scambio da circa 10 $ con NEAR Intents, poi il ritiro dal loro sito
con quel wallet. Se dal sito non si può, resta la strada documentata della loro API, con una firma del wallet: in quel caso si propone un blocco a parte.
**Prima di aprire Swap ad altri** questa prova deve essere riuscita, oppure NEAR va spento.

## Alternative scartate
- **Un pulsante *Withdraw* dal wallet del gas.** La commissione resterebbe ferma in un wallet sempre acceso, e al signer servirebbe un modo nuovo di farne uscire soldi.
- **Commissione e gas insieme al wallet dell'operatore.** Il signer non cambierebbe, ma il wallet del gas si svuoterebbe a ogni scambio e andrebbe ricaricato a mano.

## Prove
Controllo completo, perché muove soldi: wallet mancante, percentuale a zero, scambio aperto prima del cambio, conto del token da aprire,
uno solo dei due invii che fallisce, tentativi di farsi mandare più del dovuto o altrove.
Poi due scambi veri da circa 10 $: uno su Solana e uno su Arbitrum. La commissione deve arrivare
nei due wallet dell'operatore, il gas nel wallet del gas.
