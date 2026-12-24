// Never give the popup an opener. Deliver only a short-lived ticket through a
// same-origin channel. The original editor tab alone knows the PKCE verifier.
const channel = challenge => new BroadcastChannel('pirate-blog-auth-' + challenge);
const callback = /^#github=([\w-]{43})\.([\w-]{1,4096})$/.exec(location.hash);
if (callback) {
  history.replaceState(null, '', location.pathname);
  const reply = channel(callback[1]);
  reply.postMessage(callback[2]);
  reply.close();
  window.close();
}

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function post(endpoint, route, bearer) {
  const response = await fetch(new URL('/api/auth/' + route, endpoint), {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: {Authorization: 'Bearer ' + bearer}
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'GitHub authentication failed. Try again.');
  }
  if (response.status !== 204) return response.json();
}

export async function signIn(endpoint, signal) {
  const start = new URL('/api/auth/start', endpoint);
  if (start.protocol !== 'https:' || !window.isSecureContext || !window.BroadcastChannel) {
    throw new Error('Use a secure browser window to sign in to GitHub.');
  }
  const popup = window.open('', '_blank', 'popup,width=580,height=760');
  if (!popup) throw new Error('Allow popups for this site and try again.');
  popup.opener = null;
  let reply, timer, cancel;
  try {
    const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = encode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    reply = channel(challenge);
    start.searchParams.set('challenge', challenge);
    const ticket = await new Promise((resolve, reject) => {
      cancel = () => reject(new Error('GitHub sign-in cancelled.'));
      timer = setTimeout(() => reject(new Error('GitHub sign-in timed out. Try again.')), 600000);
      signal?.throwIfAborted();
      signal?.addEventListener('abort', cancel);
      reply.onmessage = event => {
        if (event.origin !== location.origin || typeof event.data !== 'string') return;
        if (event.data === 'cancelled') cancel();
        else if (/^[\w-]{1,4096}$/.test(event.data)) resolve(event.data);
      };
      popup.location.replace(start.href);
    });
    return await post(endpoint, 'exchange', ticket + '.' + verifier);
  } finally {
    reply?.close();
    signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
    popup.close();
  }
}

export async function signOut(endpoint, session) {
  await post(endpoint, 'logout', session);
}
