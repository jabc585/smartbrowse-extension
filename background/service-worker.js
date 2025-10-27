import { compressString, decompressToString } from '../utils/dom-helpers.js';

// SmartBrowse Background Service Worker - Performance Optimized
class SmartBrowseBackground {
  constructor() {
    this.config = {
      // OPTIMIZACIÓN 1: Reducir páginas PDF de 200 a 50
      MAX_PDF_PAGES: 50,
      MAX_PDF_CHARS: 400000,
      MAX_PDF_BYTES: 20 * 1024 * 1024,
      // OPTIMIZACIÓN 2: Aumentar chunk size para reducir llamadas API
      CHUNK_SIZE: 20000,
      MAX_WORDS: 10000,
      // OPTIMIZACIÓN 3: Reducir delay entre requests
      REQUEST_DELAY: 200,
      MAX_RETRIES: 3,
      // OPTIMIZACIÓN 4: Configuración de caché
      CACHE_MAX_SIZE: 50,
      CACHE_TTL: 3600000, // 1 hora en ms
      // OPTIMIZACIÓN 5: Límite de logs
      MAX_LOGS: 50
    };
    
    this.logs = [];
    // OPTIMIZACIÓN 6: Cache LRU mejorado con timestamps
    this.apiResponseCache = new Map();
    this.cacheTimestamps = new Map();
    this.metrics = { 
      apiCalls: 0, 
      latencies: [],
      cacheHits: 0,
      cacheMisses: 0
    };
    
    // OPTIMIZACIÓN 7: Lazy loading de PDF.js
    this.pdfjsLib = null;
    this.pdfjsLoadPromise = null;
    
    this.init();
  }

  async init() {
    try {
      this.setupMessageListener();
      this.setupInstallHandler();
      await this.loadApiKeyFromStorage();
      this.log('info', 'service.initialized', { version: '1.0.0' });
      
      // OPTIMIZACIÓN 8: Limpiar caché periódicamente
      this.startCacheCleanup();
    } catch (error) {
      this.log('error', 'service.init.failed', { error: error.message });
    }
  }

  // OPTIMIZACIÓN 9: Limpieza automática de caché expirado
  startCacheCleanup() {
    setInterval(() => {
      const now = Date.now();
      for (const [key, timestamp] of this.cacheTimestamps.entries()) {
        if (now - timestamp > this.config.CACHE_TTL) {
          this.apiResponseCache.delete(key);
          this.cacheTimestamps.delete(key);
        }
      }
    }, 300000); // Cada 5 minutos
  }

  async loadApiKeyFromStorage() {
    try {
      const local = await new Promise((resolve) => {
        try { 
          chrome.storage.local.get({ apiKey: '' }, resolve); 
        } catch (e) { 
          resolve({ apiKey: '' }); 
        }
      });
      this.cachedApiKey = (local && typeof local.apiKey === 'string') ? local.apiKey : '';
      
      if (!this.cachedApiKey) {
        try {
          const session = await new Promise((resolve) => 
            chrome.storage.session.get({ apiKey: '' }, resolve)
          );
          this.cachedApiKey = (session && typeof session.apiKey === 'string') ? 
            session.apiKey : this.cachedApiKey;
        } catch (e) {
          console.debug('storage.session unavailable, continuing:', e);
        }
      }
      
      if (!this.cachedApiKey) {
        try {
          const sync = await new Promise((resolve) => 
            chrome.storage.sync.get({ apiKey: '' }, resolve)
          );
          this.cachedApiKey = (sync && typeof sync.apiKey === 'string') ? sync.apiKey : '';
        } catch (e) { 
          console.debug('storage.sync.get failed while loading apiKey fallback:', e); 
        }
      }
      
      this.log('info', 'apikey.loaded', { hasKey: !!this.cachedApiKey });
    } catch (e) {
      this.log('warn', 'apikey.load.failed', { error: e?.message || String(e) });
      this.cachedApiKey = '';
    }
  }

