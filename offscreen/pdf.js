import * as pdfjsLib from '../libs/pdfjs/pdf.mjs';

/*
  Comentarios en español:
  Código que se ejecuta dentro del documento offscreen. Su cometido es:
  - Descargar el PDF (fetch) en un arrayBuffer.
  - Extraer texto con PDF.js (si está disponible texto seleccionable).
  - Rasterizar páginas a imágenes (OffscreenCanvas) para hacer OCR cuando
    el PDF es escaneado o no contiene texto legible.
  Este proceso corre en offscreen para no bloquear el service worker.
*/
try {
  if (pdfjsLib?.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('libs/pdfjs/pdf.worker.mjs');
  }
} catch (error) {
  console.error('Failed to set PDF.js worker source:', error);
}

async function fetchArrayBuffer(url) {
  const resp = await fetch(url, { method: 'GET' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const type = resp.headers.get('content-type') || '';
  if (type && !/^application\/pdf(?:;|$)/i.test(type)) {
    throw new Error(`Unexpected content-type: ${type}`);
  }
  return await resp.arrayBuffer();
}

async function extractPdfText(arrayBuffer, { maxPages = 200, maxChars = 400000 } = {}) {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdfDocument = await loadingTask.promise;
  const totalPages = Math.min(pdfDocument.numPages, maxPages);

  let extractedText = '';
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDocument.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => (typeof item.str === 'string' ? item.str : ''))
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    extractedText += (pageText + '\n\n');
    if (extractedText.length > maxChars) break;
  }
  return extractedText.slice(0, maxChars);
}

async function rasterizePdf(arrayBuffer, { maxPages = 5, scale = 1.5 } = {}) {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdfDocument = await loadingTask.promise;
  const totalPages = Math.min(pdfDocument.numPages, maxPages);
  const images = [];
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDocument.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const canvas = new OffscreenCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const buf = await blob.arrayBuffer();
    const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
    images.push({ page: pageNum, mime: 'image/png', data: b64 });
  }
  return images;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message?.action === 'offscreen.ping') {
      sendResponse({ success: true, data: { ready: true } });
      return;
    }
    if (message?.action !== 'offscreen.pdf.extract') return;
    const { url, requestId, limits } = message.payload || {};
    try {
      const buf = await fetchArrayBuffer(url);
      if (message?.payload?.mode === 'rasterize') {
        const images = await rasterizePdf(buf, message.payload.raster || {});
        sendResponse({ success: true, requestId, data: images });
      } else {
        const text = await extractPdfText(buf, limits);
        sendResponse({ success: true, requestId, data: text });
      }
    } catch (error) {
      const msg = error?.message || String(error);
      sendResponse({ success: false, requestId, error: msg });
    }
  })();
  return true;
});
