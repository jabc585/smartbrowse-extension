document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('enable-toggle');
  const saveBtn = document.getElementById('save-btn');
  const status = document.getElementById('status');
  const apiKeyInput = document.getElementById('api-key');
  const modelSelect = document.getElementById('model');
  const autoSummaryToggle = document.getElementById('auto-summary-toggle');

  try {
    chrome.storage.sync.get({ enabled: true, model: 'gemini-2.0-flash-exp', autoSummary: false }, (syncRes) => {
      toggle.checked = !!syncRes.enabled;
      modelSelect.value = syncRes.model || 'gemini-2.0-flash-exp';
      autoSummaryToggle.checked = !!syncRes.autoSummary;
      try {
        chrome.storage.local.get({ apiKey: '' }, (localRes) => {
          apiKeyInput.value = localRes.apiKey || '';
        });
      } catch (_) {}
    });
  } catch (_) {}

  saveBtn.addEventListener('click', () => {
    const enabled = !!toggle.checked;
    const enteredKey = apiKeyInput.value.trim();
    const model = modelSelect.value;
    const autoSummary = !!autoSummaryToggle.checked;
    try {
      // Avoid wiping an existing key if input is left blank; key is stored in local
      chrome.storage.local.get({ apiKey: '' }, (res) => {
        const apiKey = enteredKey || res.apiKey || '';
        chrome.storage.local.set({ apiKey }, () => {
          chrome.storage.sync.set({ enabled, model, autoSummary }, () => {
            status.textContent = 'Guardado';
            setTimeout(() => (status.textContent = ''), 1200);
          });
        });
      });
    } catch (_) {}
  });
});