  async ensureHostPermission(url) {
    try {
      const urlObj = new URL(url);
      const origin = `${urlObj.protocol}//${urlObj.host}/*`;

      const has = await new Promise((resolve) =>
        chrome.permissions.contains({ origins: [origin] }, resolve)
      );

      if (has) return true;

      const msg = `Permission required for ${origin}. Please trigger from popup to grant site access.`;
      this.log('error', 'permission.denied', { url, error: msg });
      throw new Error(msg);
    } catch (error) {
      this.log('error', 'permission.denied', { url, error: error.message });
      throw error;
    }
  }

  // OPTIMIZACIÓN 10: Lazy loading de PDF.js
  async importPdfJs() {
    if (this.pdfjsLib) return this.pdfjsLib;
    
    if (this.pdfjsLoadPromise) return this.pdfjsLoadPromise;
    
    this.pdfjsLoadPromise = (async () => {
      try {
        const pdfjs = await import('../libs/pdfjs/pdf.mjs');
        try {
          if (pdfjs?.GlobalWorkerOptions) {
            pdfjs.GlobalWorkerOptions.workerSrc = 
              chrome.runtime.getURL('libs/pdfjs/pdf.worker.mjs');
          }
        } catch (e) {
          this.log('warn', 'pdfjs.worker.config', { error: e?.message || String(e) });
        }
        this.log('info', 'pdfjs.import.success', { source: 'libs/pdfjs (dynamic)' });
        this.pdfjsLib = pdfjs;
        return pdfjs;
      } catch (error) {
        const msg = error?.message || String(error);
        this.log('error', 'pdfjs.import.failed', { error: msg });
        throw new Error(`PDF.js initialization failed: ${msg}`);
      }
    })();
    
    return this.pdfjsLoadPromise;
  }

  async extractPdfText(pdfjsLib, arrayBuffer, limits = {}) {
    const maxPages = limits.maxPages || this.config.MAX_PDF_PAGES;
    const maxChars = limits.maxChars || this.config.MAX_PDF_CHARS;

    try {
      const loadingTask = pdfjsLib.getDocument({ 
        data: new Uint8Array(arrayBuffer), 
        disableWorker: true 
      });
      const pdfDocument = await loadingTask.promise;
      const totalPages = Math.min(pdfDocument.numPages, maxPages);
      
      let extractedText = '';
      
      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        const page = await pdfDocument.getPage(pageNum);
        const textContent = await page.getTextContent();
        
        const pageText = textContent.items
          .map(item => item.str || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        
        extractedText += `\n\n[Page ${pageNum}]\n${pageText}`;
        
        if (extractedText.length > maxChars) break;
      }

      this.log('info', 'pdf.extraction.complete', {
        pagesExtracted: totalPages,
        totalChars: extractedText.length
      });

      return extractedText.slice(0, maxChars);
    } catch (error) {
      const msg = error?.message || String(error);
      this.log('error', 'pdf.extraction.failed', { error: msg });
      throw new Error(msg);
    }
  }

  chunkText(text, chunkSize = this.config.CHUNK_SIZE) {
    const chunks = [];
    for (let i = 0; i < text.length; i += chunkSize) {
      chunks.push(text.slice(i, i + chunkSize));
    }
    return chunks;
  }

  countWords(text) {
    if (!text || typeof text !== 'string') return 0;
    return text.trim().split(/\s+/).filter(word => word.length > 0).length;
  }

  limitWords(text, maxWords = this.config.MAX_WORDS) {
    const words = text.trim().split(/\s+/);
    return words.length <= maxWords ? text : words.slice(0, maxWords).join(' ');
  }

