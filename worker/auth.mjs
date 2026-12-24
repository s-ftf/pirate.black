// The Worker holds GitHub credentials. The editor holds a short-lived bearer
// in memory. A separate PKCE verifier stays in the tab which initiated login.
import { Buffer } from 'node:buffer';
import { SubmissionError } from '../assets/js/article.mjs';

const cookie = '__Host-blog-oauth';
const cookieFlags = '; Path=/; Secure; HttpOnly; SameSite=Lax';
const callback = '/api/auth/callback';
const api = 'https://api.github.com';
const githubHeaders = {
  Accept: 'application/vnd.github+json', 'User-Agent': 'pirate-black-blog',
  'X-GitHub-Api-Version': '2026-03-10'
};
const invalid = () => new SubmissionError('Sign in to GitHub again.', 401);
const unavailable = () => new SubmissionError('GitHub sign-in is temporarily unavailable.', 502);

function settings(request, env) {
  const origin = new URL(request.url).origin;
  if (!origin.startsWith('https://') || !env.SITE_URL?.startsWith('https://') ||
      !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !/^[a-f0-9]{64}$/i.test(env.SESSION_SECRET)) {
    throw new SubmissionError('GitHub sign-in is not configured.', 503);
  }
  return {origin, site: new URL(env.SITE_URL)};
}

// Bind every sealed value to its purpose, deployment and OAuth client. A
// callback ticket cannot be used as a session or redeemed at another Worker.
async function crypt(request, env, purpose, value, lifetime) {
  const {origin} = settings(request, env);
  const key = await crypto.subtle.importKey('raw', Buffer.from(env.SESSION_SECRET, 'hex'),
    'AES-GCM', false, ['encrypt', 'decrypt']);
  const additionalData = Buffer.from(JSON.stringify([purpose, origin, env.SITE_URL, env.GITHUB_CLIENT_ID]));
  if (lifetime) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = JSON.stringify({...value, expires: Date.now() + lifetime * 1000});
    const bytes = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData}, key, Buffer.from(data));
    return Buffer.concat([iv, new Uint8Array(bytes)]).toString('base64url');
  }
  try {
    if (!value || value.length > 4096 || !/^[\w-]+$/.test(value)) throw invalid();
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw invalid();
    const data = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData
    }, key, bytes.subarray(12));
    const result = JSON.parse(Buffer.from(data).toString());
    if (!(result.expires > Date.now())) throw invalid();
    return result;
  } catch {
    throw invalid();
  }
}

export function sealSession(request, env, {id, token}) {
  return crypt(request, env, 'session', {id, token}, 30 * 60);
}

function bearer(request, env) {
  const {site} = settings(request, env);
  if (request.headers.get('Origin') !== site.origin) throw new SubmissionError('Origin not allowed.', 403);
  const auth = request.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) throw invalid();
  return auth.slice(7);
}

async function github(url, init) {
  try {
    const response = await fetch(url, {...init, redirect: 'manual', signal: AbortSignal.timeout(12000)});
    if (response.status === 401) throw invalid();
    if (!response.ok) throw unavailable();
    return response.status === 204 ? null : await response.json();
  } catch (err) {
    if (err instanceof SubmissionError) throw err;
    throw unavailable();
  }
}

async function identity(token) {
  const user = await github(api + '/user', {
    headers: {...githubHeaders, Authorization: 'Bearer ' + token}
  });
  if (!user) throw unavailable();
  const {id, login, avatar_url} = user;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof login !== 'string' || !/^[\w-]+$/.test(login)) throw invalid();
  return {id, login, avatar_url: typeof avatar_url === 'string' && avatar_url.startsWith('https://avatars.githubusercontent.com/')
    ? avatar_url : 'https://avatars.githubusercontent.com/u/' + id};
}

export async function authenticate(request, env) {
  const {id, token} = await crypt(request, env, 'session', bearer(request, env));
  // Check revocation and account identity again before every proposal.
  const user = await identity(token);
  if (id !== user.id) throw invalid();
  return {...user, token};
}

