document.addEventListener('DOMContentLoaded', () => {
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
      } catch (_) {}

      // get language from settings
      const settings = await safeSendMessage({ action: 'getSettings' });
      const lang = settings?.data?.language || 'en';

      const res = await safeSendMessage({ action: 'pdf.extractAndSummarize', payload: { url, lang } });
      if (res?.success) {
        pdfResultEl.textContent = res.data;
      } else {
        pdfResultEl.textContent = `Error: ${res?.error || 'Unknown error'}`;
      }
    } catch (e) {
      pdfResultEl.textContent = `Error: ${String(e)}`;
    } finally {
      summarizePdfBtn.disabled = false;
    }
  });
  } catch (_) {}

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
    try { chrome.storage.sync.set({ language }); } catch (_) {}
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
    try { chrome.tabs.create({ url }); } catch (_) {}
  });

  runDiagBtn?.addEventListener('click', async () => {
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
      if (pong?.success) setDiag(diagPing, `${pong.data.pong} (${pong.data.latency}ms)`);
      else setDiag(diagPing, 'ERROR');
    } catch (_) { setDiag(diagPing, 'ERROR'); }
  });

  copyLogsBtn?.addEventListener('click', async () => {
    try {
      const res = await safeSendMessage({ action: 'logs.get' });
      const text = JSON.stringify(res?.data || [], null, 2);
      await navigator.clipboard.writeText(text);
    } catch (_) {}
  });

  clearLogsBtn?.addEventListener('click', async () => {
    try { await safeSendMessage({ action: 'logs.clear' }); }
    catch (_) {}
  });
});