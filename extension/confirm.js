// The "Connect?" box. Nothing is read from LeetCode's cookies until Connect is clicked, and the
// session is sent to one place only: LeetVibe's own server on this computer (127.0.0.1).
const params = new URLSearchParams(location.hash.slice(1));
const port = Number(params.get('port'));
const token = params.get('token') || '';
const code = params.get('code') || '';
const valid = Number.isInteger(port) && port > 0 && port < 65536 && /^[0-9a-f]{64}$/.test(token) && /^[A-Z2-9]{4}$/.test(code);

const $ = (id) => document.getElementById(id);
const show = (id) => {
  for (const section of document.querySelectorAll('section')) section.hidden = section.id !== id;
};

const cookie = (name) =>
  new Promise((resolve) => chrome.cookies.get({ url: 'https://leetcode.com/', name }, (found) => resolve(found ? found.value : '')));

async function connect() {
  show('working');
  const [session, csrf] = await Promise.all([cookie('LEETCODE_SESSION'), cookie('csrftoken')]);
  if (!session || !csrf) {
    // Says which of the two is missing, without showing any value: it tells a browser that hides
    // the session from extensions apart from one that is simply signed out.
    $('detail').textContent = `Session cookie: ${session ? 'found' : 'not available'} · csrftoken: ${csrf ? 'found' : 'not available'}`;
    return show('signin');
  }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-leetvibe-token': token },
      body: JSON.stringify({ session, csrf }),
    });
    const answer = await response.json();
    if (answer.ok) {
      $('who').textContent = answer.username ? ` as ${answer.username}` : '';
      show('done');
      setTimeout(() => window.close(), 2500);
      return;
    }
    $('error').textContent = answer.error || 'LeetVibe did not accept the sign-in.';
  } catch (cause) {
    console.warn('LeetVibe Connect:', cause);
    $('error').textContent = 'Could not reach LeetVibe. Is it still open in your terminal? Start the sign-in again there.';
  }
  show('failed');
}

if (!valid) {
  show('invalid');
} else {
  $('code').textContent = code;
  $('connect').addEventListener('click', connect);
  $('retry').addEventListener('click', connect);
  $('again').addEventListener('click', connect);
  $('cancel').addEventListener('click', () => window.close());
  $('close').addEventListener('click', () => window.close());
  $('openLeetCode').addEventListener('click', () => chrome.tabs.create({ url: 'https://leetcode.com/accounts/login/' }));
}
