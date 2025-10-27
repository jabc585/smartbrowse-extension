document.addEventListener('DOMContentLoaded', () => {
  // Comentarios en español:
  // Este archivo maneja la UI del popup de la extensión. Expone acciones
  // que invocan al content script (resumir, traducir, etc.) y muestra
  // diagnósticos y resultados (ej. resumen de PDF).
  // Las cadenas de la UI están en inglés por diseño.
  const summarizeBtn = document.getElementById('summarize-btn');
  const translateBtn = document.getElementById('translate-btn');
  const simplifyBtn = document.getElementById('simplify-btn');
  const proofreadBtn = document.getElementById('proofread-btn');
  const settingsBtn = document.getElementById('settings-btn');
  const feedbackBtn = document.getElementById('feedback-btn');
  const languageSelect = document.getElementById('language-select');
  const statusIndicator = document.getElementById('status-indicator');
  const diagStorage = document.getElementById('diag-storage');
  const diagSW = document.getElementById('diag-sw');
  const diagKey = document.getElementById('diag-key');
  const diagPing = document.getElementById('diag-ping');
  const runDiagBtn = document.getElementById('run-diagnostics');
  const copyLogsBtn = document.getElementById('copy-logs');
  const clearLogsBtn = document.getElementById('clear-logs');

  // Helpers
  const getActiveTabId = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id;
  };

  const sendToActiveTab = async (message) => {
    const tabId = await getActiveTabId();
    if (!tabId) return;
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, message, (resp) => {
          if (chrome.runtime.lastError) {
            const el = document.getElementById('status-indicator');
            const text = el?.querySelector?.('.status-text');
            if (text) text.textContent = 'Unavailable on this page';
            resolve(null);
            return;
          }
          resolve(resp);
        });
      } catch (_) {
        resolve(null);
      }
    });
  };

  const safeSendMessage = (msg) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, resolve); } catch (_) { resolve({ success: false, error: 'Message failed' }); }
  });

  // Small helper to set diagnostic fields safely
  function setDiag(el, text) {
    try {
      if (!el) return;
      // Accept either an element or an id string
      const node = (typeof el === 'string') ? document.getElementById(el) : el;
      if (!node) return;
      // If the diag element contains child .status-text, update that, otherwise update textContent
      const inner = node.querySelector && node.querySelector('.status-text');
      if (inner) inner.textContent = text;
      else node.textContent = text;
    } catch (error) {
      // Log but don't break diagnostics UI
      console.debug('Failed to update diagnostic display:', error);
    }
  }

  // Comentario (es): muestra un mensaje de error persistente en el popup.
  // Se reutiliza el indicador de estado si está presente; en caso contrario
  // crea un banner temporal dentro del DOM del popup.
  // Show a transient error banner in the popup (uses status-indicator if present)
  function showPopupError(message, timeout = 5000) {
    try {
      if (statusIndicator) {
        const text = statusIndicator.querySelector('.status-text');
        const dot = statusIndicator.querySelector('.status-dot');
        if (text) {
          const prev = text.textContent;
          text.textContent = message;
          if (dot) dot.style.background = '#ea4335';
          setTimeout(() => {
            text.textContent = prev || '';
            if (dot) dot.style.background = '#34a853';
          }, timeout);
          return;
        }
      }

      // Fallback: create inline alert
      let alertEl = document.getElementById('sb-popup-alert');
      if (!alertEl) {
        alertEl = document.createElement('div');
        alertEl.id = 'sb-popup-alert';
        alertEl.style.cssText = 'background:#fee; color:#900; padding:8px; margin:6px 0; border-radius:4px; font-size:13px;';
        const container = document.body || document.documentElement;
        container.insertBefore(alertEl, container.firstChild);
      }
      alertEl.textContent = message;
      setTimeout(() => {
        try {
          alertEl?.remove();
        } catch (error) {
          console.debug('Failed to remove alert element:', error);
        }
      }, timeout);
    } catch (error) {
      console.error('Failed to show alert:', error);
    }
  }


  try {
    chrome.storage.sync.get({ language: 'en', enabled: true }, (res) => {
      if (languageSelect) languageSelect.value = res.language || 'en';
      updateStatus(res.enabled !== false);
    });

  const summarizePdfBtn = document.getElementById('summarize-pdf-btn');
  const pdfResultEl = document.getElementById('pdf-result');
  summarizePdfBtn?.addEventListener('click', async () => {
    try {
      summarizePdfBtn.disabled = true;
      pdfResultEl.style.display = 'block';
      pdfResultEl.textContent = 'Summarizing current PDF…';

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = tab?.url || '';
      if (!/\.pdf($|\?)/i.test(url)) {
        pdfResultEl.textContent = 'The current tab does not look like a direct PDF URL (.pdf). Open the PDF file directly and try again.';
        return;
      }

      // request permission for the site's origin proactively
      try {
        const u = new URL(url);
        const origin = `${u.protocol}//${u.host}/*`;
        await new Promise((resolve) => chrome.permissions.request({ origins: [origin] }, resolve));
      } catch (error) {
        console.error('Failed to request permissions:', error);
      }

      // get language from settings
      const settings = await safeSendMessage({ action: 'getSettings' });
      const lang = settings?.data?.language || 'en';

      const res = await safeSendMessage({ action: 'pdf.extractAndSummarize', payload: { url, lang } });
      if (res?.success) {
        pdfResultEl.textContent = res.data;
      } else {
        const errMsg = res?.error || 'Unknown error';
        pdfResultEl.textContent = `Error: ${errMsg}`;
        // Helpful hint for common API issues
        if (/api|key|401|403|permission/i.test(errMsg)) {
          showPopupError('API error detected — please check your API Key in Options');
        }
      }
    } catch (e) {
      pdfResultEl.textContent = `Error: ${String(e)}`;
    } finally {
      summarizePdfBtn.disabled = false;
    }
  });
  } catch (error) {
    console.error('Failed to initialize PDF summary button:', error);
  }

  function updateStatus(enabled) {
    if (!statusIndicator) return;
    const dot = statusIndicator.querySelector('.status-dot');
    const text = statusIndicator.querySelector('.status-text');
    if (enabled) {
      dot && (dot.style.background = '#34a853');
      text && (text.textContent = 'Active');
    } else {
      dot && (dot.style.background = '#ea4335');
      text && (text.textContent = 'Disabled');
    }
  }

  languageSelect?.addEventListener('change', () => {
    const language = languageSelect.value;
      try {
        chrome.storage.sync.set({ language }, () => {
          if (chrome.runtime.lastError) {
            console.error('Failed to save language setting:', chrome.runtime.lastError);
          }
        });
      } catch (error) {
        console.error('Failed to save language setting:', error);
      }
  });

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'sync' && changes.enabled) updateStatus(!!changes.enabled.newValue);
  });

  summarizeBtn?.addEventListener('click', async () => {
    await sendToActiveTab({ action: 'summarizePage' });
  });

  translateBtn?.addEventListener('click', async () => {
    const targetLang = languageSelect?.value || 'en';
    await sendToActiveTab({ action: 'translatePage', targetLang });
  });

  simplifyBtn?.addEventListener('click', async () => {
    await sendToActiveTab({ action: 'simplifyContent' });
  });

  proofreadBtn?.addEventListener('click', async () => {
    await sendToActiveTab({ action: 'proofreadSelection' });
  });

  settingsBtn?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  feedbackBtn?.addEventListener('click', () => {
    const url = 'https://github.com/Jab-bee/smartbrowse-extension.git';
    try { 
      chrome.tabs.create({ url }); 
    } catch (error) {
      console.error('Failed to open feedback URL:', error);
    }
  });

  runDiagBtn?.addEventListener('click', async () => {
    // Ejecuta una serie de comprobaciones y actualiza los campos de diagnóstico
    setDiag(diagStorage, '…');
    setDiag(diagSW, '…');
    setDiag(diagKey, '…');
    setDiag(diagPing, '…');

    try {
      await new Promise((resolve, reject) => {
        try { chrome.storage.sync.get(null, (all) => (chrome.runtime.lastError ? reject(chrome.runtime.lastError) : resolve(all))); }
        catch (e) { reject(e); }
      });
      setDiag(diagStorage, 'OK');
    } catch (e) {
      setDiag(diagStorage, 'ERROR');
    }

    try {
      const sw = await safeSendMessage({ action: 'ping' });
      const status = sw?.data?.status || sw?.status;
      const version = sw?.data?.version || sw?.version || '';
      if (status === 'healthy') setDiag(diagSW, `OK (${version})`);
      else setDiag(diagSW, 'ERROR');
    } catch (_) { setDiag(diagSW, 'ERROR'); }

    try {
      const settings = await safeSendMessage({ action: 'getSettings' });
      const hasKey = !!settings?.data?.apiKey;
      setDiag(diagKey, hasKey ? 'YES' : 'NO');
    } catch (_) { setDiag(diagKey, 'ERROR'); }

    try {
      const pong = await safeSendMessage({ action: 'gemini.ping' });
      if (pong?.success) {
        setDiag(diagPing, `${pong.data.pong} (${pong.data.latency}ms)`);
      } else if (pong?.errorCode === 'MISSING_API_KEY' || /api key|apiKey|Missing API key/i.test(pong?.error || '')) {
        setDiag(diagPing, 'NO KEY');
        setDiag(diagKey, 'NO');
        showPopupError('API key missing — open Options to configure your Gemini API key');
      } else {
        setDiag(diagPing, 'ERROR');
      }
    } catch (_) { setDiag(diagPing, 'ERROR'); }

    // Additionally run the new lightweight API diagnostic and display result
    try {
      const diag = await safeSendMessage({ action: 'gemini.diagnostic' });
      if (diag?.success && diag.data) {
        const d = diag.data;
        if (d.ok) setDiag(diagPing, `API OK (${d.latency}ms)`);
        else setDiag(diagPing, `API ERR status=${d.status} msg=${(d.message || '').slice(0,80)}`);
      } else if (diag?.error) {
        setDiag(diagPing, `API ERR: ${String(diag.error).slice(0,80)}`);
      }
    } catch (e) {
      setDiag(diagPing, 'API DIAG ERROR');
    }
  });

  copyLogsBtn?.addEventListener('click', async () => {
    try {
      const res = await safeSendMessage({ action: 'logs.get' });
      const text = JSON.stringify(res?.data || [], null, 2);
      await navigator.clipboard.writeText(text);
    } catch (error) {
      console.error('Failed to copy logs to clipboard:', error);
    }
  });

  clearLogsBtn?.addEventListener('click', async () => {
    try { 
      await safeSendMessage({ action: 'logs.clear' }); 
    } catch (error) {
      console.error('Failed to clear logs:', error);
    }
  });
});