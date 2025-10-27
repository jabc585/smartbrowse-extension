// SmartBrowse Background Service Worker (MV3)
console.log('SmartBrowse service worker initialized');

class BackgroundService {
  constructor() {
    this.logs = [];
    this.init();
  }

  async ensureHostPermission(url) {
    try {
      const u = new URL(url);
      const origin = `${u.protocol}//${u.host}/*`;
      const granted = await new Promise((resolve) => chrome.permissions.request({ origins: [origin] }, resolve));
      if (!granted) throw new Error(`Permission denied for ${origin}`);
    } catch (e) {
      this.log('error', 'permissions.request', { url, error: String(e) });
      throw e;
    }
  }

  async fetchArrayBuffer(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Fetch failed ${res.status}`);
      const buf = await res.arrayBuffer();
      return buf;
    } catch (e) {
      this.log('error', 'fetch.arraybuffer', { url, error: String(e) });
      throw e;
    }
  }

  async importPdfJs() {
    const candidates = [
      {
        pdf: chrome.runtime.getURL('libs/pdfjs/pdf.mjs'),
        worker: chrome.runtime.getURL('libs/pdfjs/pdf.worker.mjs'),
        tag: 'libs/pdfjs'
      },
      {
        pdf: chrome.runtime.getURL('node_modules/pdfjs-dist/build/pdf.mjs'),
        worker: chrome.runtime.getURL('node_modules/pdfjs-dist/build/pdf.worker.mjs'),
        tag: 'node_modules/pdfjs-dist'
      }
    ];
    let lastErr;
    for (const c of candidates) {
      try {
        const pdfjsLib = await import(c.pdf);
        if (pdfjsLib?.GlobalWorkerOptions) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = c.worker;
        }
        this.log('info', 'pdfjs.import', { ok: true, source: c.tag });
        return pdfjsLib;
      } catch (e) {
        lastErr = e;
        this.log('warn', 'pdfjs.import', { source: c.tag, error: String(e) });
      }
    }
    this.log('error', 'pdfjs.import', { error: String(lastErr || 'unknown') });
    throw new Error('PDF.js not found. Ensure either libs/pdfjs/*.mjs or node_modules/pdfjs-dist/build/*.mjs exist inside the extension.');
  }

  async extractPdfTextFromBuffer(pdfjsLib, arrayBuffer, limits) {
    const maxPages = limits?.maxPages ?? 200;
    const maxChars = limits?.maxChars ?? 400000;
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const pages = Math.min(pdf.numPages, maxPages);
    let text = '';
    for (let p = 1; p <= pages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageText = tc.items.map((it) => (it.str || '')).join(' ').replace(/\s+/g, ' ').trim();
      text += `\n\n[Page ${p}]\n${pageText}`;
      if (text.length > maxChars) break;
    }
    this.log('info', 'pdf.extract.pages', { pagesExtracted: pages, totalChars: text.length });
    return text.slice(0, maxChars);
  }

  chunkText(text, size = 9000) {
    const chunks = [];
    let i = 0;
    while (i < text.length) {
      chunks.push(text.slice(i, i + size));
      i += size;
    }
    return chunks;
  }

  countWords(text) {
    if (!text) return 0;
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  limitWords(text, maxWords) {
    const words = text.trim().split(/\s+/);
    if (words.length <= maxWords) return text;
    return words.slice(0, maxWords).join(' ');
  }

  async summarizeChunks(apiKey, model, chunks, lang) {
    const partials = [];
    for (let idx = 0; idx < chunks.length; idx++) {
      const part = chunks[idx];
      const prompt = (lang && lang !== 'en')
        ? `Resume en ${lang} el siguiente contenido en puntos claros. Devuelve solo el resumen.\n\n${part}`
        : `Summarize the following content into clear bullet points. Return summary only.\n\n${part}`;
      let attempts = 0;
      while (true) {
        try {
          const sum = await this.callGeminiAPI(model, apiKey, prompt);
          partials.push(`Chunk ${idx + 1}/${chunks.length}:\n${sum}`);
          // pacing para no golpear el RPM
          await new Promise(r => setTimeout(r, 600));
          break;
        } catch (e) {
          attempts++;
          const msg = String(e || '');
          if (attempts >= 4) throw e;
          if (msg.includes('429')) {
            // intentar extraer RetryInfo segundos del mensaje
            let waitMs = 2000;
            try {
              const m = msg.match(/retry\s*in\s*([0-9]+)\.?[0-9]*s/i) || msg.match(/RetryInfo[^]*?"(\d+)s"/i);
              if (m && m[1]) waitMs = Math.max(1000, parseInt(m[1], 10) * 1000);
            } catch(_) {}
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          // backoff genérico
          await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempts-1)));
        }
      }
    }
    const metaPrompt = (lang && lang !== 'en')
      ? `A partir de los resúmenes parciales siguientes, genera un único resumen coherente en ${lang}, con puntos clave y conclusiones. Devuelve solo el resumen.\n\n${partials.join('\n\n')}`
      : `From the following partial summaries, produce one coherent overall summary in English with key points and conclusions. Return summary only.\n\n${partials.join('\n\n')}`;
    return await this.callGeminiAPI(model, apiKey, metaPrompt);
  }

  async handlePdfExtractAndSummarize(apiKey, model, payload) {
    const url = payload?.url;
    const lang = payload?.lang;
    if (!url) throw new Error('Missing PDF URL');
    await this.ensureHostPermission(url);
    const pdfjsLib = await this.importPdfJs();
    const buf = await this.fetchArrayBuffer(url);
    let text = await this.extractPdfTextFromBuffer(pdfjsLib, buf, { maxPages: 200, maxChars: 400000 });
    if (!text || text.trim().length < 100) {
      this.log('error', 'pdf.extract.empty', { url });
      throw new Error('No readable text found in the PDF (it may be scanned images).');
    }
    const originalWords = this.countWords(text);
    const MAX_WORDS = 10000;
    if (originalWords > MAX_WORDS) {
      text = this.limitWords(text, MAX_WORDS);
      this.log('info', 'pdf.words.truncated', { originalWords, usedWords: MAX_WORDS });
    } else {
      this.log('info', 'pdf.words.ok', { words: originalWords });
    }
    const chunks = this.chunkText(text, 9000);
    const summary = await this.summarizeChunks(apiKey, model, chunks, lang);
    return summary;
  }

  init() {
    this.setupMessageListener();
    this.setupInstallHandler();
  }

  setupInstallHandler() {
    chrome.runtime.onInstalled.addListener(() => {
      console.log('SmartBrowse installed successfully');
      this.initializeDefaultSettings();
    });
  }

  async initializeDefaultSettings() {
    const defaults = {
      enabled: true,
      apiKey: '',
      model: 'gemini-2.0-flash-exp',
      language: 'en',
      autoSummary: false
    };
    
    await chrome.storage.sync.set(defaults);
  }

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      this.handleMessage(message, sender, sendResponse);
      return true; // Indica que la respuesta será asíncrona
    });
  }

  async handleMessage(message, sender, sendResponse) {
    try {
      // Health check
      if (message?.action === 'ping') {
        sendResponse({ status: 'healthy', version: '1.0.0' });
        return;
      }

      // Procesar acciones de Gemini AI
      if (message?.action?.startsWith('gemini.')) {
        const result = await this.handleGeminiAction(message.action, message.payload);
        sendResponse({ success: true, data: result });
        return;
      }

      // Flujo de PDFs desde popup
      if (message?.action === 'pdf.extractAndSummarize') {
        const result = await this.handleGeminiAction('pdf.extractAndSummarize', message.payload);
        sendResponse({ success: true, data: result });
        return;
      }

      // Configuración
      if (message?.action === 'getSettings') {
        const settings = await this.getSettings();
        sendResponse({ success: true, data: settings });
        return;
      }

      if (message?.action === 'logs.get') {
        sendResponse({ success: true, data: this.logs });
        return;
      }
      if (message?.action === 'logs.clear') {
        this.logs = [];
        sendResponse({ success: true });
        return;
      }
      sendResponse({ success: false, error: 'Unknown action' });
    } catch (error) {
      console.error('Background message error:', error);
      this.log('error', 'handleMessage', { error: String(error) });
      sendResponse({ 
        success: false, 
        error: error.message || 'Unknown error occurred' 
      });
    }
  }

  async getSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get({
        enabled: true,
        apiKey: '',
        model: 'gemini-2.0-flash-exp',
        language: 'en',
        autoSummary: false
      }, resolve);
    });
  }

  async handleGeminiAction(action, payload) {
    const { apiKey, model } = await this.getSettings();
    
    if (!apiKey) {
      throw new Error('Please configure your Gemini API Key in extension options');
    }

    const actions = {
      'gemini.summarize': () => this.handleSummarize(apiKey, model, payload),
      'gemini.translate': () => this.handleTranslate(apiKey, model, payload),
      'gemini.simplify': () => this.handleSimplify(apiKey, model, payload),
      'gemini.proofread': () => this.handleProofread(apiKey, model, payload),
      'gemini.ping': () => this.handlePing(apiKey, model),
      'pdf.extractAndSummarize': () => this.handlePdfExtractAndSummarize(apiKey, model, payload)
    };

    const handler = actions[action];
    if (!handler) {
      throw new Error(`Unsupported action: ${action}`);
    }

    return await handler();
  }

  async handleSummarize(apiKey, model, payload) {
    let text = payload.text || '';
    if (text.length > 16000) {
      text = text.substring(0, 16000) + '...';
    }

    const prompt = `Please provide a clear and concise summary of the following content. Focus on main points and key insights. Return only the summary text.

Content:
${text}`;

    return await this.callGeminiAPI(model, apiKey, prompt);
  }

  async handleTranslate(apiKey, model, payload) {
    const { text, targetLang = 'en' } = payload;
    const prompt = `Translate the following text to ${targetLang}. Maintain the original meaning, tone, and formatting. Return only the translation.

Text:
${text}`;

    return await this.callGeminiAPI(model, apiKey, prompt);
  }

  async handleSimplify(apiKey, model, payload) {
    const { text } = payload;
    const prompt = `Simplify the following text to make it more accessible while maintaining accuracy and key information. Use clear, straightforward language.

Text:
${text}`;

    return await this.callGeminiAPI(model, apiKey, prompt);
  }

  async handleProofread(apiKey, model, payload) {
    const { text } = payload;
    const prompt = `Proofread and correct the following text. Fix spelling, grammar, punctuation, and improve clarity while preserving the original meaning and style.

Text:
${text}`;

    return await this.callGeminiAPI(model, apiKey, prompt);
  }

  normalizeModel(model) {
    const fallback = 'gemini-2.0-flash-exp';
    if (!model) return fallback;
    const m = model.trim();
    // Keep exact for 2.x user-requested models
    if (/^gemini-2\.0-flash-exp$/i.test(m)) return 'gemini-2.0-flash-exp';
    if (/^gemini-2\.5-flash$/i.test(m)) return 'gemini-2.5-flash';
    return fallback;
  }

  getModelCandidates(model) {
    const norm = this.normalizeModel(model);
    // Strictly the two requested models, priority first user selection
    const ordered = [norm, norm === 'gemini-2.0-flash-exp' ? 'gemini-2.5-flash' : 'gemini-2.0-flash-exp'];
    return Array.from(new Set(ordered));
  }

  async callGeminiAPI(model, apiKey, prompt) {
    const models = this.getModelCandidates(model);
    // Try both API versions; some 2.x models may be on v1beta only
    const apiVersions = ['v1beta', 'v1'];
    
    const requestBody = {
      contents: [{
        parts: [{
          text: prompt
        }]
      }],
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 2048,
      }
    };

    const maxRetries = 3;
    let lastError;

    for (const version of apiVersions) {
      for (const modelId of models) {
        const url = `https://generativelanguage.googleapis.com/${version}/models/${modelId}:generateContent?key=${apiKey}`;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
          try {
            const start = Date.now();
            const response = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(requestBody)
            });
            if (!response.ok) {
              const errorText = await response.text();
              this.log('error', 'gemini.api', { version, modelId, status: response.status, attempt, errorText });
              // 404: probar siguiente modelo/versión
              if (response.status === 404) break;
              // 429: respeta RetryInfo si está presente, luego reintenta
              if (response.status === 429) {
                let waitMs = 2000;
                try {
                  const errObj = JSON.parse(errorText);
                  const details = errObj?.error?.details || [];
                  const retry = details.find(d => d['@type'] && String(d['@type']).includes('RetryInfo'));
                  if (retry?.retryDelay) {
                    const m = String(retry.retryDelay).match(/(\d+)s/);
                    if (m) waitMs = Math.max(1000, parseInt(m[1], 10) * 1000);
                  }
                } catch (_) {}
                await new Promise(r => setTimeout(r, waitMs));
                // Continúa el bucle de reintentos sobre el mismo modelo/versión
                continue;
              }
              throw new Error(`API Error ${response.status}: ${errorText}`);
            }
            const data = await response.json();
            if (!data.candidates || !data.candidates[0]) throw new Error('No response generated from AI');
            const text = data.candidates[0]?.content?.parts?.[0]?.text;
            const latency = Date.now() - start;
            this.log('info', 'gemini.api', { ok: true, version, modelId, attempt, latency });
            if (!text || text.trim().length === 0) throw new Error('Empty response from AI');
            return text.trim();
          } catch (error) {
            lastError = error;
            this.log('warn', 'gemini.api', { version, modelId, attempt, error: String(error) });
            if (attempt < maxRetries - 1 && (String(error).includes('500') || String(error).includes('Network'))) {
              await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
              continue;
            }
            break;
          }
        }
      }
    }

    const hint = 'All model attempts failed (v1beta,v1). Try models: gemini-2.0-flash-exp or gemini-2.5-flash in Options, and ensure Generative Language API is enabled for your key.';
    throw lastError || new Error('Failed to get response from Gemini API. ' + hint);
  }

  async handlePing(apiKey, model) {
    const start = Date.now();
    try {
      const text = await this.callGeminiAPI(model, apiKey, 'Respond with exactly the word PONG.');
      const latency = Date.now() - start;
      return { pong: text.trim().slice(0, 8), latency };
    } catch (e) {
      const latency = Date.now() - start;
      throw new Error(`Ping failed in ${latency}ms: ${e.message || e}`);
    }
  }

  log(level, event, data) {
    const entry = { ts: new Date().toISOString(), level, event, data };
    this.logs.push(entry);
    if (this.logs.length > 200) this.logs.shift();
  }
}

// Inicializar el servicio
new BackgroundService();