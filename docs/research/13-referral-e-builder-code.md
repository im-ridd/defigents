# Ricerca 13 — Referral e commissioni nostre sui perp DEX (2026-12-27)

Domanda dell'utente: come mettere i referral delle piattaforme quando si opera con i wallet interni dell'app. Solo lettura delle
documentazioni ufficiali: **niente è stato provato**.

## Due strumenti diversi
1. **Codice invito (referral):** si collega una volta al conto di chi si iscrive. Lui ha uno sconto o più punti, chi l'ha invitato riceve
   una parte delle commissioni o dei punti. Al cliente non costa niente in più.
2. **Builder code:** l'app aggiunge a ogni ordine una commissione sua, in più rispetto a quella del DEX. L'utente la approva una volta, con
   un massimo, e può toglierla.

| DEX | Codice invito | Chi firma il collegamento | Builder code |
|---|---|---|---|
| Hyperliquid | Dopo 10.000 $ di volume. A chi invita il 10% delle commissioni, all'invitato il 4% di sconto | Azione `setReferrer`; se basti la chiave di sola operatività non è scritto | Fino allo 0,1%; approvazione firmata dal wallet principale; almeno 100 USDC sul conto di chi incassa |
| Pacifica | Dopo 10.000 $ di volume. A chi invita il 10% dei punti, all'invitato il 5% di punti in più. Serve aver già depositato | Messaggio `claim_referral_code` firmato dal wallet | Approvazione firmata dal wallet principale; il codice va chiesto a loro |
| Imperial | A chi invita una quota dei 5.000 punti settimanali, all'invitato +0,25x per 7 giorni | **Anche il codice d'accesso del nostro motore**; vale il primo invito e non si cambia | Fino allo 0,10%; il codice si chiede su Discord |
| TxFlow | Dopo 10.000 $ di volume. **3 inviti alla volta**. 10% delle commissioni, 5% di sconto all'invitato; non si cambia | Dalla loro pagina; via API da verificare | Fino allo 0,1% sui perp; approvazione del wallet principale |
| Arch | Non trovato | — | Fino allo 0,1%; approvazione del wallet principale; almeno 100 $ sul conto di chi incassa |

## Come si farebbe nell'app
- **Quando:** alla pressione di *Enable*, perché il codice conviene metterlo prima del primo ordine. Una casella visibile e facoltativa: "Use our
  referral code", con che cosa riceve l'utente e che cosa riceviamo noi. Mai di nascosto.
- **Dove sta il codice:** impostazione dell'operatore. I link di Imperial, Pacifica e TxFlow sono già nelle schede degli airdrop.
- **Chi firma:** su Pacifica e, da verificare, su Hyperliquid serve un'azione nuova nel signer, che accetti solo i nostri codici: uno
  sblocco dopo il rilascio. Su Imperial basta il motore.
- **Per i wallet dell'utente stesso no** (deciso il 2026-12-25): invitare sé stessi è vietato o ignorato da più piattaforme. Imperial
  rifiuta l'auto-invito.
- **Builder code dopo, e solo se si vuole guadagnare sugli ordini:** costa di più al cliente e va mostrato su ogni ordine. Con lo 0,05%, un
  ordine da 100 $ paga 5 centesimi all'apertura e 5 alla chiusura.

## Proposta
**L'utente, 2026-12-27:** intende il referral puro della piattaforma, senza commissioni nostre. Il builder code resta un'idea da tenere a mente.

Prima i codici invito, quando Agents si apre ad altri utenti; il builder code è una scelta commerciale a parte. Aprire ad altri richiede
comunque le condizioni degli ADR 0040 e 0042 (parere legale, mandati firmati con la passkey, signer su una macchina a parte).

## Da verificare prima di scrivere codice
- Hyperliquid: chi può firmare `setReferrer`, e se vale per un conto che ha già operato.
- Pacifica: se un ordine con builder code toglie il guadagno a chi ha invitato. È scritto per i loro ordini *Print*, non per i perp.
- TxFlow: tre inviti alla volta non bastano per un'app; chiederlo insieme alla domanda di accesso.

## Fonti
[Hyperliquid, referral](https://hyperliquid.gitbook.io/hyperliquid-docs/referrals) ·
[Hyperliquid, builder code](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) ·
[Pacifica, referral](https://docs.pacifica.fi/programs/referral-and-affiliate-program) ·
[Pacifica, builder](https://docs.pacifica.fi/programs/builder-program) ·
[Imperial, punti e referral](https://docs.imperial.trade/imperial/points-and-referrals) ·
[Imperial, builder code](https://docs.imperial.trade/developers/builder-codes) ·
[TxFlow, referral](https://docs.txflow.com/trade/referral) ·
[TxFlow, commissioni dei builder](https://docs.txflow.com/builders/fees-and-benefits) ·
[Arch, builder code](https://www.arch.network/docs/perps-api/builder-codes)
