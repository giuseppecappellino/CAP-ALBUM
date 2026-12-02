# CAP Album — Impaginatore

Programma per impaginare album fotografici a mano, in modo veloce. Gira dentro Google Chrome e lavora direttamente sulle cartelle del Mac: le foto e i progetti restano sul tuo disco, qui c'è solo il programma.

Versione attuale: **0.10.0** (2 dicembre 2026)

## Come si apre

**Come app (consigliato).** Apri in Google Chrome [giuseppecappellino.github.io/CAP-ALBUM](https://giuseppecappellino.github.io/CAP-ALBUM/), poi dal menu con i tre puntini scegli «Installa pagina come app…». Ottieni l'icona nel Dock; dopo la prima apertura funziona anche senza internet e si aggiorna da sola.

**Dal disco.** Scarica la repository (pulsante **Code › Download ZIP**), poi tasto destro su `index.html` › **Apri con** › **Google Chrome**.

Serve Chrome: Safari non permette di lavorare con le cartelle del Mac. Quando Chrome chiede il permesso su una cartella, rispondi «Modifica file».

Le istruzioni complete e le scorciatoie sono in [`LEGGIMI.txt`](LEGGIMI.txt).

## Cosa fa

- **Progetti**: misure in cm, pagina singola o tavola doppia, fogli, margini di sicurezza sul contorno esterno della tavola. Il progetto è un file `.album` nella cartella del servizio; le foto vengono collegate, non copiate, da qualsiasi cartella: una cartella intera o solo le foto scelte.
- **Impaginazione manuale**: trascini le foto sulla tavola e le altre si risistemano senza essere ritagliate. Su una fascia stretta lungo il bordo di una foto la nuova entra accanto; in tutta la parte centrale sostituisce (dalla libreria) o scambia (dalla tavola), con un'etichetta che lo indica. Mentre trascini vedi l'anteprima, che cambia solo quando ti fermi su un punto, con movimenti lenti e morbidi.
- **Modalità professionale** (tavola per tavola, tasto P): foto posizionate liberamente, anche sovrapposte, con maniglie, calamita (bordi, centri, piega, margini, stessa spaziatura), righelli e misure in cm, proporzioni, allinea e distribuisci, livelli, mano per spostare la foto nella cornice. La tavola resta così finché non la si modifica in automatico.
- **Anteprima grande** nella libreria con la barra spaziatrice (← → per scorrere, Invio per aggiungere).
- **Bordi tra le foto** trascinabili per cambiare forma e proporzioni.
- **Regolazioni** per foto: esposizione, contrasto, temperatura e tinta, specchia e capovolgi; non distruttive e identiche in esportazione.
- **Libreria in finestra separata** (secondo monitor) e **rimozione di foto e doppioni** dalla libreria, senza toccare i file.
- **Testi** nella tavola con 20 font (classici, corsivi, moderni), dimensione, grassetto, corsivo, maiuscolo, allineamento, spaziatura, interlinea e colore; identici in stampa.
- **Rimozione oggetti** col pennello: un modello di intelligenza artificiale (MI-GAN) ricostruisce la zona direttamente nel browser, senza servizi esterni; non distruttiva.
- **Ritaglio** dagli angoli o da un solo lato (la foto cambia forma e la tavola si ricompone), con la parte tagliata in trasparenza, zoom e raddrizza.
- **Tavole riordinabili** trascinandole nella striscia; **pannello foto** sotto o a destra per gli schermi larghi.
- **Copia, taglia e incolla** fra tavole (⌘C ⌘X ⌘V), selezione multipla con Maiusc+clic, rettangolo o ⌘A; **duplica progetto** dall'elenco.
- **Impaginazione veloce**: con il doppio clic la tavola si ricompone con foto intere, misure omogenee e nessuna foto a cavallo della piega. Alternative con ↑ ↓: pagina per pagina, foto protagonista, tavole a specchio, pagine allineate.
- **Combinazioni** alternative con ↑ ↓, pagina intera (W) con margine esterno regolabile, dividi le pagine (D), inverti le due pagine (I), bianco e nero.
- **Export**: una JPG per tavola a 300 dpi con profilo sRGB, più un PDF provino in tre qualità (Leggera, Media, Alta); si possono esportare insieme o separatamente. A fine export: percorso della cartella, galleria delle tavole esportate e apertura del provino.
- **Capitoli**: le foto importate con un capitolo aperto entrano direttamente nel capitolo. **Rinomina progetto** dall'elenco o dal titolo. **Ridimensiona progetto** (es. 28×19 → 30×20 o 40×30): mantenendo l'impaginazione o rimpaginando tutto, anche come copia. **Nuovo foglio** inserito subito dopo quello aperto (N).
- **Formati**: JPEG, PNG, TIFF, HEIC/HEIF (iPhone), WebP, AVIF, GIF, BMP, riconosciuti dal contenuto. RAW e PSD vengono segnalati.
- **Più Mac**: collegando una volta il disco dei lavori come archivio, ogni Mac ritrova da solo progetti e cartelle delle foto. Le anteprime delle foto in tavola restano nella cartella del servizio, quindi su un altro Mac le tavole sono subito nitide; foto non leggibili, cartelle sbagliate e permessi di macOS mancanti vengono segnalati con la soluzione.

## Com'è fatto

Nessuna installazione e nessuna compilazione: HTML, CSS e JavaScript.

| File | Contenuto |
| --- | --- |
| `index.html` | Pagina di avvio |
| `js/layout.js` | Motore di impaginazione |
| `js/decode.js` | Lettura delle immagini in tutti i formati (riconoscimento dal contenuto) |
| `js/storage.js` | Cartelle, elenco progetti, miniature |
| `js/session.js` | Progetto aperto: salvataggio, annulla, cartelle foto |
| `js/export.js` | JPG a 300 dpi con sRGB e PDF provino |
| `js/app.js` | Interfaccia |
| `css/app.css` | Aspetto e animazioni |
| `lib/` | Libreria per l'interfaccia (Preact + htm) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installazione come app e funzionamento senza internet |
| `js/text.js`, `fonts/` | Testi e 20 font (licenza OFL, vedi `fonts/LEGGIMI.txt`) |
| `js/erase.js` | Rimozione oggetti (pennello + MI-GAN) |
| `lib/heif/` | libheif (WebAssembly) per HEIC/HEIF, licenza LGPL-3.0, caricata solo quando serve |
| `lib/utif/` | UTIF.js e pako per i TIFF, licenza MIT |
| `lib/ort/`, `models/` | Motore ONNX Runtime Web e modello MI-GAN (licenze MIT, vedi i LEGGIMI nelle cartelle) |
| `test/` | Collaudi automatici |
