// Runs only on pages served from 127.0.0.1. It does nothing unless the page is LeetVibe's own
// sign-in page, which carries a <meta name="leetvibe-connect"> tag.
(() => {
  if (window.top !== window || location.hostname !== '127.0.0.1' || location.pathname !== '/') return;
  const meta = document.querySelector('meta[name="leetvibe-connect"]');
  if (!meta) return;
  const request = { type: 'connect', port: Number(location.port), token: meta.content, code: meta.dataset.code };
  if (!Number.isInteger(request.port) || !/^[0-9a-f]{64}$/.test(request.token) || !/^[A-Z2-9]{4}$/.test(request.code || '')) return;
  // Tell the page the extension is here, so it stops offering the install link.
  document.documentElement.dataset.leetvibeConnect = chrome.runtime.getManifest().version;
  chrome.runtime.sendMessage(request);
})();
