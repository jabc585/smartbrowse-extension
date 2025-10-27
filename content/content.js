/**
 * SmartBrowse Content Script
 * Proporciona funcionalidades de IA en páginas web
 */
class SmartBrowseContent {
  constructor() {
    this.isEnabled = true;
    this.settings = {};
    this.lastSelection = '';
    this.init();
  }

  async maybeSuggestAutoSummary() {
    if (!this.settings?.autoSummary) return;
    const content = this.extractPageContent();
    if (!content || content.length < 3000) return;
    if (this._autoSuggestShown) return;
    this._autoSuggestShown = true;

    const rect = this.floatingBtn.getBoundingClientRect();
    const tip = document.createElement('div');
    tip.className = 'smartbrowse-suggestion';
    tip.setAttribute('role', 'dialog');
    tip.setAttribute('aria-modal', 'false');
    tip.innerHTML = `
      <div class="suggestion-content">
        <div class="suggestion-text">Long article detected. Summarize now?</div>
        <div class="suggestion-actions">
          <button class="suggestion-ok" aria-label="Summarize now">Summarize</button>
          <button class="suggestion-dismiss" aria-label="Dismiss">Dismiss</button>
        </div>
      </div>
    `;
    tip.style.top = `${rect.bottom + 8}px`;
    tip.style.right = `${window.innerWidth - rect.right}px`;
    document.body.appendChild(tip);

    tip.querySelector('.suggestion-ok').addEventListener('click', async (e) => {
      e.stopPropagation();
      tip.remove();
      await this.summarizeContent(content);
    });
    tip.querySelector('.suggestion-dismiss').addEventListener('click', (e) => {
      e.stopPropagation();
      tip.remove();
    });

    document.addEventListener('click', function onDocClick() {
      tip.remove();
      document.removeEventListener('click', onDocClick, true);
    }, true);
  }

  async init() {
    await this.loadSettings();
    this.injectUI();
    this.setupEventListeners();
    this.setupMessageListener();
    try { this.maybeSuggestAutoSummary(); } catch (_) {}
    this.setupNavigationObserver();
  }

