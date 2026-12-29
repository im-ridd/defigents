# Ricerca 24 — Swap: servizi con indirizzo, aggregatori e scambi sulla catena

- **Data:** 2026-12-29. **Chiesta dall'utente:** l'indirizzo di deposito è nostro, firmiamo noi, e la piattaforma usa sempre la strada migliore
  del momento.
- **Usata da:** [ADR 0063](../adr/0063-swap-con-indirizzo-nostro.md) e [piano S-3](../piani/fase-swap-3.md).
- **Codice:** `spikes/swaps`, fuori dal progetto. Solo preventivi: nessun ordine e nessun fondo.

## In breve
1. **Sulla stessa rete conviene firmare noi.** Con gli aggregatori il costo scende dallo 0,064% allo 0,016%: circa 50 centesimi ogni 1.000 $.
2. **Tra Ethereum, Arbitrum e Solana conviene circa metà delle volte**, e il costo medio scende dallo 0,082% allo 0,044%.
3. **Con Bitcoin, Litecoin e Tron firmare noi non aiuta mai:** in 150 casi su 150 vince un servizio che dà già un suo indirizzo.
4. **Il miglioramento più grande è Chainflip**, che oggi la pagina mostra solo come prezzo. Aprirlo toglie in media 0,078 punti; firmare noi ne
   toglie altri 0,016.
5. **Sul prezzo finale pesa quasi solo la nostra percentuale.** Senza commissione costiamo meno di FixedFloat in 225 casi su 228. Con l'1% in nessuno.

## Come è fatta
- 24 scambi tra le nove coin della pagina, per 120, 1.000, 5.000 e 25.000 $, in quattro giri tra le 00:20 e le 00:45 UTC del 29 dicembre: 360
  casi, 2.955 righe. Il giro da 25.000 $ c'è tre volte.
- A ogni caso tutti i servizi rispondono insieme, subito dopo il prezzo di mercato (Kraken, a metà tra domanda e offerta).
- **Costo** = quanto arriva in meno rispetto al mercato, con dentro il gas della nostra transazione e il costo fisso del ponte. Senza la nostra
  commissione. Un numero negativo vuol dire meglio del prezzo di riferimento in quel momento.
- **Relay ha smesso di rispondere** in 126 casi su 330, perché chiedevamo troppo in fretta. I risultati in breve e le due tabelle qui sotto usano
  solo i 234 casi in cui i tre servizi con indirizzo erano tutti disponibili; altrimenti firmare noi sembrerebbe più utile di quanto è.

## Risultati
Costo medio per l'utente, senza la nostra commissione:

| Scambi | Casi | NEAR Intents e Relay (aperti oggi) | Con Chainflip | Con Chainflip e le strade firmate da noi |
|---|---|---|---|---|
| Stessa rete | 56 | 0,075% | 0,064% | **0,016%** |
| Tra Ethereum, Arbitrum e Solana | 28 | 0,143% | 0,082% | **0,044%** |
| Con Bitcoin, Litecoin o Tron | 150 | 0,295% | **0,189%** | 0,189% |
| Tutti | 234 | 0,224% | 0,146% | **0,130%** |

Con la nostra percentuale dentro, usando tutte le strade:

| Ci teniamo | Costo medio per l'utente | Meno caro di FixedFloat (che costa in media 0,587%) |
|---|---|---|
| 0% | 0,130% | 225 casi su 228 |
| 0,3% | 0,450% | 193 su 228 |
| 0,4% | 0,565% | 159 su 228 |
| 0,5% | 0,679% | 80 su 228 |
| 1% | 1,243% | 0 su 228 |

Il prezzo delle strade è già vicino al minimo possibile: nessun fornitore in più può compensare una percentuale dell'1%.

## I fornitori uno per uno
Costo medio nei casi da 1.000 $, sulle coppie che ognuno copre.

