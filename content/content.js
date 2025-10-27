/**
 * SmartBrowse Content Script
 * Comentarios en español:
 * Este archivo se ejecuta dentro de la página (content script). Sus
 * responsabilidades principales son:
 * - Detectar selección de texto y mostrar el botón flotante y la toolbar.
 * - Extraer el contenido principal de la página para enviarlo al Service Worker.
 * - Gestionar la interfaz en página (mostrar overlays con resultados).
 * - Escuchar mensajes del Service Worker (por ejemplo, para mostrar resultados).
 *
 * Notas de seguridad/UX: preferimos limitar el tamaño del texto extraído y
 * evitar inyectar HTML sin sanitizar (uso de textContent o creación DOM).
 */
class SmartBrowseContent {
    constructor() {
        this.config = {
            // Limit the amount of extracted page text to avoid huge payloads
            MAX_CONTENT_LENGTH: 12000,
            AUTO_SUGGEST_THRESHOLD: 3000,
            FLOATING_BTN_TIMEOUT: 3000,
            HOTSPOT_MARGIN: 32
        };
        
        this.state = {
            isEnabled: true,
            settings: {},
            lastSelection: '',
            isProcessing: false,
            floatingBtnVisible: false
        };
        
        this.elements = {};
        this.init();
    }

    async init() {
        try {
            // Defensive: only initialize on real pages (http/https). Content scripts
            // are usually injected by manifest matches, but check to avoid internal pages.
            if (!/^https?:$/.test(location.protocol)) return;

            await this.loadSettings();
            this.setupCoreSystems();
            this.log('info', 'content.initialized');
        } catch (error) {
            this.log('error', 'content.init.failed', { error: error.message });
        }
    }

    async loadSettings() {
        return new Promise((resolve) => {
            chrome.storage.sync.get({
                enabled: true,
                language: 'en',
                autoSummary: false,
                apiKey: '',
                model: 'gemini-2.0-flash-exp'
            }, (settings) => {
                this.state.settings = settings;
                this.state.isEnabled = settings.enabled;
                resolve();
            });
        });
    }

    setupCoreSystems() {
        if (!this.state.isEnabled) return;
        
        this.injectStyles();
        this.setupEventListeners();
        this.setupMessageListener();
        this.injectFloatingButton();
        this.setupNavigationObserver();
        this.maybeSuggestAutoSummary();
    }

    // === UI Management ===
    // Comentario (es): inyecta el botón flotante en la página.
    // Se separa la creación del elemento y los manejadores para mantener
    // el código modular y accesible.
    injectFloatingButton() {
        this.elements.floatingBtn = document.createElement('div');
        this.elements.floatingBtn.className = 'smartbrowse-floating-btn';
        this.elements.floatingBtn.textContent = '';
        this.elements.floatingBtn.title = 'SmartBrowse AI Assistant';
        this.elements.floatingBtn.setAttribute('role', 'button');
        this.elements.floatingBtn.setAttribute('aria-label', 'Open SmartBrowse tools');
        this.elements.floatingBtn.setAttribute('tabindex', '0');
        
        document.body.appendChild(this.elements.floatingBtn);
        this.elements.floatingBtn.style.display = 'none';

        this.attachFloatingButtonEvents();
    }

