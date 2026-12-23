# Sicurezza

Questo documento descrive come l'app protegge i dati e cosa resta fuori dalla sua protezione.

## In breve

| Chi | Cosa può vedere |
|---|---|
| Un familiare invitato | Il proprio budget e quello comune, dopo l'approvazione dell'amministratore |
| L'amministratore | Tutti i budget della famiglia |
| Chi non è invitato | Niente: il custode rifiuta l'accesso |
| Google (Drive, Apps Script) | Solo dati cifrati, più nomi ed email dei membri e date delle modifiche |
| GitHub | Solo il codice dell'app, nessun dato |

## Cifratura end-to-end

Tutto avviene nel browser con WebCrypto, senza librerie esterne (`crypto.js`).

- **Chiave personale**: ogni persona ha una coppia di chiavi ECDH P-256 creata sul proprio dispositivo. La chiave privata viene salvata sul custode solo sigillata (AES-256-GCM) con:
  - una chiave derivata dal **PIN** (PBKDF2-SHA256, 600.000 iterazioni, sale casuale);
  - una chiave derivata dal **codice di recupero** (125 bit casuali), in una copia separata.
- **Chiave del budget**: ogni budget ha una chiave AES-256 casuale. L'amministratore la consegna a ogni lettore autorizzato cifrandola per la sua chiave pubblica (ECDH effimero + HKDF-SHA256 + AES-GCM).
- **Record**: ogni voce (movimento, ricorrente, conto) è cifrata da sola con AES-256-GCM e IV casuale. Budget, id della voce e momento della modifica sono legati come dati autenticati: il server non può spostare, scambiare o riportare indietro una voce senza che la decifratura fallisca. Le voci manomesse vengono ignorate.
- **In chiaro sul server restano solo**: id casuali delle voci, momento dell'ultima modifica, segno di cancellazione, nomi ed email dei membri, nomi dei file. Importi, descrizioni, categorie, date, conti e ricorrenze sono cifrati.

## Accesso

- **Identità**: "Accedi con Google". Il custode verifica il token presso Google (destinatario, emittente, scadenza, email verificata).
- **Invito**: entra solo chi è nella lista dell'amministratore. Anche gli accessi rifiutati finiscono nel registro attività.
- **Sessione**: dopo l'accesso il dispositivo riceve un token casuale (244 bit). Il custode ne conserva solo l'hash SHA-256. Scade dopo 90 giorni di inattività.
- **Approvazione delle chiavi**: un familiare riceve le chiavi solo dopo che l'amministratore ha approvato la sua chiave, confrontando a voce il *codice di sicurezza* (impronta della chiave pubblica). Una sessione rubata non basta per leggere i dati; nemmeno il custode può far accettare una chiave falsa senza che l'amministratore se ne accorga.
- **Solo l'amministratore consegna chiavi**, e il custode accetta solo consegne fatte per chiavi approvate.
- **Revoca**: scollega subito tutti i dispositivi della persona, cancella le sue chiavi dal custode e blocca i nuovi accessi.
- **Esci da tutti i dispositivi**: chiude tutte le proprie sessioni.
- **Avvisi email**: chi accede riceve un'email a ogni nuovo accesso. L'amministratore riceve un'email quando una chiave è da approvare.
- **Limite ai tentativi**: dopo 30 accessi falliti in 15 minuti il custode si ferma per 15 minuti.

## Sul dispositivo

- **PIN obbligatorio** a ogni apertura. Almeno 6 caratteri, niente ripetizioni o sequenze.
- **Blocco automatico** dopo 3 minuti in background o 10 minuti senza tocchi, oppure con "Blocca ora". Al blocco le chiavi e i dati decifrati vengono tolti dalla memoria e dalla pagina.
- **Dopo 10 PIN sbagliati** il dispositivo viene scollegato e la copia locale cancellata.
- **La copia offline** sul dispositivo contiene solo dati cifrati.
- **Il backup copiabile** è in chiaro: l'app lo dice prima di copiarlo.

## La pagina web

- **Content-Security-Policy** restrittiva: script solo dal sito stesso e dalla libreria di accesso Google; connessioni solo verso il custode e Google; niente `eval`, niente script inline, niente plugin.
- **Nessuna risorsa di terze parti** oltre all'accesso Google: i caratteri sono serviti dal sito stesso.
- **Ogni testo** proveniente dai dati viene neutralizzato prima di essere mostrato (protezione da XSS).
- **Protezione da clickjacking**: la pagina si rifiuta di funzionare dentro un frame.
- **`Referrer-Policy: no-referrer`**.
- **Nessun segreto** nel repository: l'ID client e l'URL del custode non danno accesso a nulla.

## Limiti da conoscere

- **L'amministratore vede tutto**: per scelta può leggere tutti i budget.
- **Un dispositivo sbloccato** e compromesso (virus, estensioni del browser malevole) può leggere ciò che mostra.
- **Il codice viene servito da GitHub Pages**: chi controllasse il tuo account GitHub potrebbe modificarlo. Proteggi GitHub con la verifica in due passaggi.
- **Proteggi anche l'account Google dell'amministratore** con la verifica in due passaggi: lì vivono il custode e i file.
- **Senza PIN e senza codice di recupero** i dati di una persona non si possono più leggere. Per i familiari l'amministratore può ridare le chiavi; per l'amministratore no.
- **Il PIN protegge solo quanto è robusto**: un attaccante che ottenesse la chiave sigillata potrebbe provare PIN a ripetizione sul proprio computer. Le 600.000 iterazioni rallentano ogni tentativo, ma un PIN lungo resta la difesa migliore.

## Segnalare un problema

Apri una segnalazione privata dalla scheda **Security → Report a vulnerability** del repository. Non pubblicare dettagli in una issue.