  // OPTIMIZACIÓN 11: Caché mejorado con compresión y TTL
  async callGeminiAPI(model, apiKey, prompt, options = {}) {
    const models = this.getModelCandidates(model);
    const apiVersions = ['v1beta', 'v1'];
    
    const requestBody = {
      contents: [{
        parts: [{ text: prompt }]
      }],
      generationConfig: {
        temperature: options.temperature || 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: options.maxTokens || 2048,
      }
    };

    // OPTIMIZACIÓN: Clave de caché más eficiente
    const cacheKey = `${models[0]}|${prompt.substring(0, 100)}|${JSON.stringify(options)}`;
    
    // Verificar caché con TTL
    if (this.apiResponseCache.has(cacheKey)) {
      const timestamp = this.cacheTimestamps.get(cacheKey);
      if (Date.now() - timestamp < this.config.CACHE_TTL) {
        try {
          const compressed = this.apiResponseCache.get(cacheKey);
          const text = await decompressToString(compressed);
          this.metrics.cacheHits++;
          return { text, latency: 0, cached: true };
        } catch (e) {
          this.apiResponseCache.delete(cacheKey);
          this.cacheTimestamps.delete(cacheKey);
        }
      } else {
        // Caché expirado
        this.apiResponseCache.delete(cacheKey);
        this.cacheTimestamps.delete(cacheKey);
      }
    }
    
    this.metrics.cacheMisses++;

    let lastError = null;
    for (const version of apiVersions) {
      for (const modelId of models) {
        for (let attempt = 0; attempt < this.config.MAX_RETRIES; attempt++) {
          try {
            const response = await this.executeApiRequest(version, modelId, apiKey, requestBody);
            
            // OPTIMIZACIÓN: Guardar en caché con compresión
            try {
              const compressed = await compressString(response.text);
              this.apiResponseCache.set(cacheKey, compressed);
              this.cacheTimestamps.set(cacheKey, Date.now());
              
              // OPTIMIZACIÓN: Mantener tamaño de caché limitado (LRU)
              if (this.apiResponseCache.size > this.config.CACHE_MAX_SIZE) {
                const firstKey = this.apiResponseCache.keys().next().value;
                this.apiResponseCache.delete(firstKey);
                this.cacheTimestamps.delete(firstKey);
              }
            } catch (e) {
              // Ignorar errores de caché
              this.log('warn', 'cache.save.failed', { error: e.message });
            }
            
            this.metrics.apiCalls += 1;
            this.metrics.latencies.push(response.latency || 0);
            return response;
          } catch (error) {
            // remember last error to aid debugging (do not log apiKey)
            lastError = error;
            const shouldRetry = await this.handleApiError(error, attempt);
            if (!shouldRetry) break;
          }
        }
      }
    }

    // Log and throw a more informative error (avoid leaking apiKey)
    try {
      const summary = {
        status: lastError?.status || null,
        message: typeof lastError?.message === 'string' ? lastError.message.slice(0, 1000) : String(lastError || '')
      };
      this.log('error', 'api.all.failed', { model: models[0], summary });
      throw new Error(`All API attempts failed. Last error status=${summary.status} message=${summary.message}`);
    } catch (e) {
      throw new Error('All API attempts failed. Please check your API key and model configuration.');
    }
  }

  async executeApiRequest(version, modelId, apiKey, requestBody) {
    const url = `https://generativelanguage.googleapis.com/${version}/models/${modelId}:generateContent?key=${apiKey}`;
    const startTime = Date.now();
    
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      const errorText = await response.text();
      const retryAfter = response.headers ? response.headers.get('retry-after') : null;
      const err = { status: response.status, message: errorText };
      if (retryAfter) err.retryAfter = retryAfter;
      throw err;
    }

    const data = await response.json();
    
    if (!data.candidates?.[0]?.content?.parts?.[0]?.text) {
      throw new Error('No response generated from AI');
    }

    const result = {
      text: data.candidates[0].content.parts[0].text.trim(),
      latency: Date.now() - startTime
    };

    this.log('info', 'api.request.success', {
      model: modelId,
      version,
      latency: result.latency
    });

