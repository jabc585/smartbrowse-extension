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
      const settings = await new Promise((resolve) => {
        try { chrome.runtime.sendMessage({ action: 'getSettings' }, (res) => resolve(res?.data || {})); } catch (_) { resolve({}); }
      });
      const lang = settings?.language || 'en';

      const res = await new Promise((resolve) => {
        try { chrome.runtime.sendMessage({ action: 'pdf.extractAndSummarize', payload: { url, lang } }, resolve); } catch (_) { resolve({ success: false, error: 'Message failed' }); }
      });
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
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    chrome.tabs.sendMessage(tab.id, { action: 'summarizePage' });
  });

  translateBtn?.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const targetLang = languageSelect?.value || 'en';
    chrome.tabs.sendMessage(tab.id, { action: 'translatePage', targetLang });
  });

  simplifyBtn?.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    chrome.tabs.sendMessage(tab.id, { action: 'simplifyContent' });
  });

  proofreadBtn?.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    chrome.tabs.sendMessage(tab.id, { action: 'proofreadSelection' });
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
      const sw = await new Promise((resolve) => chrome.runtime.sendMessage({ action: 'ping' }, resolve));
      if (sw?.status === 'healthy') setDiag(diagSW, `OK (${sw.version || ''})`);
      else setDiag(diagSW, 'ERROR');
    } catch (_) { setDiag(diagSW, 'ERROR'); }

    try {
      const settings = await new Promise((resolve) => chrome.runtime.sendMessage({ action: 'getSettings' }, resolve));
      const hasKey = !!settings?.data?.apiKey;
      setDiag(diagKey, hasKey ? 'YES' : 'NO');
    } catch (_) { setDiag(diagKey, 'ERROR'); }

    try {
      const pong = await new Promise((resolve) => chrome.runtime.sendMessage({ action: 'gemini.ping' }, resolve));
      if (pong?.success) setDiag(diagPing, `${pong.data.pong} (${pong.data.latency}ms)`);
      else setDiag(diagPing, 'ERROR');
    } catch (_) { setDiag(diagPing, 'ERROR'); }
  });

  copyLogsBtn?.addEventListener('click', async () => {
    try {
      const res = await new Promise((resolve) => chrome.runtime.sendMessage({ action: 'logs.get' }, resolve));
      const text = JSON.stringify(res?.data || [], null, 2);
      await navigator.clipboard.writeText(text);
    } catch (_) {}
  });

  clearLogsBtn?.addEventListener('click', async () => {
    try { await new Promise((resolve) => chrome.runtime.sendMessage({ action: 'logs.clear' }, resolve)); }
    catch (_) {}
  });

  function setDiag(el, value) { if (el) el.textContent = value; }
});