async function exchange(request, env) {
  const [ticket, verifier, ...extra] = bearer(request, env).split('.');
  if (extra.length || !/^[\w-]{43}$/.test(verifier)) throw invalid();
  const {code, challenge} = await crypt(request, env, 'ticket', ticket);
  const hash = await crypto.subtle.digest('SHA-256', Buffer.from(verifier));
  if (Buffer.from(hash).toString('base64url') !== challenge) throw invalid();
  // Only GitHub can redeem this one-time code, and only with the original
  // verifier. Ignore refresh tokens and never forward the OAuth response.
  const result = await github('https://github.com/login/oauth/access_token', {
    method: 'POST', headers: {Accept: 'application/json'},
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
      code, code_verifier: verifier, redirect_uri: new URL(callback, request.url).href
    })
  });
  const token = result?.access_token;
  if (typeof token !== 'string' || !token || result.scope !== 'public_repo' || result.token_type !== 'bearer') throw invalid();
  const user = await identity(token);
  const session = await sealSession(request, env, {id: user.id, token});
  return {...user, session};
}

async function logout(request, env) {
  const {token} = await crypt(request, env, 'session', bearer(request, env));
  const credentials = Buffer.from(env.GITHUB_CLIENT_ID + ':' + env.GITHUB_CLIENT_SECRET).toString('base64');
  await github(api + '/applications/' + encodeURIComponent(env.GITHUB_CLIENT_ID) + '/token', {
    method: 'DELETE',
    headers: {...githubHeaders, Authorization: 'Basic ' + credentials, 'Content-Type': 'application/json'},
    body: JSON.stringify({access_token: token})
  });
}

export async function authRoute(request, env) {
  const {pathname, searchParams} = new URL(request.url);
  if (!pathname.startsWith('/api/auth/')) return null;
  const headers = {
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Vary: 'Origin',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
  };
  const redirect = target => new Response(null, {status: 303, headers: {...headers, Location: target}});
  try {
    const {site, origin} = settings(request, env);
    if (pathname === '/api/auth/start' && request.method === 'GET') {
      const challenge = searchParams.get('challenge');
      if (!/^[\w-]{43}$/.test(challenge)) throw invalid();
      const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
      const proof = await crypt(request, env, 'state', {challenge, state}, 600);
      headers['Set-Cookie'] = cookie + '=' + proof + '; Max-Age=600' + cookieFlags;
      const params = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID, redirect_uri: origin + callback, scope: 'public_repo',
        state, code_challenge: challenge, code_challenge_method: 'S256'
      });
      return redirect('https://github.com/login/oauth/authorize?' + params);
    }
    if (pathname === callback && request.method === 'GET') {
      const proof = request.headers.get('Cookie')?.split(/;\s*/).find(s => s.startsWith(cookie + '='));
      const {challenge, state} = await crypt(request, env, 'state', proof?.slice(cookie.length + 1));
      if (searchParams.get('state') !== state) throw invalid();
      headers['Set-Cookie'] = cookie + '=; Max-Age=0' + cookieFlags;
      const code = searchParams.get('code');
      const ticket = code && code.length <= 512 && !searchParams.has('error')
        ? await crypt(request, env, 'ticket', {code, challenge}, 120) : 'cancelled';
      const editor = new URL(env.SITE_URL.replace(/\/$/, '') + '/blog/write.html');
      editor.hash = 'github=' + challenge + '.' + ticket;
      return redirect(editor.href);
    }
    if (!['/api/auth/exchange', '/api/auth/logout'].includes(pathname)) {
      throw new SubmissionError('Unknown endpoint.', 404);
    }
    if (request.headers.get('Origin') !== site.origin) throw new SubmissionError('Origin not allowed.', 403);
    headers['Access-Control-Allow-Origin'] = site.origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization';
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
    if (request.method !== 'POST') throw new SubmissionError('Use POST.', 405);
    if (pathname === '/api/auth/logout') {
      await logout(request, env);
      return new Response(null, {status: 204, headers});
    }
    return Response.json(await exchange(request, env), {headers});
  } catch (error) {
    const err = error instanceof SubmissionError ? error : unavailable();
    return Response.json({error: err.message}, {status: err.status, headers});
  }
}
