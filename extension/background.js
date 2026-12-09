// Opens the "Connect?" box. Reading the LeetCode session happens there, and only after a click.
const open = new Map(); // token -> window id, so a reload of the sign-in page does not stack boxes

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'connect') return;
  const from = sender.url ? new URL(sender.url) : null;
  if (!from || from.protocol !== 'http:' || from.hostname !== '127.0.0.1' || Number(from.port) !== message.port) return;
  if (!/^[0-9a-f]{64}$/.test(message.token) || !/^[A-Z2-9]{4}$/.test(message.code)) return;
  if (open.has(message.token)) {
    chrome.windows.update(open.get(message.token), { focused: true }).catch(() => open.delete(message.token));
    if (open.has(message.token)) return;
  }
  const params = new URLSearchParams({ port: String(message.port), token: message.token, code: message.code });
  chrome.windows.create(
    { url: chrome.runtime.getURL(`confirm.html#${params}`), type: 'popup', width: 440, height: 560, focused: true },
    (created) => {
      if (created && created.id !== undefined) open.set(message.token, created.id);
    },
  );
});

chrome.windows.onRemoved.addListener((id) => {
  for (const [token, windowId] of open) if (windowId === id) open.delete(token);
});
