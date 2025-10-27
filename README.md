# SmartBrowse - AI Navigation Assistant

Extensión Chrome (MV3) para resumir, traducir, simplificar y corregir texto usando la API de Gemini. Incluye procesado de PDFs mediante documento offscreen + PDF.js y OCR de respaldo con Gemini Vision.

## Estructura
- `manifest.json`
- `background/service-worker.js`
- `content/content.js`, `content/overlay.js`, `content/styles.css`
- `popup/popup.html|js|css`
- `options/options.html|js|css`
- `offscreen/` (HTML/JS para extracción y llamadas fuera del SW)
- `libs/pdfjs/` (PDF.js empaquetado)
- `utils/`
- `assets/` (iconos)

## Configuración (API Key y modelo)
La extensión usa la API pública de Gemini. Debes configurar una API Key válida:

1. Instala/carga la extensión.
2. Abre el panel de la extensión → botón Settings, o ve a `chrome://extensions` → Detalles → Opciones.
3. En la página de Opciones guarda:
   - API Key (se guarda en `chrome.storage.local`).
   - Modelo (por defecto `gemini-2.0-flash-exp` o `gemini-2.5-flash`).

Nota: No se usan archivos `.env` en empaquetado; la clave nunca debe incluirse en el ZIP de publicación.

## Permisos
- `activeTab`, `storage`, `scripting`, `offscreen`
- `host_permissions`: `https://generativelanguage.googleapis.com/*`
- `optional_host_permissions`: `http://*/*`, `https://*/*` (se solicitan por origen cuando hace falta, p. ej. PDFs)

## Cómo funciona
- **Content script**: inyecta un botón flotante y una barra de herramientas con acciones:
  - Summarize, Translate, Simplify, Proofread sobre selección o contenido principal de la página.
  - En páginas PDF aparece además “Summarize full PDF”.
- **Popup**: ofrece las mismas acciones sobre la pestaña activa, selector de idioma destino, un botón para resumir el PDF actual y un panel de diagnósticos.
- **Service Worker (background)**: recibe acciones `gemini.*`, construye prompts y llama a la API de Gemini. Mantiene logs y preferencias.
- **PDFs**: el SW crea/usa un documento offscreen para extraer texto con PDF.js. Si el texto es insuficiente (PDF escaneado), rasteriza primeras páginas y realiza OCR con Gemini Vision. Luego resume por fragmentos y combina un resumen final.

## Uso
1. Configura tu API Key y modelo en Opciones.
2. En cualquier página:
   - Selecciona texto y usa el botón flotante, o abre el popup y ejecuta una acción.
   - En PDFs directos (`.pdf` en la URL), usa “Summarize full PDF” en el popup o la barra.
3. Los resultados se muestran en un overlay con opción de copiar.

## Diagnósticos
En el popup, “Run Diagnostics” verifica almacenamiento, estado del service worker, si hay API Key y hace un ping a Gemini (latencia incluida). Puedes copiar o limpiar logs.

## Probar localmente
1. Ve a `chrome://extensions` y activa Modo desarrollador.
2. Clic en “Cargar descomprimida” y selecciona la carpeta del proyecto.
3. Configura la API Key en Opciones.
4. Abre cualquier sitio y prueba las acciones desde el popup o el botón flotante.
5. Logs:
   - Service worker: `chrome://extensions` → tu extensión → “Service Worker/Service worker” (consola).
   - Content script: DevTools de la página → Console.

## Publicación en Chrome Web Store
1. No incluyas claves, `.env`, ni archivos de desarrollo. Incluye solo `manifest`, `background/`, `content/`, `popup/`, `options/`, `offscreen/`, `libs/pdfjs/`, `utils/`, `assets/` y docs.
2. Asegura iconos (16/48/128) referenciados en `manifest.json`.
3. Prepara capturas, descripción y política de privacidad (`PRIVACY.md`).
4. Empaqueta en ZIP y súbelo en el Developer Console.

## Notas
- Toda la IA se realiza vía API de Gemini; se requiere API Key propia.
- El idioma objetivo se ajusta en el popup y se persiste en `chrome.storage.sync`.

---

# SmartBrowse - English Overview

Chrome extension (MV3) to summarize, translate, simplify, and proofread text using the Gemini API. Includes PDF processing via an offscreen document + PDF.js with a fallback OCR using Gemini Vision.

## Structure
- `manifest.json`
- `background/service-worker.js`
- `content/content.js`, `content/overlay.js`, `content/styles.css`
- `popup/popup.html|js|css`
- `options/options.html|js|css`
- `offscreen/` (HTML/JS used by the service worker)
- `libs/pdfjs/` (bundled PDF.js)
- `utils/`
- `assets/` (icons)

## Setup (API Key and model)
The extension uses the public Gemini API. Configure a valid API Key:
1. Load the extension.
2. Open the extension popup → Settings, or go to `chrome://extensions` → Details → Options.
3. In Options, save:
   - API Key (stored in `chrome.storage.local`).
   - Model (defaults to `gemini-2.0-flash-exp` or `gemini-2.5-flash`).

Note: `.env` files are not used; never bundle your key in the Web Store package.

## Permissions
- `activeTab`, `storage`, `scripting`, `offscreen`
- `host_permissions`: `https://generativelanguage.googleapis.com/*`
- `optional_host_permissions`: `http://*/*`, `https://*/*` (requested per-origin when needed, e.g., PDFs)

## How it works
- **Content script**: injects a floating button and a toolbar with actions:
  - Summarize, Translate, Simplify, Proofread on selected text or main page content.
  - On PDF pages, adds “Summarize full PDF”.
- **Popup**: same actions for the active tab, target language selector, a “Summarize current PDF” button, and diagnostics.
- **Service Worker (background)**: handles `gemini.*` actions, builds prompts, calls Gemini, and stores logs and prefs.
- **PDFs**: the SW creates/uses an offscreen document to extract text with PDF.js. If text is insufficient (scanned PDFs), it rasterizes first pages and runs OCR via Gemini Vision. Summaries are generated per chunk and combined.

## Usage
1. Set your API Key and model in Options.
2. On any page:
   - Select text and use the floating button, or open the popup and run an action.
   - On direct PDF URLs (`.pdf`), use “Summarize full PDF” in the popup or toolbar.
3. Results appear in an overlay with a copy button.

## Diagnostics
In the popup, “Run Diagnostics” checks storage, the service worker status, API key presence, and performs a Gemini ping (latency shown). You can copy or clear logs.

## Local testing
1. Go to `chrome://extensions` and enable Developer mode.
2. Click “Load unpacked” and select the project folder.
3. Configure your API Key in Options.
4. Open any site and try actions from the popup or floating button.
5. Logs:
   - Service worker: `chrome://extensions` → your extension → “Service Worker/Service worker” (console).
   - Content script: page DevTools → Console.

## Publishing to Chrome Web Store
1. Do not include keys, `.env`, or development files. Include only `manifest`, `background/`, `content/`, `popup/`, `options/`, `offscreen/`, `libs/pdfjs/`, `utils/`, `assets/`, and docs.
2. Ensure icons (16/48/128) are referenced in `manifest.json`.
3. Prepare screenshots, description, and a privacy policy (`PRIVACY.md`).
4. Zip the folder and upload it in the Developer Console.

## Notes
- All AI functionality is powered by the Gemini API; a valid API Key is required.
- The target language is chosen in the popup and stored in `chrome.storage.sync`.