| Fornitore | Costo | Giudizio |
|---|---|---|
| Velora | 0,013% | **Da usare** su Ethereum e Arbitrum. C'è già in Agents |
| KyberSwap | 0,024% | **Da usare**, migliore di Velora su diverse cifre grandi. C'è già in Agents |
| Jupiter | 0,002–0,019% | **Da usare** su Solana. C'è già in Agents |
| Across | 0,025% | **Da aggiungere:** tra Ethereum e Arbitrum è quasi sempre il migliore. Circa 7 secondi |
| Mayan | 0,072% | **Da aggiungere** tra Ethereum, Arbitrum e Solana, soprattutto sulle cifre piccole. Circa 6 secondi |
| Chainflip | 0,07–0,24% | **Da aprire prima di tutto.** Il migliore con Bitcoin e tra Ethereum e Solana da 1.000 $ in su; caro a 120 $ |
| Relay | 0,07–0,31% | **Resta:** veloce, buono con Tron e sulle cifre piccole |
| NEAR Intents | 0,15–0,28% | **Resta:** l'unico buono per Litecoin, e buono tra stablecoin |
| OpenOcean, DFlow | 0,025%, 0,001% | Riserve: quasi alla pari di quelli scelti, aggiungono 0,002 punti o meno |
| CoW Swap | 0,041% | Riserva: non serve gas per vendere un token |
| Uniswap diretto | 0,044% (v3), 0,144% (v4) | Non serve collegarlo: gli aggregatori lo battono quasi sempre, il divario cresce con la cifra |
| Raydium diretto | 0,045% | Come sopra |
| Symbiosis | 0,18–0,36% | No: mai il migliore |
| deBridge | 0,491% | No: costo fisso di 0,001 ETH e margini alti |
| LI.FI | 0,26–0,42% | No senza un accordo: trattiene lo 0,25% fisso su ogni scambio. Conviene collegare i servizi che usa |
| Bebop | 1,008% | Non giudicabile: senza accordo aggiunge circa l'1% |
| FixedFloat, Exolix | 0,53–0,58%, 0,82–1,30% | Solo per confronto |

**Non misurati:** 1inch, 0x, l'API di Uniswap, Squid (serve una chiave o una registrazione), Rango e Stargate (rifiutano la richiesta), Socket
(API cambiata). **Fermi:** THORChain e Maya rispondevano "scambi sospesi"; **Odos ha chiuso a luglio 2026**.

## Perché devono essere sostituibili
In un anno, tra quelli guardati, Odos ha [chiuso](https://cointelegraph.com/news/odos-protocol-shut-down-4-years), THORChain ha avuto
[fermi e blocchi dei pagamenti](https://cryptonews.net/news/market/33913840/), e ad Across un errore nel suo programma è costato circa
[4,5 milioni di dollari](https://x.com/AcrossProtocol/article/2080722320814121237), persi da Across e non dagli utenti. Senza Mayan, Velora o
KyberSwap il costo medio salirebbe di meno di 0,01 punti ciascuno: nessuno è indispensabile. Chainflip e Across sono quelli che
mancherebbero di più, circa 0,05 punti sugli scambi che coprono.

## Limiti
- **Venticinque minuti di una notte tranquilla.** L'ordine tra i migliori cambia da un giro all'altro. La raccolta continua va estesa ai
  fornitori nuovi prima di fidarsi (blocco S-3a).
- **Gas bassissimo:** circa 0,09 gwei su Ethereum. Con un gas dieci volte più alto uno scambio firmato da noi costerebbe circa 0,60 $, cioè lo
  0,5% di 120 $: lì tornerebbe a vincere un servizio con il suo indirizzo. Il calcolo va rifatto a ogni preventivo.
- **Il gas per i depositi in token** (approvazione e gas mandato all'indirizzo) non è contato: oggi circa un centesimo su Ethereum.
- **Sono promesse, non consegne.** Quanto arriva davvero si vede solo con scambi veri.
- Symbiosis non è stato chiesto per USDC su Solana, per il formato dell'indirizzo; LI.FI ha risposto solo in un giro e quasi mai per Bitcoin.
