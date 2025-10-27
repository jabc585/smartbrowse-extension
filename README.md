# SmartBrowse - AI Navigation Assistant

Extensión Chrome (MV3) para resumir, traducir, simplificar y revisar texto usando `window.ai` si está disponible o, en su defecto, la API de Gemini.

## Estructura
- `manifest.json`
- `background/service-worker.js`
- `content/content.js`, `content/overlay.js`, `content/styles.css`
- `popup/popup.html|js|css`
- `options/options.html|js|css`
- `utils/`
- `assets/` (opcional, iconos)

## Configuración de claves
- Desarrollo local (fallback): crea `.env` en la raíz de la extensión:
```env
GEMINI_API_KEY=tu-clave
GEMINI_MODEL=gemini-1.5-flash
```
- Producción (recomendado): NO empaquetes `.env`. Tras instalar, abre `Opciones` y guarda la clave y modelo.

## Permisos
- `tabs`, `storage`, `scripting`
- `host_permissions`: `https://generativelanguage.googleapis.com/*`

## Probar localmente
1. `chrome://extensions` → activar Modo desarrollador.
2. “Cargar descomprimida” → seleccionar la carpeta de la extensión.
3. Abre una página con texto y usa el popup o la barra inyectada.
4. Logs:
   - Service worker: `chrome://extensions` → tu extensión → “Service Worker”.
   - Content script: DevTools de la página → Console.

## Publicación en Chrome Web Store
1. Asegúrate de NO incluir `.env`, `.gitignore`, ni archivos de editor. Incluye solo `manifest`, `background/`, `content/`, `popup/`, `options/`, `utils/`, `assets/`.
2. Agrega iconos (16/48/128px) y referencia `icons` en `manifest.json`.
3. Crea capturas y descripción. Añade una política de privacidad (ver `PRIVACY.md`).
4. Empaqueta en un ZIP y súbelo en el Developer Console de Chrome Web Store.

## Notas
- Si `window.ai` está disponible, se usa prioritariamente; si no, se llama a Gemini.
- Puedes ajustar el idioma por defecto en el popup; se persiste en `chrome.storage.sync`.
