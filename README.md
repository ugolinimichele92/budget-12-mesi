# Budget a 12 mesi: budget di famiglia

App per le finanze di famiglia (stile FastBudget) con **spese ed entrate ricorrenti** e **previsione del saldo per i prossimi 12 mesi**.
Si installa su Android, iPhone e PC e salva tutto **nel Google Drive di chi gestisce la famiglia**. Si entra solo su invito.

## Come funziona

- **Tu sei l'amministratore.** Al primo accesso l'app crea nel tuo Drive la cartella **"Budget di famiglia"** con:
  - `Budget - Famiglia (comune).json`: spese condivise (affitto, bollette, spesa…), visibile a tutti gli invitati;
  - `Budget - <nome>.json`: un file per ogni persona, condiviso solo con quella persona (e con te).
- **Invito**: nella scheda *Famiglia* inserisci nome ed email Google. L'app crea il file della persona, lo condivide solo con lei (più il file comune) e Google le manda un'email con il link all'app.
- **Ognuno vede**: il proprio budget, quello comune e la vista *Tutto* (i due insieme). Tu vedi anche i budget di tutti e la previsione complessiva della famiglia.
- **Revoca**: dalla scheda *Famiglia*, con *Revoca accesso* la persona perde l'accesso ai file; i suoi dati restano nel tuo Drive.
- **Ogni spesa del budget comune** riporta chi l'ha inserita.
- Funziona anche offline: le modifiche si sincronizzano con Drive appena torni online e ogni minuto mentre l'app è aperta.

### Funzioni
Previsione a 12 mesi con grafico e avviso se un mese va sotto zero · scenario (spegni una voce e vedi l'effetto) · scadenze vicine con *Registra* / *Salta* · movimenti per mese con ricerca e uscite per categoria · spese pianificate (movimenti con data futura) · ricorrenti settimanali, mensili, bimestrali, trimestrali, semestrali, annuali · più conti · backup copiabile e importabile.

## Sicurezza: chi può accedere

1. **Google Drive**: i file sono nel tuo Drive e condivisi solo con le persone invitate. Chi non è invitato, anche se ha il link dell'app, non vede nessun dato.
2. **Utenti di test di Google Cloud**: l'app resta in modalità *Test* e solo le email che elenchi tu possono fare l'accesso.
3. **Permessi minimi**: l'app usa solo il permesso `drive.file`, cioè vede solo i file del budget, non gli altri file del Drive di nessuno.
4. **OWNER_EMAIL**: solo la tua email può creare il budget di famiglia.

Il codice dell'app è pubblico su GitHub Pages, **i dati no**: passano solo tra il telefono/PC e Google.

## Configurazione (una volta sola, circa 15 minuti)

### 1. Pubblica l'app su GitHub Pages
Nel repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, cartella `/ (root)`, Salva.
Dopo un minuto l'app è su `https://<tuo-utente>.github.io/<nome-repo>/`.

### 2. Progetto Google Cloud
1. Vai su https://console.cloud.google.com/ e crea un progetto (es. "Budget famiglia").
2. **API e servizi → Libreria**: abilita **Google Drive API** e **Google Picker API**.
3. **Google Auth Platform** (Schermata consenso OAuth):
   - tipo utente **Esterno**, nome app "Budget a 12 mesi", la tua email come supporto e contatto;
   - **Pubblico → Utenti di test**: aggiungi la tua email e quella di ogni familiare;
   - lascia lo stato di pubblicazione su **Test**.
4. **Client → Crea client** (o *Credenziali → ID client OAuth*):
   - tipo **Applicazione web**;
   - **Origini JavaScript autorizzate**: `https://<tuo-utente>.github.io` (senza barra finale e senza il nome del repo);
   - copia l'**ID client**.
5. **Credenziali → Crea credenziali → Chiave API**, poi modificala:
   - *Restrizioni applicazione*: **Referrer HTTP**, aggiungi `https://<tuo-utente>.github.io/*`;
   - *Restrizioni API*: solo **Google Picker API**;
   - copia la **chiave**.
6. **Impostazioni progetto** (icona ⋮ in alto → Impostazioni progetto): copia il **Numero progetto** (solo cifre).

### 3. Compila `config.js`

```js
window.CONFIG = {
  CLIENT_ID: '1234567890-abc.apps.googleusercontent.com',
  API_KEY: 'AIza...',
  APP_ID: '1234567890',
  OWNER_EMAIL: 'tua.email@gmail.com'
};
```

Nessuno di questi valori è segreto: funzionano solo dall'indirizzo che hai autorizzato.

### 4. Primo avvio
1. Apri il link dell'app, tocca **Accedi con Google**, poi **Crea il budget di famiglia**.
2. Scheda **Famiglia** → invita ogni familiare (ricordati di aggiungerlo anche tra gli utenti di test).
3. Il familiare apre il link dall'email, accede con Google e, solo la prima volta, tocca **Apri i file condivisi con me** e seleziona tutti i file "Budget".

### Installare l'app
- **Android**: apri il link in Chrome → menu ⋮ → **Installa app**. Chrome crea un'app vera (WebAPK) con icona nel menu delle app.
- **iPhone**: apri il link in Safari → Condividi → **Aggiungi alla schermata Home**.
- **PC**: in Chrome o Edge, icona di installazione nella barra degli indirizzi.

> Finché l'app è in modalità Test, all'accesso Google mostra "Google non ha verificato questa app": è normale, tocca *Continua*. L'accesso dura circa un'ora; quando scade, tocca **Riconnetti**.
