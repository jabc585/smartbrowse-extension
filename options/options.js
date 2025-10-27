document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('enable-toggle');
  const saveBtn = document.getElementById('save-btn');
  const status = document.getElementById('status');
  const apiKeyInput = document.getElementById('api-key');
  const modelSelect = document.getElementById('model');
  const autoSummaryToggle = document.getElementById('auto-summary-toggle');

  try {
    chrome.storage.sync.get({ enabled: true, apiKey: '', model: 'gemini-2.0-flash-exp', autoSummary: false }, (res) => {
      toggle.checked = !!res.enabled;
      apiKeyInput.value = res.apiKey || '';
      modelSelect.value = res.model || 'gemini-2.0-flash-exp';
      autoSummaryToggle.checked = !!res.autoSummary;
    });
  } catch (_) {}

  saveBtn.addEventListener('click', () => {
    const enabled = !!toggle.checked;
    const enteredKey = apiKeyInput.value.trim();
    const model = modelSelect.value;
    const autoSummary = !!autoSummaryToggle.checked;
    try {
      // Avoid wiping an existing key if input is left blank
      chrome.storage.sync.get({ apiKey: '' }, (res) => {
        const apiKey = enteredKey || res.apiKey || '';
        chrome.storage.sync.set({ enabled, apiKey, model, autoSummary }, () => {
          status.textContent = 'Guardado';
          setTimeout(() => (status.textContent = ''), 1200);
        });
      });
    } catch (_) {}
  });
});