    attachFloatingButtonEvents() {
        // Comentario (es): eventos asociados al botón flotante (click,
        // accesibilidad por teclado, y comportamiento global para cerrar la toolbar).
        this.elements.floatingBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleToolbar();
        });

        // Keyboard accessibility
        this.elements.floatingBtn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.toggleToolbar();
            }
        });

        // Global click to hide toolbar
        document.addEventListener('click', () => {
            this.hideToolbar();
        });
    }

    toggleToolbar() {
        const existingToolbar = document.querySelector('.smartbrowse-toolbar');
        
        if (existingToolbar) {
            existingToolbar.remove();
        } else {
            this.showToolbar();
        }
        this.showFloatingButton();
    }

    showToolbar() {
        const toolbar = this.createToolbarElement();
        document.body.appendChild(toolbar);
        this.attachToolbarEvents(toolbar);
        this.positionToolbar(toolbar);
    }

    createToolbarElement() {
        const toolbar = document.createElement('div');
        toolbar.className = 'smartbrowse-toolbar';
        toolbar.setAttribute('role', 'region');
        toolbar.setAttribute('aria-label', 'SmartBrowse toolbar');
        
        // Create toolbar structure using DOM APIs
        const toolbarContent = document.createElement('div');
        toolbarContent.className = 'smartbrowse-toolbar-content';

        // Create header
        const header = document.createElement('div');
        header.className = 'toolbar-header';

        const titleSpan = document.createElement('span');
        titleSpan.textContent = 'SmartBrowse';

        const closeBtn = document.createElement('button');
        closeBtn.className = 'close-btn';
        closeBtn.setAttribute('aria-label', 'Close toolbar');
        closeBtn.textContent = '×';

        header.appendChild(titleSpan);
        header.appendChild(closeBtn);

        // Create actions container
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'toolbar-actions';

        const summarizeBtn = document.createElement('button');
        summarizeBtn.className = 'action-btn';
        summarizeBtn.setAttribute('data-action', 'summarize');
        summarizeBtn.setAttribute('aria-label', 'Summarize');
        summarizeBtn.textContent = 'Summarize';

        // Add PDF button if needed
        if (this.isPdfDocument()) {
            const pdfButton = document.createElement('button');
            pdfButton.className = 'action-btn';
            pdfButton.setAttribute('data-action', 'pdf-full');
            pdfButton.setAttribute('aria-label', 'Summarize full PDF');
            pdfButton.textContent = 'Summarize full PDF';
            actionsDiv.appendChild(pdfButton);
        }

        // Add remaining action buttons
        const translateBtn = document.createElement('button');
        translateBtn.className = 'action-btn';
        translateBtn.setAttribute('data-action', 'translate');
        translateBtn.setAttribute('aria-label', 'Translate');
        translateBtn.textContent = 'Translate';
        actionsDiv.appendChild(translateBtn);

        const simplifyBtn = document.createElement('button');
        simplifyBtn.className = 'action-btn';
        simplifyBtn.setAttribute('data-action', 'simplify');
        simplifyBtn.setAttribute('aria-label', 'Simplify');
        simplifyBtn.textContent = 'Simplify';
        actionsDiv.appendChild(simplifyBtn);

        const proofreadBtn = document.createElement('button');
        proofreadBtn.className = 'action-btn';
        proofreadBtn.setAttribute('data-action', 'proofread');
        proofreadBtn.setAttribute('aria-label', 'Proofread');
        proofreadBtn.textContent = 'Proofread';
        actionsDiv.appendChild(proofreadBtn);

        // Add everything to the toolbar
        toolbarContent.appendChild(header);
        toolbarContent.appendChild(actionsDiv);
        toolbar.appendChild(toolbarContent);

        return toolbar;
    }

    attachToolbarEvents(toolbar) {
        // Close button
        toolbar.querySelector('.close-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            toolbar.remove();
        });

        // Action buttons
        toolbar.querySelectorAll('.action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.handleToolbarAction(btn.dataset.action);
            });
        });

        // Prevent toolbar clicks from closing it
        toolbar.addEventListener('click', (e) => {
            e.stopPropagation();
        });
    }

    positionToolbar(toolbar) {
        const rect = this.elements.floatingBtn.getBoundingClientRect();
        toolbar.style.top = `${rect.bottom + 5}px`;
        toolbar.style.right = `${window.innerWidth - rect.right}px`;
    }

    hideToolbar() {
        const toolbar = document.querySelector('.smartbrowse-toolbar');
        if (toolbar) toolbar.remove();
    }

    showFloatingButton() {
        this.elements.floatingBtn.style.display = 'flex';
        this.state.floatingBtnVisible = true;
        
        clearTimeout(this.hideBtnTimeout);
        this.hideBtnTimeout = setTimeout(() => {
            const toolbarOpen = document.querySelector('.smartbrowse-toolbar');
            if (!toolbarOpen) {
                this.elements.floatingBtn.style.display = 'none';
                this.state.floatingBtnVisible = false;
            }
        }, this.config.FLOATING_BTN_TIMEOUT);
    }

    // === Event Handling ===
    setupEventListeners() {
        // Text selection detection (debounced)
        const selectionHandler = () => {
            const selectedText = this.getSelectedText();
            if (selectedText) {
                this.state.lastSelection = selectedText;
                this.showFloatingButton();
            }
        };
        document.addEventListener('selectionchange', this.debounce(selectionHandler, 150));

        // Hotspot detection (top-right corner) (debounced)
        const hotspotHandler = (e) => {
            if (e.clientX > window.innerWidth - this.config.HOTSPOT_MARGIN && 
                e.clientY < this.config.HOTSPOT_MARGIN * 2) {
                this.showFloatingButton();
            }
        };
        document.addEventListener('mousemove', this.debounce(hotspotHandler, 80));

        // Keyboard shortcuts (debounced handler for frequent repeats)
        const keyHandler = (e) => {
            if (e.ctrlKey && e.shiftKey && e.key === 'S') {
                e.preventDefault();
                this.processContent('summarize', this.extractPageContent());
            }
        };
        document.addEventListener('keydown', this.debounce(keyHandler, 120));
    }

    // Lightweight debounce utility local to the content script
    debounce(fn, wait = 200) {
        let t;
        return (...args) => {
            clearTimeout(t);
            t = setTimeout(() => fn.apply(this, args), wait);
        };
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            this.handleBackgroundMessage(message, sendResponse);
            return true;
        });
    }

    async handleBackgroundMessage(message, sendResponse) {
        try {
            const content = this.extractPageContent();
            let result;

            switch (message.action) {
                case 'summarizePage':
                    await this.processContent('summarize', content);
                    result = { success: true };
                    break;
                case 'translatePage':
                    await this.processContent('translate', content, { 
                        targetLang: message.targetLang 
                    });
                    result = { success: true };
                    break;
                case 'simplifyContent':
                    await this.processContent('simplify', content);
                    result = { success: true };
                    break;
                case 'proofreadSelection':
                    await this.processContent('proofread', content);
                    result = { success: true };
                    break;
                default:
                    result = { success: false, error: 'Unknown action' };
            }

            sendResponse(result);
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
        
        observer.observe(document.documentElement, { 
            childList: true, 
            subtree: true 
        });
        
        this.navigationObserver = observer;
    }

    // === Content Processing ===
    handleToolbarAction(action) {
        const selectedText = this.getSelectedText();
        const pageContent = this.extractPageContent();
        const isPdf = this.isPdfDocument();

        // Use switch statement instead of object lookup for better security
        let validAction = true;
        switch (action) {
            case 'summarize':
                if (isPdf && !selectedText) {
                    this.summarizeFullPdf();
                } else {
                    this.processContent('summarize', selectedText || pageContent);
                }
                break;
            case 'translate':
                this.processContent('translate', selectedText || pageContent);
                break;
            case 'simplify':
                this.processContent('simplify', selectedText || pageContent);
                break;
            case 'proofread':
                this.processContent('proofread', selectedText || pageContent);
                break;
            case 'pdf-full':
                this.summarizeFullPdf();
                break;
            default:
                validAction = false;
                this.showNotification(`Action "${action}" not available`, 'warning');
                break;
        }

        if (validAction) {
            this.hideToolbar();
        }
    }

    async processContent(action, content, options = {}) {
        // Comentario (es): este método envía el contenido al Service Worker
        // solicitando la acción indicada (summarize/translate/etc.) y
        // muestra el resultado en un overlay. Protege contra concurrencia
        // y contenido vacío.
        if (this.state.isProcessing) {
            this.showNotification('Another operation is in progress', 'warning');
            return;
        }

        if (!content || content.trim().length === 0) {
            this.showNotification('No content available to process', 'error');
            return;
        }

        this.state.isProcessing = true;

        try {
            this.showLoading(this.getLoadingMessage(action));
            
            const response = await chrome.runtime.sendMessage({
                action: `gemini.${action}`,
                payload: { text: content, ...options }
            });

            if (response.success) {
                this.showResultOverlay(this.getActionTitle(action), response.data);
            } else {
                throw new Error(response.error);
            }
        } catch (error) {
            this.showNotification(`${this.getActionTitle(action)} failed: ${error.message}`, 'error');
            this.log('error', `content.${action}.failed`, { error: error.message });
        } finally {
            this.hideLoading();
            this.state.isProcessing = false;
        }
    }

    // === Content Extraction ===
    getSelectedText() {
        return window.getSelection().toString().trim();
    }

    extractPageContent() {
        // Comentario (es): intenta extraer el contenido principal de la página
        // buscando selectores semánticos (article, main, etc.). Si no los
        // encuentra, devuelve el texto completo del body ya limpiado y truncado.
        const contentSelectors = [
            'article',
            'main',
            '[role="main"]',
            '.main-content',
            '.content',
            '.post-content',
            '.entry-content',
            '.article-content',
            '#content',
            '#main-content'
        ];

        for (const selector of contentSelectors) {
            const element = document.querySelector(selector);
            if (element && this.hasSubstantialContent(element)) {
                return this.cleanText(element.textContent);
            }
        }

        // Fallback to body content
        return this.cleanText(document.body.textContent);
    }

    hasSubstantialContent(element) {
        const text = element.textContent || '';
        return text.trim().length > 500; // Minimum content threshold
    }

    cleanText(text) {
        if (!text) return '';
        
        return text
            .replace(/\s+/g, ' ')
            .replace(/[\r\n]+/g, '\n')
            .replace(/\s*\.\s*/g, '. ')
            .trim()
            .substring(0, this.config.MAX_CONTENT_LENGTH);
    }

    isPdfDocument() {
        return /\.pdf($|\?)/i.test(window.location.href);
    }

    // === Auto-suggestion System ===
    async maybeSuggestAutoSummary() {
        if (!this.state.settings.autoSummary || this.autoSuggestShown) return;
        
        const content = this.extractPageContent();
        if (!content || content.length < this.config.AUTO_SUGGEST_THRESHOLD) return;

        this.autoSuggestShown = true;
        this.showAutoSuggestion(content);
    }

    showAutoSuggestion(pageContent) {
        const suggestion = document.createElement('div');
        suggestion.className = 'smartbrowse-suggestion';
        suggestion.setAttribute('role', 'dialog');
        suggestion.setAttribute('aria-modal', 'false');
        
        // Create suggestion content using DOM APIs
        const suggestionContent = document.createElement('div');
        suggestionContent.className = 'suggestion-content';

        const header = document.createElement('div');
        header.className = 'suggestion-header';

        const title = document.createElement('span');
        title.className = 'suggestion-title';
        title.textContent = 'SmartBrowse Suggestion';
        header.appendChild(title);

        const text = document.createElement('div');
        text.className = 'suggestion-text';
        text.textContent = 'Long article detected. Would you like to summarize it?';

        const actions = document.createElement('div');
        actions.className = 'suggestion-actions';

        const summarizeBtn = document.createElement('button');
        summarizeBtn.className = 'suggestion-btn primary';
        summarizeBtn.setAttribute('aria-label', 'Summarize now');
        summarizeBtn.textContent = 'Summarize';

        const dismissBtn = document.createElement('button');
        dismissBtn.className = 'suggestion-btn secondary';
        dismissBtn.setAttribute('aria-label', 'Dismiss suggestion');
        dismissBtn.textContent = 'Dismiss';

        actions.appendChild(summarizeBtn);
        actions.appendChild(dismissBtn);

        suggestionContent.appendChild(header);
        suggestionContent.appendChild(text);
        suggestionContent.appendChild(actions);
        suggestion.appendChild(suggestionContent);

        document.body.appendChild(suggestion);
        this.positionSuggestion(suggestion);

        // Event handlers
        suggestion.querySelector('.suggestion-btn.primary').addEventListener('click', async (e) => {
            e.stopPropagation();
            suggestion.remove();
            await this.processContent('summarize', pageContent);
        });

        suggestion.querySelector('.suggestion-btn.secondary').addEventListener('click', (e) => {
            e.stopPropagation();
            suggestion.remove();
        });

        // Auto-dismiss on outside click
        document.addEventListener('click', function dismissSuggestion() {
            suggestion.remove();
            document.removeEventListener('click', dismissSuggestion, true);
        }, true);
    }

    positionSuggestion(suggestion) {
        if (this.state.floatingBtnVisible && this.elements.floatingBtn) {
            const rect = this.elements.floatingBtn.getBoundingClientRect();
            suggestion.style.top = `${rect.bottom + 8}px`;
            suggestion.style.right = `${window.innerWidth - rect.right}px`;
        } else {
            // Position in top-right corner
            suggestion.style.top = '20px';
            suggestion.style.right = '20px';
        }
    }

    // === PDF Processing ===
    async summarizeFullPdf() {
        if (this.state.isProcessing) {
            this.showNotification('Another operation is in progress', 'warning');
            return;
        }

        this.state.isProcessing = true;

        try {
            this.showLoading('Extracting and summarizing PDF...');
            // Request site permission here (user gesture context) before delegating to background
            try {
                const u = new URL(window.location.href);
                if (u.protocol === 'http:' || u.protocol === 'https:') {
                    const origin = `${u.protocol}//${u.host}/*`;
                    await new Promise((resolve) => chrome.permissions.request({ origins: [origin] }, resolve));
                }
            } catch (error) {
                console.error('Failed to request permissions:', error);
            }
            
            const response = await chrome.runtime.sendMessage({
                action: 'pdf.extractAndSummarize',
                payload: { 
                    url: window.location.href, 
                    lang: this.state.settings.language || 'en' 
                }
            });

            if (response.success) {
                this.showResultOverlay('PDF Summary', response.data);
            } else {
                throw new Error(response.error);
            }
        } catch (error) {
            this.showNotification(`PDF processing failed: ${error.message}`, 'error');
            this.log('error', 'pdf.processing.failed', { error: error.message });
        } finally {
            this.hideLoading();
            this.state.isProcessing = false;
        }
    }

    // === UI Components ===
    showLoading(message = 'Processing...') {
        this.hideLoading();
        
        const loading = document.createElement('div');
        loading.className = 'smartbrowse-loading';
        loading.innerHTML = `
            <div class="loading-content">
                <div class="spinner"></div>
                <p class="loading-message">${message}</p>
            </div>
        `;
        
        document.body.appendChild(loading);
        this.elements.loading = loading;
    }

    hideLoading() {
        if (this.elements.loading) {
            this.elements.loading.remove();
            this.elements.loading = null;
        }
    }

    showResultOverlay(title, content) {
        this.hideResultOverlay();
        
        const overlay = document.createElement('div');
        overlay.className = 'smartbrowse-result-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', title);
        
        const safeContent = this.escapeHtml(content);
        // If content is large, use a virtualized scroll container to avoid inserting huge DOM
        const isLarge = (content && content.length > 10000) || (safeContent.split('\n\n').length > 50);
        const bodyHtml = isLarge
            ? `<div class="result-body-virtual" style="max-height:380px; overflow:auto; position:relative;"></div>`
            : `<div class="result-body">${safeContent}</div>`;

        overlay.innerHTML = `
            <div class="result-content">
                <div class="result-header">
                    <h3 class="result-title">${title}</h3>
                    <button class="close-btn" aria-label="Close dialog">Close</button>
                </div>
                ${bodyHtml}
                <div class="result-footer">
                    <button class="result-btn copy-btn" aria-label="Copy to clipboard">Copy</button>
                    <button class="result-btn close-btn" aria-label="Close dialog">Close</button>
                </div>
            </div>
        `;

        if (isLarge) {
            const container = overlay.querySelector('.result-body-virtual');
            // Simple paragraph-based virtualizer
            const paragraphs = content.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
            const estHeights = paragraphs.map(p => Math.max(1, Math.ceil(p.length / 80)) * 20);
            const totalHeight = estHeights.reduce((s, h) => s + h, 0);
            const spacer = document.createElement('div');
            spacer.style.height = `${totalHeight}px`;
            spacer.style.position = 'relative';
            container.appendChild(spacer);

            const rendered = new Map();
            const buffer = 5;

            /* eslint-disable security/detect-object-injection */
            const render = () => {
                const scrollTop = container.scrollTop;
                const viewHeight = container.clientHeight;
                let y = 0; let start = 0;
                for (let i = 0; i < estHeights.length; i++) {
                    const h = estHeights[i];
                    if (y + h > scrollTop) { start = i; break; }
                    y += h;
                }
                let end = start; let y2 = y;
                while (end < estHeights.length && y2 < scrollTop + viewHeight) { y2 += estHeights[end++]; }
                const from = Math.max(0, start - buffer);
                const to = Math.min(paragraphs.length, end + buffer);

                for (const [idx, node] of rendered.entries()) {
                    if (idx < from || idx >= to) { node.remove(); rendered.delete(idx); }
                }

                let offsetY = 0; for (let i = 0; i < from; i++) offsetY += estHeights[i];
                for (let i = from; i < to; i++) {
                    if (!rendered.has(i)) {
                        const div = document.createElement('div');
                        div.className = 'virtual-paragraph';
                        div.style.position = 'absolute';
                        div.style.top = `${offsetY}px`;
                        div.style.left = '0';
                        div.style.right = '0';
                        div.style.padding = '6px 8px';
                        div.textContent = paragraphs[i];
                        spacer.appendChild(div);
                        rendered.set(i, div);
                    }
                    offsetY += estHeights[i];
                }
            };
            /* eslint-enable security/detect-object-injection */

            container.addEventListener('scroll', this.debounce(render, 50));
            render();
        }

        document.body.appendChild(overlay);
        this.elements.resultOverlay = overlay;
        this.attachResultOverlayEvents(overlay, content);
    }

    attachResultOverlayEvents(overlay, content) {
        // Close buttons
        overlay.querySelectorAll('.close-btn').forEach(btn => {
            btn.addEventListener('click', () => this.hideResultOverlay());
        });

        // Copy button
        overlay.querySelector('.copy-btn').addEventListener('click', () => {
            this.copyToClipboard(content);
        });

        // Close on backdrop click
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                this.hideResultOverlay();
            }
        });

        // Close on Escape key
        const escapeHandler = (e) => {
            if (e.key === 'Escape') {
                this.hideResultOverlay();
                document.removeEventListener('keydown', escapeHandler);
            }
        };
        document.addEventListener('keydown', escapeHandler);
    }

    hideResultOverlay() {
        if (this.elements.resultOverlay) {
            this.elements.resultOverlay.remove();
            this.elements.resultOverlay = null;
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
            if (notification.parentNode) {
                notification.remove();
            }
        }, 4000);
    }

    // === Utility Methods ===
    copyToClipboard(text) {
        navigator.clipboard.writeText(text).then(() => {
            this.showNotification('Copied to clipboard!', 'success');
        }).catch(() => {
            this.showNotification('Failed to copy to clipboard', 'error');
        });
    }

    escapeHtml(unsafe) {
        return unsafe
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    getLoadingMessage(action) {
        switch (action) {
            case 'summarize':
                return 'Generating summary...';
            case 'translate':
                return 'Translating content...';
            case 'simplify':
                return 'Simplifying content...';
            case 'proofread':
                return 'Proofreading content...';
            default:
                return 'Processing...';
        }
    }

    getActionTitle(action) {
        switch (action) {
            case 'summarize':
                return 'Summary';
            case 'translate':
                return 'Translation';
            case 'simplify':
                return 'Simplified Content';
            case 'proofread':
                return 'Proofread Result';
            default:
                return 'Result';
        }
    }

    injectStyles() {
        // Styles are injected from styles.css
        // This method is kept for future extensibility
    }

    log(level, event, data = {}) {
        // In a production environment, this would send logs to a monitoring service
        if (level === 'error') {
            console.error(`[SmartBrowse] ${event}:`, data);
        } else if (level === 'warn') {
            console.warn(`[SmartBrowse] ${event}:`, data);
        } else {
            console.log(`[SmartBrowse] ${event}:`, data);
        }
    }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new SmartBrowseContent());
} else {
    new SmartBrowseContent();
}