# Budget a 12 mesi: budget di famiglia

App per le finanze di famiglia (stile FastBudget) con **spese ed entrate ricorrenti** e **previsione del saldo per i prossimi 12 mesi**.
Si installa su Android, iPhone e PC, salva tutto **nel Google Drive di chi gestisce la famiglia** e si entra **solo su invito**.
I dati sono **cifrati end-to-end**: nemmeno Google può leggerli. Si accede con Google una volta per dispositivo, poi basta il PIN.

## Come funziona

```
 telefono / PC  ──►  "custode" (Google Apps Script, nel TUO account)  ──►  cartella "Budget di famiglia" nel TUO Drive
 (cifra e decifra)       (controlla chi entra, non può leggere i dati)        (contiene solo dati cifrati)
```

- **Cifratura end-to-end**: importi, descrizioni, categorie, conti e date vengono cifrati sul dispositivo prima di partire. Né Google, né il custode, né GitHub possono leggerli.
- **PIN personale**: ognuno sceglie un PIN che apre la propria chiave. Riceve anche un **codice di recupero** da salvare per quando dimentica il PIN.
- **Il custode** è un piccolo programma che gira gratis nel tuo account Google: decide chi può scaricare quale file cifrato.
- **Invito**: nella scheda *Famiglia* scrivi nome ed email Google. La persona riceve un'email dal tuo Gmail con il link, accede, sceglie il PIN e ti comunica a voce il suo **codice di sicurezza**. Tu lo confronti e tocchi *Approva*: solo allora la sua app riceve le chiavi.
- **Chi vede cosa**: ogni familiare vede il proprio budget, quello comune e la vista *Tutto*. Tu vedi tutti i budget e la previsione di tutta la famiglia. Ogni spesa del budget comune riporta chi l'ha inserita.
- **Revoca**: *Revoca accesso* scollega subito tutti i dispositivi della persona e le toglie le chiavi; i suoi dati restano nel tuo Drive.
- **Si entra con Google una volta per dispositivo**: poi basta il PIN. L'app si blocca da sola dopo qualche minuto di inattività.
- **Registro attività**: accessi, inviti, approvazioni, revoche e tentativi rifiutati, visibile nell'app e salvato come file nel tuo Drive.
- Funziona anche offline, con una copia cifrata sul dispositivo.

Tutti i dettagli tecnici e i limiti sono in [SECURITY.md](SECURITY.md).

### Funzioni
Previsione a 12 mesi con grafico e avviso se un mese va sotto zero · scenario (spegni una voce e vedi l'effetto) · scadenze vicine con *Registra* / *Salta* · movimenti per mese con ricerca e uscite per categoria · spese pianificate (movimenti con data futura) · ricorrenti settimanali, mensili, bimestrali, trimestrali, semestrali, annuali · più conti · backup.

## Configurazione (una volta sola, circa 15 minuti)

### 1. Pubblica l'app su GitHub Pages
Nel repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, cartella `/ (root)`, Salva.
Dopo un minuto l'app è su `https://<tuo-utente>.github.io/<nome-repo>/`.

### 2. ID client di Google (serve al pulsante "Accedi con Google")
1. Vai su https://console.cloud.google.com/ e crea un progetto (es. "Budget famiglia").
2. **Google Auth Platform → Panoramica → Inizia**: nome app "Budget a 12 mesi", la tua email come supporto, pubblico **Esterno**, la tua email come contatto.
3. **Pubblico → Pubblica app** (passa in *Produzione*). Non serve nessuna verifica: l'app chiede solo nome ed email.
4. **Client → Crea client**: tipo **Applicazione web**; in **Origini JavaScript autorizzate** metti `https://<tuo-utente>.github.io` (senza barra finale e senza il nome del repo). Crea e copia l'**ID client**.

### 3. Il custode su Google Apps Script
1. Vai su https://script.google.com/ con il tuo account → **Nuovo progetto**, chiamalo "Budget famiglia".
2. Sostituisci il contenuto di `Code.gs` con quello del file [`apps-script/Code.gs`](apps-script/Code.gs) e in alto incolla il tuo ID client:
   `const CLIENT_ID = '1234567890-abc.apps.googleusercontent.com';`
3. **Impostazioni progetto** (ingranaggio) → spunta **"Mostra il file manifest appsscript.json nell'editor"**, poi torna all'editor e sostituisci `appsscript.json` con [`apps-script/appsscript.json`](apps-script/appsscript.json).
4. Seleziona la funzione **`autorizza`** e premi **Esegui**: concedi i permessi (Drive, invio email, connessioni esterne). Google avvisa che l'app non è verificata: è il tuo script, tocca *Avanzate → Vai a Budget famiglia*.
5. **Esegui il deployment → Nuovo deployment** → tipo **App web**: *Esegui come*: **Me**; *Chi ha accesso*: **Chiunque**. Copia l'**URL dell'app web** (finisce con `/exec`).
   *"Chiunque" è necessario perché l'app possa contattare il custode; i dati li ottiene solo chi ha fatto l'accesso ed è nella lista della famiglia.*

> Se in futuro modifichi `Code.gs`: **Esegui il deployment → Gestisci deployment → modifica (matita) → Versione: Nuova versione**, così l'URL resta lo stesso.

### 4. Compila `config.js`

```js
window.CONFIG = {
  CLIENT_ID: '1234567890-abc.apps.googleusercontent.com',
  API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec'
};
```

### 5. Primo avvio
1. Apri il link dell'app e tocca **Accedi con Google** con il tuo account: la cartella "Budget di famiglia" viene creata nel tuo Drive.
2. Scegli il PIN e **salva il codice di recupero** (su carta o in un gestore di password). Sei l'amministratore: senza PIN e senza codice i dati non si possono recuperare.
3. Scheda **Famiglia** → invita i familiari. Quando uno di loro ha fatto l'accesso ricevi un'email: apri l'app, confronta con lui a voce il codice di sicurezza e tocca **Approva**.

### 6. Proteggi gli account (consigliato)
- Attiva la **verifica in due passaggi** su Google e su GitHub: lì vivono il custode, i file e il codice dell'app.
- Su GitHub, in *Settings → Email*, attiva **Keep my email addresses private**.
- In *Settings → Code security* del repository attiva **Private vulnerability reporting** e **Secret scanning**.

### Installare l'app
- **Android**: apri il link in Chrome → menu ⋮ → **Installa app**. Chrome crea un'app vera (WebAPK) con icona nel menu delle app.
- **iPhone**: apri il link in Safari → Condividi → **Aggiungi alla schermata Home**.
- **PC**: in Chrome o Edge, icona di installazione nella barra degli indirizzi.

Senza `config.js` compilato l'app funziona lo stesso, ma solo su un dispositivo e **senza cifratura** (dati nel browser): va bene solo per provarla. Al primo accesso con Google quei dati vengono cifrati e spostati nel tuo budget personale.
