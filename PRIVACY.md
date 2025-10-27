# SmartBrowse - Política de Privacidad

Fecha: 2025-10-26

## Resumen
- SmartBrowse procesa contenido de las páginas que visitas SOLO cuando activas una acción (Resumir, Traducir, Simplificar o Revisar).
- El texto procesado puede enviarse a la API de Gemini de Google para generar respuestas.
- No vendemos ni compartimos tus datos con terceros.

## Datos que procesamos
- **Contenido de la página o del texto seleccionado**: se envía a Gemini únicamente para cumplir tu solicitud.
- **Ajustes locales**: preferencia de idioma, estado de habilitación, modelo y clave API (si la introduces en Opciones) se guardan en `chrome.storage.*` del navegador.

## Almacenamiento y retención
- Los ajustes se almacenan localmente en tu navegador. No enviamos estos ajustes a servidores propios.
- El contenido enviado a Gemini es manejado por los servicios de Google conforme a sus políticas.

## Terceros
- **Google Gemini API**: `https://generativelanguage.googleapis.com/`.
  - Consulta la política y términos del proveedor.

## Control del usuario
- Puedes desactivar SmartBrowse desde `Opciones` o eliminando la extensión.
- Puedes evitar empaquetar la clave **no incluyendo** `.env` en el ZIP. En producción, usa la página de `Opciones` para introducir la clave.

## Contacto
- Para consultas o solicitudes, abre un issue en el repositorio o contacta al autor.