    return result;
  }

  // OPTIMIZACIÓN 12: Backoff exponencial mejorado con jitter
  async handleApiError(error, attempt) {
    if (!error) return false;
    if (error.status === 404) return false;

    if (error.retryAfter) {
      let wait = parseInt(error.retryAfter, 10);
      if (isNaN(wait)) wait = Math.min(60, Math.abs(Number(error.retryAfter))) || 2;
      await new Promise(resolve => setTimeout(resolve, wait * 1000));
      return true;
    }

    if (error.status === 429 || attempt < this.config.MAX_RETRIES - 1) {
      // Backoff exponencial con jitter
      const base = 1000 * Math.pow(2, attempt);
      const jitter = Math.floor(Math.random() * 1000);
      const waitTime = Math.min(60000, base + jitter);
      await new Promise(resolve => setTimeout(resolve, waitTime));
      return true;
    }

    return false;
  }

  getModelCandidates(model) {
    const normalized = this.normalizeModel(model);
    return [
      normalized, 
      normalized === 'gemini-2.0-flash-exp' ? 'gemini-2.5-flash' : 'gemini-2.0-flash-exp'
    ];
  }

  normalizeModel(model) {
    if (!model) return 'gemini-2.0-flash-exp';
    const cleanModel = model.trim().toLowerCase();
    
    if (cleanModel.includes('2.5')) return 'gemini-2.5-flash';
    if (cleanModel.includes('2.0')) return 'gemini-2.0-flash-exp';
    
    return 'gemini-2.0-flash-exp';
  }

  async handlePdfOffscreen(payload) {
    const { url, lang } = payload;
    if (!url) throw new Error('PDF URL is required');
    await this.ensureHostPermission(url);

    try {
      const looksLikePdfByExt = typeof url === 'string' && 
        url.trim().toLowerCase().endsWith('.pdf');

      if (!looksLikePdfByExt) {
        try {
          const headResp = await fetch(url, { method: 'HEAD', mode: 'cors' });
          const ct = headResp.headers.get('content-type') || '';
          if (!/pdf/i.test(ct)) {
            throw new Error('not-direct-pdf');
          }
        } catch (headErr) {
          if (!looksLikePdfByExt) {
            throw new Error('not-direct-pdf');
          }
        }
      }
    } catch (e) {
      if (String(e.message || e) === 'not-direct-pdf') {
        throw new Error('The current tab does not look like a direct PDF URL (.pdf). Open the PDF file directly and try again.');
      }
    }

    const extract = await this.extractPdfViaOffscreen(url, { 
      maxPages: this.config.MAX_PDF_PAGES, 
      maxChars: this.config.MAX_PDF_CHARS 
    });
    
    if (!extract?.success) throw new Error(extract?.error || 'PDF extraction failed');
    
    let extractedText = String(extract.data || '').trim();
    
    // OCR fallback si no hay suficiente texto
    if (!extractedText || extractedText.length < 200) {
      const ras = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ 
          action: 'offscreen.pdf.extract', 
          payload: { url, mode: 'rasterize', raster: { maxPages: 5, scale: 1.5 } } 
        }, resolve);
      });
      
      if (!ras?.success) throw new Error(ras?.error || 'Failed to rasterize PDF for OCR');
      
      const images = Array.isArray(ras.data) ? ras.data.slice(0, 5) : [];
      if (!images.length) throw new Error('No images available for OCR');

      const settings = await this.getStoredSettings();
      const language = lang || settings.language || 'en';
      const ocrText = await this.ocrImagesWithGemini(images, language);
      extractedText = String(ocrText || '').trim();
      
      if (!extractedText) throw new Error('OCR could not extract readable text');
    }

    const originalWordCount = this.countWords(extractedText);
    if (originalWordCount > this.config.MAX_WORDS) {
      extractedText = this.limitWords(extractedText);
      this.log('info', 'pdf.text.truncated', { 
        originalWords: originalWordCount, 
        finalWords: this.config.MAX_WORDS 
      });
    }

    const settings = await this.getStoredSettings();
    const apiKey = settings.apiKey;
    const model = this.selectModelForTextLength(extractedText.length, settings.model);
    const language = lang || settings.language || 'en';
    
    // OPTIMIZACIÓN 13: Single-shot para textos pequeños
    const SINGLE_SHOT_CHAR_LIMIT = this.config.CHUNK_SIZE;
    if (extractedText.length > 0 && extractedText.length <= SINGLE_SHOT_CHAR_LIMIT) {
      const singlePrompt = language && language !== 'en'
        ? `Resume el siguiente PDF en ${language}, manteniendo los puntos clave y evitando repeticiones:\n\n${extractedText}`
        : `Summarize the following PDF in concise bullet points, keeping key facts and avoiding repetition:\n\n${extractedText}`;
      
      const singleResp = await this.callGeminiAPI(model, apiKey, singlePrompt);
      if (singleResp?.text) return singleResp.text;
    }

    // OPTIMIZACIÓN 14: Procesamiento paralelo de chunks
    let chunks = this.chunkText(extractedText, this.config.CHUNK_SIZE);
    const partialSummaries = [];

    const handler = async (chunk, i) => {
      if (typeof chunk !== 'string') {
        this.log('error', 'chunk.invalid', { index: i });
        return '';
      }
      
      const prefix = language && language !== 'en'
        ? `Resume el siguiente fragmento del PDF en ${language}. Mantén los puntos clave, sin redundancias. Fragmento ${i + 1} de ${chunks.length}:\n\n`
        : `Summarize this PDF fragment in concise bullet points. Keep key facts, no redundancy. Fragment ${i + 1} of ${chunks.length}:\n\n`;
      
      const prompt = `${prefix}${chunk}`;
      const resp = await this.callGeminiAPI(model, apiKey, prompt);
      return resp?.text || '';
    };

    const partialResults = await this.processChunksConcurrently(chunks, handler, 2);
    for (const r of partialResults) if (r) partialSummaries.push(r);

    // Liberar memoria
    extractedText = null;
    chunks = null;

    const finalPrompt = language && language !== 'en'
      ? `Combina estos resúmenes parciales en uno coherente en ${language}. Evita repeticiones, mantén precisión y claridad.\n\n${partialSummaries.join('\n\n')}`
      : `Combine these partial summaries into one coherent, non-redundant summary with clear bullet points.\n\n${partialSummaries.join('\n\n')}`;

    const final = await this.callGeminiAPI(model, apiKey, finalPrompt);
    return final.text;
  }

  selectModelForTextLength(length, preferredModel) {
    if (!preferredModel) preferredModel = 'gemini-2.0-flash-exp';
    if (length > 150000) return 'gemini-1.5-pro';
    if (length > 60000) return 'gemini-1.5-flash';
    return preferredModel;
  }

  async callGeminiVisionAPI(model, apiKey, prompt, images = []) {
    const version = 'v1beta';
    const url = `https://generativelanguage.googleapis.com/${version}/models/${model}:generateContent?key=${apiKey}`;
    
    const parts = [];
    for (const img of images) {
      if (img?.mime && img?.data) {
        parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
      }
    }
    parts.push({ text: prompt });
    
    const body = { 
      contents: [{ parts }], 
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 } 
    };
    
    const start = Date.now();
    const resp = await fetch(url, { 
      method: 'POST', 
      headers: { 'Content-Type': 'application/json' }, 
      body: JSON.stringify(body) 
    });
    
    if (!resp.ok) {
      const t = await resp.text();
      throw new Error(`Vision HTTP ${resp.status}: ${t}`);
    }
    
    const data = await resp.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return { text: text.trim(), latency: Date.now() - start };
  }

  async ocrImagesWithGemini(images, language = 'en') {
    const settings = await this.getStoredSettings();
    if (!settings.apiKey) throw new Error('API key required for OCR');
    
    const model = settings.model || 'gemini-2.5-flash';
    const prompt = language && language !== 'en'
      ? `Extrae únicamente el texto legible de estas páginas de un PDF escaneado y devuelve el texto plano en ${language}, sin comentarios ni explicación.`
      : `Extract only the readable text from these scanned PDF pages and return plain text in English, with no commentary.`;
    
    const result = await this.callGeminiVisionAPI(model, settings.apiKey, prompt, images);
    return result.text;
  }

  // OPTIMIZACIÓN 15: Procesamiento concurrente con límite
  /* eslint-disable security/detect-object-injection */
  async processChunksConcurrently(chunks, handler, concurrency = 2) {
    const results = new Array(chunks.length);
    let idx = 0;

    const worker = async () => {
      while (idx < chunks.length) {
        const i = idx++;
        try {
          const res = await handler(chunks[i], i);
          results[i] = res;
        } catch (e) {
          this.log('error', 'chunk.processing.failed', { index: i, error: e.message });
          results[i] = null;
        }
        await new Promise(r => setTimeout(r, this.config.REQUEST_DELAY));
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrency, chunks.length) }, 
      () => worker()
    );
    
    await Promise.all(workers);
  /* eslint-enable security/detect-object-injection */
    return results;
  }

  async fetchArrayBuffer(url) {
    try {
      const urlObj = new URL(url);
      const allowedProtocols = new Set(['http:', 'https:']);
      if (!allowedProtocols.has(urlObj.protocol)) {
        throw new Error(`Blocked URL protocol: ${urlObj.protocol}`);
      }

      let contentType = '';
      let contentLength = 0;
      
      try {
        const headResp = await fetch(url, { method: 'HEAD' });
        if (headResp.ok) {
          contentType = headResp.headers.get('content-type') || '';
          contentLength = parseInt(headResp.headers.get('content-length') || '0', 10) || 0;
          
          if (contentLength && contentLength > this.config.MAX_PDF_BYTES) {
            throw new Error(`PDF too large: ${contentLength} bytes`);
          }
          if (contentType && !/^application\/pdf(?:;|$)/i.test(contentType)) {
            throw new Error(`Unexpected content-type: ${contentType}`);
          }
        }
      } catch (e) {
        console.debug('HEAD request failed, will attempt GET:', e);
      }

      const response = await fetch(url, { method: 'GET' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const getType = response.headers.get('content-type') || contentType;
      const getLen = parseInt(response.headers.get('content-length') || `${contentLength}`, 10) || 0;
      
      if (getLen && getLen > this.config.MAX_PDF_BYTES) {
        throw new Error(`PDF too large: ${getLen} bytes`);
      }
      if (getType && !/^application\/pdf(?:;|$)/i.test(getType)) {
        throw new Error(`Unexpected content-type: ${getType}`);
      }

      return await response.arrayBuffer();
    } catch (error) {
      const msg = error?.message || String(error);
      this.log('error', 'fetch.failed', { url, error: msg });
      throw new Error(msg);
    }
  }

  async ensureOffscreen() {
    const url = chrome.runtime.getURL('offscreen/pdf.html');
    try {
      if (chrome.offscreen?.hasDocument) {
        const has = await chrome.offscreen.hasDocument();
        if (!has) {
          await chrome.offscreen.createDocument({
            url,
            reasons: ['BLOBS'],
            justification: 'Parse and extract text from PDFs using PDF.js in a DOM context.'
          });
        }
      } else {
        await chrome.offscreen.createDocument({
          url,
          reasons: ['BLOBS'],
          justification: 'Parse and extract text from PDFs using PDF.js in a DOM context.'
        });
      }
    } catch (e) {
      this.log('warn', 'offscreen.ensure.failed', { error: e?.message || String(e) });
    }
    
    try {
      await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: 'offscreen.ping' }, () => resolve());
      });
    } catch (e) {
      this.log('warn', 'offscreen.ping.failed', { error: e?.message || String(e) });
    }
  }

  async extractPdfViaOffscreen(pdfUrl, limits) {
    await this.ensureOffscreen();
    return await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { action: 'offscreen.pdf.extract', payload: { url: pdfUrl, limits } },
          (resp) => resolve(resp)
        );
      } catch (e) {
        resolve({ 
          success: false, 
          error: e?.message || String(e) || 'Offscreen messaging failed' 
        });
      }
    });
  }

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      try {
        if (message?.type === 'API_KEY_UPDATED') {
          const apiKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : '';
          try {
            chrome.storage.local.set({ apiKey }, () => {
              this.log('info', 'apiKey.updated', { source: 'message', hasKey: !!apiKey });
            });
          } catch (e) {
            this.log('warn', 'apiKey.persist.failed', { error: e?.message || String(e) });
          }
          try {
            this.cachedApiKey = apiKey;
          } catch (e) { 
            console.debug('Failed to set cachedApiKey from message:', e); 
          }
          return;
        }

        this.handleMessage(message, sender, sendResponse);
      } catch (e) {
        this.log('error', 'message.listener.failed', { error: e?.message || String(e) });
      }
      return true;
    });
  }

  async handleMessage(message, sender, sendResponse) {
    try {
      if (message?.action === 'pdf.extractAndSummarize') {
        const result = await this.handlePdfOffscreen(message.payload || {});
        sendResponse({ success: true, data: result });
        return;
      }
      
      const result = await this.processMessage(message);
      sendResponse({ success: true, data: result });
    } catch (error) {
      if (error && error.code === 'MISSING_API_KEY') {
        const msg = error.message || 'Missing API key';
        this.log('warn', 'message.handler.missing_api_key', {
          action: message.action,
          error: msg
        });
        sendResponse({ success: false, errorCode: 'MISSING_API_KEY', error: msg });
        return;
      }

      const msg = error?.message || String(error);
      this.log('error', 'message.handler.failed', {
        action: message.action,
        error: msg
      });
      sendResponse({ success: false, error: msg });
    }
  }

  async processMessage(message) {
    const { action, payload } = message;

    switch (action) {
      case 'ping':
        return { status: 'healthy', version: '1.0.0' };

      case 'getSettings':
        return await this.getStoredSettings();

      case 'logs.get':
        return this.logs;

      case 'logs.clear':
        this.logs = [];
        return { cleared: true };

      case 'metrics.get':
        return { 
          metrics: this.metrics,
          cacheStats: {
            size: this.apiResponseCache.size,
            hitRate: this.metrics.cacheHits / 
              (this.metrics.cacheHits + this.metrics.cacheMisses) || 0
          }
        };

      case 'cache.clear':
        this.apiResponseCache.clear();
        this.cacheTimestamps.clear();
        return { cleared: true };

      case 'cache.stats':
        return { 
          size: this.apiResponseCache.size, 
          max: this.config.CACHE_MAX_SIZE,
          hits: this.metrics.cacheHits,
          misses: this.metrics.cacheMisses
        };

      default:
        if (action.startsWith('gemini.')) {
          const settings = await this.getStoredSettings();
          return await this.handleGeminiAction(action, settings, payload);
        }
        
        throw new Error(`Unknown action: ${action}`);
    }
  }

  async handleGeminiAction(action, settings, payload) {
    if (!settings.apiKey) {
      if (this.cachedApiKey && typeof this.cachedApiKey === 'string') {
        settings.apiKey = this.cachedApiKey;
      }
    }

    if (!settings.apiKey) {
      const err = new Error('Please configure your Gemini API key in extension settings');
      err.code = 'MISSING_API_KEY';
      throw err;
    }

    switch (action) {
      case 'gemini.summarize':
        return await this.handleSummarize(settings, payload);
      case 'gemini.translate':
        return await this.handleTranslate(settings, payload);
      case 'gemini.simplify':
        return await this.handleSimplify(settings, payload);
      case 'gemini.proofread':
        return await this.handleProofread(settings, payload);
      case 'gemini.ping':
        return await this.handleApiPing(settings);
      case 'gemini.diagnostic':
        return await this.handleApiDiagnostic(settings);
      default:
        throw new Error(`Unsupported action: ${action}`);
    }
  }

  // Lightweight diagnostic that performs a minimal API call to validate apiKey/model/endpoint
  async handleApiDiagnostic(settings) {
    const apiKey = settings.apiKey;
    const model = settings.model || 'gemini-2.0-flash-exp';
    const probePrompt = 'Ping check. Respond with OK.';
    try {
      const start = Date.now();
      // Call the API once without retries (use executeApiRequest directly)
      const version = 'v1beta';
      try {
        const resp = await this.executeApiRequest(version, this.normalizeModel(model), apiKey, {
          contents: [{ parts: [{ text: probePrompt }] }],
          generationConfig: { temperature: 0.0, maxOutputTokens: 8 }
        });
        const latency = Date.now() - start;
        return { ok: true, latency, text: (resp?.text || '').slice(0, 200) };
      } catch (err) {
        const status = err?.status || null;
        const msg = typeof err?.message === 'string' ? err.message : String(err || '');
        return { ok: false, status, message: msg.slice ? msg.slice(0, 1000) : msg };
      }
    } catch (e) {
      const msg = e?.message || String(e);
      return { ok: false, status: null, message: msg.slice ? msg.slice(0, 1000) : msg };
    }
  }

  async handleSummarize(settings, payload) {
    const { text } = payload;
    const truncatedText = text.length > 16000 ? text.substring(0, 16000) + '...' : text;
    
    const prompt = `Provide a clear, concise summary focusing on main points:\n\n${truncatedText}`;
    const result = await this.callGeminiAPI(settings.model, settings.apiKey, prompt);
    return result.text;
  }

  async handleTranslate(settings, payload) {
    const { text, targetLang = 'en' } = payload;
    const prompt = `Translate to ${targetLang}, maintaining meaning and tone:\n\n${text}`;
    const result = await this.callGeminiAPI(settings.model, settings.apiKey, prompt);
    return result.text;
  }

  async handleSimplify(settings, payload) {
    const { text } = payload;
    const prompt = `Simplify this text for better accessibility:\n\n${text}`;
    const result = await this.callGeminiAPI(settings.model, settings.apiKey, prompt);
    return result.text;
  }

  async handleProofread(settings, payload) {
    const { text } = payload;
    const prompt = `Proofread and correct this text:\n\n${text}`;
    const result = await this.callGeminiAPI(settings.model, settings.apiKey, prompt);
    return result.text;
  }

  async handleApiPing(settings) {
    const result = await this.callGeminiAPI(
      settings.model, 
      settings.apiKey, 
      'Respond with "PONG"'
    );
    return { pong: result.text.slice(0, 8), latency: result.latency };
  }

  async getStoredSettings() {
    if (this.cachedApiKey && typeof this.cachedApiKey === 'string' && this.cachedApiKey.length > 0) {
      const syncDefaults = {
        enabled: true,
        model: 'gemini-2.0-flash-exp',
        language: 'en',
        autoSummary: false
      };
      const syncValues = await new Promise((resolve) => {
        try { 
          chrome.storage.sync.get(syncDefaults, resolve); 
        } catch (_) { 
          resolve(syncDefaults); 
        }
      });
      return { ...syncValues, apiKey: this.cachedApiKey };
    }

    const syncDefaults = {
      enabled: true,
      model: 'gemini-2.0-flash-exp',
      language: 'en',
      autoSummary: false
    };
    const syncValues = await new Promise((resolve) => {
      try { 
        chrome.storage.sync.get(syncDefaults, resolve); 
      } catch (_) { 
        resolve(syncDefaults); 
      }
    });

    let apiKey = '';
    try {
      const localValues = await new Promise((resolve) => 
        chrome.storage.local.get({ apiKey: '' }, resolve)
      );
      apiKey = localValues.apiKey || '';
    } catch (e) {
      this.log('warn', 'getStoredSettings.localKey.failed', { error: e?.message || String(e) });
    }

    if (!apiKey) {
      try {
        const sessionKey = await new Promise((resolve) => 
          chrome.storage.session.get({ apiKey: '' }, resolve)
        );
        apiKey = sessionKey.apiKey || apiKey;
      } catch (e) {
        // storage.session may not be available
      }
    }

    if (!apiKey) {
      try {
        const syncKey = await new Promise((resolve) => 
          chrome.storage.sync.get({ apiKey: '' }, resolve)
        );
        apiKey = syncKey.apiKey || '';
      } catch (e) {
        this.log('warn', 'getStoredSettings.syncKey.failed', { error: e?.message || String(e) });
      }
    }

    return { ...syncValues, apiKey };
  }

  setupInstallHandler() {
    chrome.runtime.onInstalled.addListener(() => {
      this.initializeDefaultSettings();
      this.log('info', 'extension.installed');
    });
  }

  async initializeDefaultSettings() {
    const syncDefaults = {
      enabled: true,
      model: 'gemini-2.0-flash-exp',
      language: 'en',
      autoSummary: false
    };
    try { 
      await chrome.storage.sync.set(syncDefaults); 
    } catch (e) { 
      this.log('warn', 'initializeDefaultSettings.sync.failed', { 
        error: e?.message || String(e) 
      }); 
    }
    try { 
      await chrome.storage.local.set({ apiKey: '' }); 
    } catch (e) { 
      this.log('warn', 'initializeDefaultSettings.local.failed', { 
        error: e?.message || String(e) 
      }); 
    }
  }

  // OPTIMIZACIÓN 16: Logging con límite de tamaño
  log(level, event, data = {}) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      data
    };
    
    this.logs.push(entry);
    
    // Mantener solo las últimas MAX_LOGS entradas
    if (this.logs.length > this.config.MAX_LOGS) {
      this.logs = this.logs.slice(-this.config.MAX_LOGS);
    }

    if (level === 'error') {
      try { 
        console.error(`[SmartBrowse] ${event}: ${JSON.stringify(data)}`); 
      } catch (_) { 
        console.error(`[SmartBrowse] ${event}:`, data); 
      }
    }
  }
}

// Initialize service
new SmartBrowseBackground();