  async loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get({
        enabled: true,
        language: 'en',
        autoSummary: false
      }, (settings) => {
        this.settings = settings;
        this.isEnabled = settings.enabled;
        resolve();
      });
    });
  }

  injectUI() {
    // Solo inyectar si está habilitado
    if (!this.isEnabled) return;

    this.injectFloatingButton();
    this.injectStyles();
  }

  injectFloatingButton() {
    // Crear botón flotante minimalista
    this.floatingBtn = document.createElement('div');
    this.floatingBtn.className = 'smartbrowse-floating-btn';
    this.floatingBtn.innerHTML = '🤖';
    this.floatingBtn.title = 'SmartBrowse AI Assistant';
    this.floatingBtn.setAttribute('role', 'button');
    this.floatingBtn.setAttribute('aria-label', 'Open SmartBrowse tools');
    this.floatingBtn.setAttribute('tabindex', '0');
    
    document.body.appendChild(this.floatingBtn);
    this.floatingBtn.style.display = 'none';

    // Event listeners para el botón flotante
    this.floatingBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleToolbar();
    });

    this.floatingBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.toggleToolbar();
      }
    });

    // Ocultar toolbar al hacer clic fuera
    document.addEventListener('click', () => {
      this.hideToolbar();
    });

    // Mostrar al seleccionar texto
    document.addEventListener('selectionchange', () => {
      const text = this.getSelectedText();
      if (text && text.length > 0) this.showFloatingTemporarily();
    });

    // Hotspot en esquina superior derecha
    document.addEventListener('mousemove', (e) => {
      const margin = 32;
      if (e.clientX > window.innerWidth - margin && e.clientY < margin * 2) {
        this.showFloatingTemporarily();
      }
    });
  }

  injectStyles() {
    // Los estilos se inyectan desde styles.css
  }

  toggleToolbar() {
    const existingToolbar = document.querySelector('.smartbrowse-toolbar');
    
    if (existingToolbar) {
      existingToolbar.remove();
    } else {
      this.showToolbar();
    }
    this.showFloatingTemporarily();
  }

  showToolbar() {
    const toolbar = document.createElement('div');
    toolbar.className = 'smartbrowse-toolbar';
    toolbar.setAttribute('role', 'region');
    toolbar.setAttribute('aria-label', 'SmartBrowse toolbar');
    const isPdf = /\.pdf($|\?)/i.test(location.href);
    toolbar.innerHTML = `
      <div class="smartbrowse-toolbar-content">
        <div class="toolbar-header">
          <span>SmartBrowse</span>
          <button class="close-btn" aria-label="Close toolbar">×</button>
        </div>
        <div class="toolbar-actions">
          <button class="action-btn" data-action="summarize" aria-label="Summarize">
            <span>📄</span>
            Summarize
          </button>
          <button class="action-btn" data-action="translate" aria-label="Translate">
            <span>🌐</span>
            Translate
          </button>
          <button class="action-btn" data-action="simplify" aria-label="Simplify">
            <span>✨</span>
            Simplify
          </button>
          <button class="action-btn" data-action="proofread" aria-label="Proofread">
            <span>🔍</span>
            Proofread
          </button>
          ${isPdf ? `
          <button class="action-btn" data-action="pdf-full" aria-label="Summarize full PDF">
            <span>🧩</span>
            Summarize full PDF (beta)
          </button>` : ''}
        </div>
      </div>
    `;

    // Posicionar cerca del botón flotante
    const rect = this.floatingBtn.getBoundingClientRect();
    toolbar.style.top = `${rect.bottom + 5}px`;
    toolbar.style.right = `${window.innerWidth - rect.right}px`;

    document.body.appendChild(toolbar);

    // Event listeners
    toolbar.querySelector('.close-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toolbar.remove();
    });

    toolbar.querySelectorAll('.action-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleToolbarAction(btn.dataset.action);
      });
    });

    // Prevenir que los clics en el toolbar lo cierren
    toolbar.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }

  hideToolbar() {
    const toolbar = document.querySelector('.smartbrowse-toolbar');
    if (toolbar) {
      toolbar.remove();
    }
  }

  showFloatingTemporarily() {
    this.floatingBtn.style.display = 'flex';
    clearTimeout(this._hideBtnT);
    this._hideBtnT = setTimeout(() => {
      const open = document.querySelector('.smartbrowse-toolbar');
      if (!open) this.floatingBtn.style.display = 'none';
    }, 3000);
  }

  handleToolbarAction(action) {
    const selectedText = this.getSelectedText();
    const pageContent = this.extractPageContent();
    const isPdf = /\.pdf($|\?)/i.test(location.href);

    switch (action) {
      case 'summarize':
        if (isPdf && !selectedText) {
          this.summarizeFullPdf();
        } else if (selectedText || pageContent) {
          this.summarizeContent(selectedText || pageContent);
        } else {
          this.showNotification('No content found. Select text or use PDF summarization.', 'warning');
        }
        break;
      case 'translate':
        if (isPdf && !selectedText) {
          this.summarizeFullPdf();
        } else if (selectedText || pageContent) {
          this.translateContent(selectedText || pageContent);
        } else {
          this.showNotification('No content found to translate. Select some text.', 'warning');
        }
        break;
      case 'simplify':
        if (isPdf && !selectedText) {
          this.summarizeFullPdf();
        } else if (selectedText || pageContent) {
          this.simplifyContent(selectedText || pageContent);
        } else {
          this.showNotification('No content found to simplify. Select some text.', 'warning');
        }
        break;
      case 'proofread':
        if (isPdf && !selectedText) {
          this.summarizeFullPdf();
        } else if (selectedText || pageContent) {
          this.proofreadContent(selectedText || pageContent);
        } else {
          this.showNotification('No content found to proofread. Select some text.', 'warning');
        }
        break;
      case 'pdf-full':
        this.summarizeFullPdf();
        break;
    }

    this.hideToolbar();
  }

  setupEventListeners() {
    // Capturar selección de texto
    document.addEventListener('selectionchange', () => {
      this.lastSelection = this.getSelectedText();
    });

    // Atajos de teclado
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && e.key === 'S') {
        e.preventDefault();
        this.summarizeContent(this.extractPageContent());
      }
    });
  }

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      this.handleBackgroundMessage(message, sendResponse);
      return true; // Respuesta asíncrona
    });
  }

  async handleBackgroundMessage(message, sendResponse) {
    try {
      switch (message.action) {
        case 'summarizePage':
          await this.summarizeContent(this.extractPageContent());
          sendResponse({ success: true });
          break;
        case 'translatePage':
          await this.translateContent(this.extractPageContent(), message.targetLang || message.target);
          sendResponse({ success: true });
          break;
        case 'simplifyContent':
          await this.simplifyContent(this.extractPageContent());
          sendResponse({ success: true });
          break;
        default:
          sendResponse({ success: false, error: 'Unknown action' });
      }
    } catch (error) {
      sendResponse({ success: false, error: error.message });
    }
  }

  setupNavigationObserver() {
    const observer = new MutationObserver(() => {
      if (document.readyState === 'complete') {
        this.maybeSuggestAutoSummary();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    this._navObserver = observer;
  }

  getSelectedText() {
    return window.getSelection().toString().trim();
  }

  extractPageContent() {
    // Estrategias para extraer contenido principal
    const selectors = [
      'article',
      'main',
      '[role="main"]',
      '.main-content',
      '.content',
      '.post-content',
      '.entry-content'
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) {
        return this.cleanText(element.innerText);
      }
    }

    // Fallback: body sin scripts y estilos
    return this.cleanText(document.body.innerText);
  }

  cleanText(text) {
    return text
      .replace(/\s+/g, ' ')
      .replace(/[\r\n]+/g, '\n')
      .trim()
      .substring(0, 15000); // Límite de caracteres
  }

  async summarizeContent(content) {
    if (!content) {
      this.showNotification('No content available to summarize', 'error');
      return;
    }

    this.showLoading('Generating summary...');
    
    try {
      const response = await chrome.runtime.sendMessage({
        action: 'gemini.summarize',
        payload: { text: content }
      });

      if (response.success) {
        this.showResultOverlay('Summary', response.data);
      } else {
        throw new Error(response.error);
      }
    } catch (error) {
      this.showNotification(`Summary failed: ${error.message}`, 'error');
    } finally {
      this.hideLoading();
    }
  }

  async translateContent(content, targetLang = this.settings.language) {
    if (!content) {
      this.showNotification('No content available to translate', 'error');
      return;
    }

    this.showLoading('Translating...');
    
    try {
      const response = await chrome.runtime.sendMessage({
        action: 'gemini.translate',
        payload: { text: content, targetLang }
      });

      if (response.success) {
        this.showResultOverlay('Translation', response.data);
      } else {
        throw new Error(response.error);
      }
    } catch (error) {
      this.showNotification(`Translation failed: ${error.message}`, 'error');
    } finally {
      this.hideLoading();
    }
  }

  async simplifyContent(content) {
    if (!content) {
      this.showNotification('No content available to simplify', 'error');
      return;
    }

    this.showLoading('Simplifying content...');
    
    try {
      const response = await chrome.runtime.sendMessage({
        action: 'gemini.simplify',
        payload: { text: content }
      });

      if (response.success) {
        this.showResultOverlay('Simplified Content', response.data);
      } else {
        throw new Error(response.error);
      }
    } catch (error) {
      this.showNotification(`Simplification failed: ${error.message}`, 'error');
    } finally {
      this.hideLoading();
    }
  }

  async proofreadContent(content) {
    if (!content) {
      this.showNotification('No content available to proofread', 'error');
      return;
    }

    this.showLoading('Proofreading...');
    
    try {
      const response = await chrome.runtime.sendMessage({
        action: 'gemini.proofread',
        payload: { text: content }
      });

      if (response.success) {
        this.showResultOverlay('Proofread Result', response.data);
      } else {
        throw new Error(response.error);
      }
    } catch (error) {
      this.showNotification(`Proofreading failed: ${error.message}`, 'error');
    } finally {
      this.hideLoading();
    }
  }

  showLoading(message = 'Processing...') {
    this.hideLoading();
    
    const loading = document.createElement('div');
    loading.className = 'smartbrowse-loading';
    loading.innerHTML = `
      <div class="loading-content">
        <div class="spinner"></div>
        <p>${message}</p>
      </div>
    `;
    
    document.body.appendChild(loading);
    this.loadingElement = loading;
  }

  hideLoading() {
    if (this.loadingElement) {
      this.loadingElement.remove();
      this.loadingElement = null;
    }
  }

  showResultOverlay(title, content) {
    this.hideResultOverlay();
    
    const overlay = document.createElement('div');
    overlay.className = 'smartbrowse-result-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="result-content">
        <div class="result-header">
          <h3>${title}</h3>
          <button class="close-btn" aria-label="Close dialog">×</button>
        </div>
        <div class="result-body">${content}</div>
        <div class="result-footer">
          <button class="copy-btn" aria-label="Copy to clipboard">Copy</button>
          <button class="close-main-btn" aria-label="Close">Close</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this.resultOverlay = overlay;

    // Event listeners
    overlay.querySelector('.close-btn').addEventListener('click', () => {
      this.hideResultOverlay();
    });

    overlay.querySelector('.close-main-btn').addEventListener('click', () => {
      this.hideResultOverlay();
    });

    overlay.querySelector('.copy-btn').addEventListener('click', () => {
      this.copyToClipboard(content);
    });

    // Cerrar al hacer clic fuera
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        this.hideResultOverlay();
      }
    });
  }

  hideResultOverlay() {
    if (this.resultOverlay) {
      this.resultOverlay.remove();
      this.resultOverlay = null;
    }
  }

  showNotification(message, type = 'info') {
    const notification = document.createElement('div');
    notification.className = `smartbrowse-notification ${type}`;
    notification.textContent = message;
    notification.setAttribute('role', 'status');
    notification.setAttribute('aria-live', 'polite');
    
    document.body.appendChild(notification);

    setTimeout(() => {
      notification.remove();
    }, 3000);
  }

  copyToClipboard(text) {
    navigator.clipboard.writeText(text).then(() => {
      this.showNotification('Copied to clipboard!', 'success');
    }).catch(() => {
      this.showNotification('Failed to copy', 'error');
    });
  }

  async summarizeFullPdf() {
    try {
      this.showLoading('Extracting and summarizing PDF...');
      const lang = await new Promise((resolve) => {
        try { chrome.storage.sync.get({ language: 'en' }, (res) => resolve(res.language || 'en')); }
        catch (_) { resolve('en'); }
      });
      const res = await new Promise((resolve) => chrome.runtime.sendMessage({
        action: 'pdf.extractAndSummarize',
        payload: { url: location.href, lang }
      }, resolve));
      if (res?.success) {
        this.showResultOverlay('PDF Summary', res.data);
      } else {
        throw new Error(res?.error || 'Failed to summarize PDF');
      }
    } catch (e) {
      this.showNotification(String(e?.message || e), 'error');
    } finally {
      this.hideLoading();
    }
  }
}

// Inicializar cuando el DOM esté listo
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => new SmartBrowseContent());
} else {
  new SmartBrowseContent();
}