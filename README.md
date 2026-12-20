# Budget a 12 mesi

App per le finanze personali (stile FastBudget) con **spese ed entrate ricorrenti** e **previsione del saldo per i prossimi 12 mesi**.
Funziona su smartphone e PC (si installa come app dalla schermata Home) e salva i dati **nel tuo Google Drive**, in una cartella nascosta che può leggere solo questa app con il tuo account.

## Cosa fa

- **Previsione**: saldo di oggi, saldo previsto mese per mese per 12 mesi, punto più basso e avviso se vai sotto zero.
- **Scenario**: spegni/accendi una voce ricorrente e vedi subito come cambia la previsione.
- **Scadenze vicine**: con *Registra* trasformi la scadenza in un movimento reale, con *Salta* la escludi.
- **Movimenti**: entrate e uscite per mese, ricerca, uscite per categoria. Un movimento con data futura diventa una spesa pianificata.
- **Ricorrenti**: settimanali, mensili, bimestrali, trimestrali, semestrali, annuali, con data di fine facoltativa.
- **Conti**: più conti con saldo iniziale; backup copiabile e importabile.
- Funziona anche offline: le modifiche si sincronizzano con Drive appena torni online.

## Privacy

- I dati stanno nel file `budget-12-mesi.json` dentro l'**appDataFolder** del tuo Drive: non è visibile nelle tue cartelle e nessun'altra app o persona può leggerlo.
- L'app chiede solo il permesso `drive.appdata` (non vede gli altri tuoi file).
- Il codice dell'app è pubblico su GitHub Pages, **i dati no**: non passano da nessun server oltre a Google.

## Configurazione (una volta sola, ~10 minuti)

### 1. Pubblica l'app su GitHub Pages
Nel repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, cartella `/ (root)`, Salva.
Dopo un minuto l'app è su `https://<tuo-utente>.github.io/<nome-repo>/`.

### 2. Crea il Client ID di Google
1. Vai su https://console.cloud.google.com/ e crea un progetto (es. "Budget").
2. **API e servizi → Libreria** → cerca **Google Drive API** → *Abilita*.
3. **API e servizi → Schermata consenso OAuth** (Google Auth Platform):
   - tipo utente **Esterno**, nome app "Budget a 12 mesi", la tua email come supporto e contatto;
   - in **Pubblico / Utenti di test** aggiungi il tuo indirizzo Gmail.
4. **API e servizi → Credenziali → Crea credenziali → ID client OAuth**:
   - tipo **Applicazione web**;
   - **Origini JavaScript autorizzate**: `https://<tuo-utente>.github.io` (senza barra finale e senza il nome del repo);
   - niente URI di reindirizzamento.
5. Copia il **Client ID** (finisce con `.apps.googleusercontent.com`).

### 3. Incolla il Client ID
Apri `config.js` nel repository e incollalo:

```js
window.CONFIG = {
  CLIENT_ID: '1234567890-abc.apps.googleusercontent.com'
};
```

Il Client ID non è un segreto: identifica solo l'app ed è utilizzabile solo dall'indirizzo che hai autorizzato.

### 4. Usa l'app
Apri il link, tocca **Accedi con Google** e accetta. Su smartphone: menu del browser → **Aggiungi a schermata Home**.

> Finché l'app è in modalità "Test" su Google Cloud, Google mostra un avviso "app non verificata": è normale, tocca *Continua*. Il permesso di accesso dura circa un'ora; quando scade, tocca **Riconnetti**.
