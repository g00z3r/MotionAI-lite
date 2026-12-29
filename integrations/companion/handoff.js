window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'motion-lms-handoff') return;
  const { token, expiresAt } = event.data;
  if (!/^[A-Za-z\d_-]{32}$/.test(token ?? '') || typeof expiresAt !== 'string' || Date.parse(expiresAt) <= Date.now()) return;
  const port = Number(location.port || 80);
  void chrome.runtime.sendMessage({ type: 'motion-lms-handoff', token, port, expiresAt }).then(accepted => {
    if (accepted) window.postMessage({ type: 'motion-lms-handoff-ready', expiresAt }, location.origin);
  }).catch(() => {});
});
