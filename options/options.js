// Opciones de la extensión
// Comentarios en español: este archivo gestiona la UI de la página de Opciones.
// Las preferencias se guardan en storage.sync, mientras que la API key se mantiene
// en memoria (storage.session) solo durante el tiempo de ejecución.
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('enable-toggle');
  const saveBtn = document.getElementById('save-btn');
  const status = document.getElementById('status');
  const apiKeyInput = document.getElementById('api-key');
  const modelSelect = document.getElementById('model');
  const autoSummaryToggle = document.getElementById('auto-summary-toggle');

  // Cargar valores guardados: preferencias en sync, API key en local
  try {
    chrome.storage.sync.get({ enabled: true, model: 'gemini-2.0-flash-exp', autoSummary: false }, (syncRes) => {
      toggle.checked = !!syncRes.enabled;
      modelSelect.value = syncRes.model || 'gemini-2.0-flash-exp';
      autoSummaryToggle.checked = !!syncRes.autoSummary;
      try {
        // La API key se guarda en storage.session por seguridad
        chrome.storage.session.get({ apiKey: '' }, (sessionRes) => {
          apiKeyInput.value = sessionRes.apiKey || '';
        });
      } catch (error) {
        console.error('Failed to load API key:', error);
        status.textContent = 'Failed to load API key';
      }
    });
  } catch (error) {
    console.error('Failed to load settings:', error);
    status.textContent = 'Failed to load settings';
  }

  // Guardar cambios cuando el usuario pulsa Save
  saveBtn.addEventListener('click', () => {
    const enabled = !!toggle.checked;
    const enteredKey = apiKeyInput.value.trim();
    const model = modelSelect.value;
    const autoSummary = !!autoSummaryToggle.checked;
    try {
      // No sobrescribimos la clave si el campo queda vacío por accidente
      chrome.storage.session.get({ apiKey: '' }, (res) => {
        const apiKey = enteredKey || res.apiKey || '';
        chrome.storage.session.set({ apiKey }, () => {
          chrome.storage.sync.set({ enabled, model, autoSummary }, () => {
            // Notify background worker about API key change
            chrome.runtime.sendMessage({ type: 'API_KEY_UPDATED', apiKey });
            // Mensajes en inglés para la interfaz
            if (!apiKey) {
              status.textContent = 'Saved (no API Key)';
            } else if (apiKey.length < 20) {
              status.textContent = 'Saved (API Key looks short — please verify)';
            } else {
              status.textContent = 'Saved';
            }
            setTimeout(() => (status.textContent = ''), 1600);
          });
        });
      });
    } catch (error) {
      console.error('Failed to save settings:', error);
      status.textContent = 'Failed to save settings';
    }
  });
});
