# 0015 — Aggiungere un dispositivo con un QR

- **Stato:** Accettato
- **Data:** 2026-11-30
- **Base:** [ADR 0006](0006-autenticazione-passkey.md) · [ADR 0014](0014-inviti.md)

## Contesto
L'utente ha creato la passkey sul PC e voleva usare il sito anche dal telefono. Il metodo standard del browser
(QR "usa un altro dispositivo", via Bluetooth) è risultato poco chiaro e non ha funzionato: va inquadrato con la
fotocamera di sistema, richiede il Bluetooth su entrambi, e serve a usare il telefono come chiave del PC, non a
entrare dal telefono. L'alternativa esistente, un codice di recupero, consuma un codice monouso.

## Decisione
- **Nella pagina Security, "Add a device" mostra un QR** con un link monouso (`/link#token=…`).
  - Il telefono lo apre con la fotocamera, crea **la sua passkey** (impronta, volto o PIN) e risulta già dentro.
  - Funziona anche al contrario (dal telefono al PC): il link si può copiare.
- **Sicurezza:** finché vale, il link equivale all'account.
  - Valido **10 minuti**, usabile una volta; un nuovo link annulla quelli non usati.
  - Crearlo richiede la ri-autenticazione recente.
  - Il token sta nel frammento dell'URL (mai inviato al server nelle richieste di pagina) e nel database solo come hash.
  - La nuova sessione non è ri-autenticata: le azioni sensibili chiedono subito la nuova passkey.
  - Eventi di sicurezza: link creato, passkey aggiunta (`via: device-link`), accesso dal nuovo dispositivo.
- **Database:** tabella dell'utente `device_links` con RLS su `app.current_user_id()`. Prima del login la si
  raggiunge solo con `app.device_link_check` / `app.device_link_consume`, di proprietà di `defigents_auth`.
- **QR generato nel browser** con `uqr` (nessuna dipendenza, licenza MIT), disegnato in SVG scuro su bianco.

## Alternative scartate
- **QR del browser (ibrido FIDO):** è il problema di partenza.
- **Codice di recupero dal telefono:** funziona, ma consuma un codice e non è un percorso da proporre come normale.
- **Passkey sincronizzate dal gestore di password:** dipendono dal sistema e dall'account (Google, Apple,
  Microsoft) e non le controlliamo.

## Conseguenze
- Chi vede il QR nei 10 minuti può aggiungere un proprio dispositivo all'account: il QR va mostrato solo a sé.
  Il nuovo dispositivo compare nell'elenco delle passkey e nelle sessioni, dove si può rimuovere.

## Quando rivederla
- Se il QR del browser diventa affidabile su tutti i sistemi, o con il recupero dell'account (fase SaaS).
