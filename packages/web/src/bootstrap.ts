// QV-13-REQ-044: this independent ES2015 script runs before application/crypto modules.
// Keep the module in its HTML template until the browser can use the required primitives.
// Cloning the already SRI-pinned element avoids a new script-URL / Trusted Types sink.
(() => {
  const status = document.getElementById('qv-startup');
  const template = document.getElementById('qv-app-module') as HTMLTemplateElement | null;
  if (!status || !template) return;
  let supported = false;
  const failed = (): void => {
    status.textContent = status.getAttribute('data-failed');
    status.setAttribute('data-qv-error', 'E-GEN-UNKNOWN');
  };
  try {
    const dialog = document.createElement('dialog');
    if (typeof BigInt !== 'function' || typeof Uint8Array !== 'function' ||
        !window.crypto || typeof window.crypto.getRandomValues !== 'function' ||
        typeof dialog.showModal !== 'function' || typeof dialog.close !== 'function' ||
        !('noModule' in document.createElement('script')) || !template.content) return;
    // Presence alone is insufficient when a browser policy refuses the required random source.
    window.crypto.getRandomValues(new Uint8Array(1));
    supported = true;
    const original = template.content.querySelector('script');
    if (!original) return;
    const script = original.cloneNode(true) as HTMLScriptElement;
    script.addEventListener('error', failed);
    status.textContent = status.getAttribute('data-loading');
    status.removeAttribute('data-qv-error');
    document.body.appendChild(script);
    template.remove();
  } catch {
    // The HTML already contains the unsupported-browser explanation and CLI alternative.
    // No application module is evaluated when capability access itself is refused.
    if (supported) failed();
  }
})();
