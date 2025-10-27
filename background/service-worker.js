import * as pdfjsLib from '../libs/pdfjs/pdf.mjs';
// SmartBrowse Background Service Worker - Professional Refactor
class SmartBrowseBackground {
  constructor() {
    this.config = {
      MAX_PDF_PAGES: 200,
      MAX_PDF_CHARS: 400000,
      MAX_PDF_BYTES: 20 * 1024 * 1024,
      CHUNK_SIZE: 9000,
      MAX_WORDS: 10000,
      REQUEST_DELAY: 600,
      MAX_RETRIES: 3
    };
    
    this.logs = [];
    try {
      if (pdfjsLib?.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('libs/pdfjs/pdf.worker.mjs');
      }
    } catch (e) {
      this.log('warn', 'pdfjs.worker.init.failed', { error: e?.message || String(e) });
    }
    this.init();
  }

  async init() {
    try {
      this.setupMessageListener();
      this.setupInstallHandler();
      this.log('info', 'service.initialized', { version: '1.0.0' });
    } catch (error) {
      this.log('error', 'service.init.failed', { error: error.message });
    }
  }

  // === Permission Management ===
  async ensureHostPermission(url) {
    try {
      const urlObj = new URL(url);
      const origin = `${urlObj.protocol}//${urlObj.host}/*`;

      // Only check; do not request here to avoid user-gesture errors.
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

  // === PDF Processing ===
  async importPdfJs() {
    try {
      // In MV3 service worker, dedicated workers are not available. Use workerless mode.
      if (pdfjsLib?.GlobalWorkerOptions) {
        try { pdfjsLib.GlobalWorkerOptions.workerSrc = undefined; } catch (e) { this.log('warn', 'pdfjs.worker.config', { error: e?.message || String(e) }); }
      }
      this.log('info', 'pdfjs.import.success', { source: 'libs/pdfjs' });
      return pdfjsLib;
    } catch (error) {
      const msg = error?.message || (typeof error === 'string' ? error : JSON.stringify(error));
      this.log('error', 'pdfjs.import.failed', { error: msg });
      throw new Error(`PDF.js initialization failed: ${msg}`);
    }
  }

  async extractPdfText(pdfjsLib, arrayBuffer, limits = {}) {
    const maxPages = limits.maxPages || this.config.MAX_PDF_PAGES;
    const maxChars = limits.maxChars || this.config.MAX_PDF_CHARS;

    try {
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer), disableWorker: true });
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
      const msg = error?.message || (typeof error === 'string' ? error : JSON.stringify(error));
      this.log('error', 'pdf.extraction.failed', { error: msg });
      throw new Error(msg);
    }
  }

  // === Text Processing Utilities ===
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

  // === Gemini AI Service ===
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

    for (const version of apiVersions) {
      for (const modelId of models) {
        for (let attempt = 0; attempt < this.config.MAX_RETRIES; attempt++) {
          try {
            const response = await this.executeApiRequest(version, modelId, apiKey, requestBody);
            return response;
          } catch (error) {
            const shouldRetry = await this.handleApiError(error, attempt);
            if (!shouldRetry) break;
          }
        }
      }
    }

    throw new Error('All API attempts failed. Please check your API key and model configuration.');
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
      throw { status: response.status, message: errorText };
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

  async handleApiError(error, attempt) {
    if (error.status === 404) return false; // Don't retry 404
    
    if (error.status === 429) {
      const waitTime = this.calculateRetryDelay(error, attempt);
      await new Promise(resolve => setTimeout(resolve, waitTime));
      return true;
    }
    
    if (attempt < this.config.MAX_RETRIES - 1) {
      await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
      return true;
    }
    
    return false;
  }

  calculateRetryDelay(error, attempt) {
    try {
      const errorData = JSON.parse(error.message);
      const retryInfo = errorData?.error?.details?.find(d => 
        d['@type']?.includes('RetryInfo')
      );
      
      if (retryInfo?.retryDelay) {
        const seconds = parseInt(retryInfo.retryDelay);
        return Math.max(1000, seconds * 1000);
      }
    } catch (_) {
      // Fall through to default delay
    }
    
    return 2000 * (attempt + 1);
  }

  getModelCandidates(model) {
    const normalized = this.normalizeModel(model);
    return [normalized, normalized === 'gemini-2.0-flash-exp' ? 'gemini-2.5-flash' : 'gemini-2.0-flash-exp'];
  }

  normalizeModel(model) {
    if (!model) return 'gemini-2.0-flash-exp';
    const cleanModel = model.trim().toLowerCase();
    
    if (cleanModel.includes('2.5')) return 'gemini-2.5-flash';
    if (cleanModel.includes('2.0')) return 'gemini-2.0-flash-exp';
    
    return 'gemini-2.0-flash-exp';
  }

  // === Action Handlers ===
  async handlePdfOffscreen(payload) {
    const { url, lang } = payload;
    if (!url) throw new Error('PDF URL is required');
    await this.ensureHostPermission(url);

    // Extract text via offscreen document
    const extract = await this.extractPdfViaOffscreen(url, { maxPages: this.config.MAX_PDF_PAGES, maxChars: this.config.MAX_PDF_CHARS });
    if (!extract?.success) throw new Error(extract?.error || 'PDF extraction failed');
    let extractedText = String(extract.data || '').trim();
    // OCR fallback if not enough text (likely scanned PDF)
    if (!extractedText || extractedText.length < 200) {
      // Ask offscreen to rasterize first N pages
      const ras = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: 'offscreen.pdf.extract', payload: { url, mode: 'rasterize', raster: { maxPages: 5, scale: 1.5 } } }, resolve);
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
      this.log('info', 'pdf.text.truncated', { originalWords: originalWordCount, finalWords: this.config.MAX_WORDS });
    }

    const chunks = this.chunkText(extractedText, this.config.CHUNK_SIZE);
    const partialSummaries = [];
    const settings = await this.getStoredSettings();
    const model = settings.model;
    const apiKey = settings.apiKey;
    const language = lang || settings.language || 'en';
    for (const [i, chunk] of chunks.entries()) {
      if (typeof chunk !== 'string') {
        this.log('error', 'chunk.invalid', { index: i });
        continue;
      }
      const prefix = language && language !== 'en'
        ? `Resume el siguiente fragmento del PDF en ${language}. Mantén los puntos clave, sin redundancias. Fragmento ${i + 1} de ${chunks.length}:\n\n`
        : `Summarize this PDF fragment in concise bullet points. Keep key facts, no redundancy. Fragment ${i + 1} of ${chunks.length}:\n\n`;
      const prompt = `${prefix}${chunk}`;
      const resp = await this.callGeminiAPI(model, apiKey, prompt);
      partialSummaries.push(resp?.text || '');
      await new Promise(r => setTimeout(r, this.config.REQUEST_DELAY));
    }
    const finalPrompt = language && language !== 'en'
      ? `Combina estos resúmenes parciales en uno coherente en ${language}. Evita repeticiones, mantén precisión y claridad.\n\n${partialSummaries.join('\n\n')}`
      : `Combine these partial summaries into one coherent, non-redundant summary with clear bullet points.\n\n${partialSummaries.join('\n\n')}`;
    const final = await this.callGeminiAPI(model, apiKey, finalPrompt);
    return final.text;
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
    const body = { contents: [{ parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 2048 } };
    const start = Date.now();
    const resp = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

  async summarizeChunksOffscreen(chunks, language) {
    const partialSummaries = [];

    for (const [i, chunk] of chunks.entries()) {
      if (typeof chunk !== 'string') {
        this.log('error', 'chunk.invalid', { index: i });
        continue;
      }
      const prompt = language && language !== 'en'
        ? `Resume en ${language} el siguiente contenido en puntos claros:\n\n${chunk}`
        : `Summarize this content into clear bullet points:\n\n${chunk}`;

      const summary = await this.callGeminiAPIOffscreen(prompt);
      partialSummaries.push(`[Part ${i + 1}/${chunks.length}]\n${summary}`);
      
      await new Promise(resolve => setTimeout(resolve, this.config.REQUEST_DELAY));
    }

    const finalPrompt = language && language !== 'en'
      ? `Combina estos resúmenes en uno coherente en ${language}:\n\n${partialSummaries.join('\n\n')}`
      : `Combine these summaries into one coherent summary:\n\n${partialSummaries.join('\n\n')}`;

    const finalSummary = await this.callGeminiAPIOffscreen(finalPrompt);
    return finalSummary.text;
  }

  async callGeminiAPIOffscreen(prompt) {
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'offscreen.gemini', payload: { prompt } }, (resp) => {
        resolve(resp);
      });
    });
  }

  async fetchArrayBuffer(url) {
    try {
      const urlObj = new URL(url);
      const allowedProtocols = new Set(['http:', 'https:']);
      if (!allowedProtocols.has(urlObj.protocol)) {
        throw new Error(`Blocked URL protocol: ${urlObj.protocol}`);
      }

      // Try HEAD first to validate content-type and size without downloading the body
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
      } catch (_) {
        // Some servers may not allow HEAD; continue with GET and validate afterwards
      }

      const response = await fetch(url, { method: 'GET' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      // Validate headers from GET if HEAD was not conclusive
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
      const msg = error?.message || (typeof error === 'string' ? error : JSON.stringify(error));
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
        // Fallback: attempt to create, ignore if already exists
        await chrome.offscreen.createDocument({
          url,
          reasons: ['BLOBS'],
          justification: 'Parse and extract text from PDFs using PDF.js in a DOM context.'
        });
      }
    } catch (e) {
      this.log('warn', 'offscreen.ensure.failed', { error: e?.message || String(e) });
    }
    // Ping to ensure listener is ready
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
        resolve({ success: false, error: e?.message || String(e) || 'Offscreen messaging failed' });
      }
    });
  }

  // === Message Handling ===
  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      this.handleMessage(message, sender, sendResponse);
      return true;
    });
  }

  async handleMessage(message, sender, sendResponse) {
    try {
      // Ensure PDF extraction is routed to offscreen document
      if (message?.action === 'pdf.extractAndSummarize') {
        const result = await this.handlePdfOffscreen(message.payload || {});
        sendResponse({ success: true, data: result });
        return;
      }
      const result = await this.processMessage(message);
      sendResponse({ success: true, data: result });
    } catch (error) {
      const msg = error?.message || (typeof error === 'string' ? error : JSON.stringify(error));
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
      throw new Error('Please configure your Gemini API key in extension settings');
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
      default:
        throw new Error(`Unsupported action: ${action}`);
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
    const result = await this.callGeminiAPI(settings.model, settings.apiKey, 'Respond with "PONG"');
    return { pong: result.text.slice(0, 8), latency: result.latency };
  }

  // === Storage & Configuration ===
  async getStoredSettings() {
    // Read non-sensitive prefs from sync, sensitive apiKey from local with sync fallback
    const syncDefaults = {
      enabled: true,
      model: 'gemini-2.0-flash-exp',
      language: 'en',
      autoSummary: false
    };
    const syncValues = await new Promise((resolve) => {
      try { chrome.storage.sync.get(syncDefaults, resolve); } catch (_) { resolve(syncDefaults); }
    });
    const localValues = await new Promise((resolve) => {
      try { chrome.storage.local.get({ apiKey: '' }, resolve); } catch (_) { resolve({ apiKey: '' }); }
    });
    // Backward compatibility: if no local apiKey, peek sync apiKey once
    let apiKey = localValues.apiKey || '';
    if (!apiKey) {
      try {
        const syncKey = await new Promise((resolve) => chrome.storage.sync.get({ apiKey: '' }, resolve));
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
  try { await chrome.storage.sync.set(syncDefaults); } catch (e) { this.log('warn', 'initializeDefaultSettings.sync.failed', { error: e?.message || String(e) }); }
  try { await chrome.storage.local.set({ apiKey: '' }); } catch (e) { this.log('warn', 'initializeDefaultSettings.local.failed', { error: e?.message || String(e) }); }
  }

  // === Logging System ===
  log(level, event, data = {}) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      data
    };
    
    this.logs.push(entry);
    
    // Keep log size manageable
    if (this.logs.length > 200) {
      this.logs = this.logs.slice(-150);
    }

    // Console logging in development
    if (level === 'error') {
      try { console.error(`[SmartBrowse] ${event}: ${JSON.stringify(data)}`); }
      catch (_) { console.error(`[SmartBrowse] ${event}:`, data); }
    }
  }
}

// Initialize service
new SmartBrowseBackground();