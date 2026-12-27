// Turns on multi-core processing (needs two headers that simple hosts do not send) and makes the site installable.
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.ready.then(() => {
    let once; try { once = sessionStorage.getItem('rh-sw'); sessionStorage.setItem('rh-sw', '1'); } catch { once = '1'; }
    if (!crossOriginIsolated && !once && !document.body.dataset.cut && document.getElementById('save').disabled) location.reload();
  });
}
