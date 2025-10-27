// Close SmartBrowse overlay on Escape key or backdrop click
(function () {
  function closeOverlay() {
    document.querySelectorAll('.sb-summary-overlay').forEach((el) => el.remove());
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOverlay();
  }, true);

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.classList.contains('sb-summary-overlay')) {
      closeOverlay();
    }
  }, true);
})();
