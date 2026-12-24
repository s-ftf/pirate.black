import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { authenticate, authRoute, sealSession } from './auth.mjs';
import { SubmissionError } from '../assets/js/article.mjs';

const worker = 'https://worker.example';
const origin = 'https://pages.example';
const env = {
  SITE_URL: origin + '/site', GITHUB_CLIENT_ID: 'client',
  GITHUB_CLIENT_SECRET: 'client-secret', SESSION_SECRET: 'ab'.repeat(32)
};
const token = 'example-oauth-token';
const user = {id: 82, login: 'pirate', avatar_url: 'https://avatars.githubusercontent.com/u/82'};
const verifier = 'x'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const request = (path, headers = {}, method = 'GET') => new Request(worker + path, {headers, method});
const submit = session => request('/api/submit', {Origin: origin, Authorization: 'Bearer ' + session}, 'POST');
const post = (route, value, source = origin) => authRoute(request('/api/auth/' + route,
  {Origin: source, Authorization: 'Bearer ' + value}, 'POST'), env);
const rejected = err => err instanceof SubmissionError && err.status === 401;

async function start() {
  const res = await authRoute(request('/api/auth/start?challenge=' + challenge), env);
  assert.equal(res.status, 303);
  const url = new URL(res.headers.get('Location'));
  assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
  const query = url.searchParams;
  assert.equal(query.get('redirect_uri'), worker + '/api/auth/callback');
  assert.equal(query.get('scope'), 'public_repo');
  assert.equal(query.get('client_id'), env.GITHUB_CLIENT_ID);
  assert.equal(query.get('code_challenge'), challenge);
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.match(query.get('state'), /^[\w-]{43}$/);
  const cookie = res.headers.get('Set-Cookie');
  assert.match(cookie, /^__Host-blog-oauth=.*; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  return {state: query.get('state'), cookie: cookie.split(';')[0]};
}

function callback({state, cookie}, query = 'code=private-code') {
  return authRoute(request('/api/auth/callback?' + query + '&state=' + state, {Cookie: cookie}), env);
}

async function ticket() {
  const res = await callback(await start());
  assert.equal(res.status, 303);
  assert.match(res.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal(res.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const url = new URL(res.headers.get('Location'));
  assert.equal(url.origin + url.pathname, env.SITE_URL + '/blog/write.html');
  assert.equal(url.search, '');
  assert.equal(url.hash.split('.')[0], '#github=' + challenge);
  assert.ok(!url.href.includes('private-code'));
  return url.hash.split('.')[1];
}

test('keeps the GitHub token server-side, rechecks the account and revokes only this token', async t => {
  let redeemed = false, revoked = false, checks = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(init.method, 'POST');
      assert.deepEqual(Object.fromEntries(init.body), {
        client_id: 'client', client_secret: 'client-secret', redirect_uri: worker + '/api/auth/callback',
        code_verifier: verifier, code: 'private-code'
      });
      if (redeemed) return Response.json({error: 'bad_verification_code'});
      redeemed = true;
      return Response.json({access_token: token, refresh_token: 'private', scope: 'public_repo', token_type: 'bearer'});
    }
    if (url === 'https://api.github.com/user') {
      assert.equal(init.headers.Authorization, 'Bearer ' + token);
      checks++;
      if (revoked) return Response.json({}, {status: 401});
      return Response.json({...user, email: 'private@example.com'});
    }
    assert.equal(url, 'https://api.github.com/applications/client/token');
    assert.equal(init.method, 'DELETE');
    assert.equal(init.headers.Authorization, 'Basic ' + btoa('client:client-secret'));
    assert.deepEqual(JSON.parse(init.body), {access_token: token});
    revoked = true;
    return new Response(null, {status: 204});
  });
  const proof = await ticket() + '.' + verifier;
  const res = await post('exchange', proof);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
  const {session, ...profile} = await res.json();
  assert.deepEqual(profile, user);
  assert.ok(!session.includes(token));
  assert.equal((await post('exchange', proof)).status, 401); // one-time GitHub code
  assert.deepEqual(await authenticate(submit(session), env), {...user, token});
  assert.equal(checks, 2);
  assert.equal((await post('logout', session)).status, 204);
  assert.ok(revoked);
  await assert.rejects(authenticate(submit(session), env), rejected);
});

test('rejects mismatched cookies, state, PKCE verifiers and expired tickets before exchange', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected fetch'));
  const a = await start(), b = await start();
  assert.notEqual(a.state, b.state);
  for (const cookie of [b.cookie, '', a.cookie + 'X']) {
    assert.equal((await callback({...a, cookie})).status, 401);
  }
  const cancel = await callback(a, 'error=access_denied&error_description=private');
  assert.equal(cancel.headers.get('Location'), env.SITE_URL + '/blog/write.html#github=' + challenge + '.cancelled');
  const code = await ticket();
  assert.equal((await post('exchange', code + '.' + 'y'.repeat(43))).status, 401);
  await assert.rejects(authenticate(submit(code), env), rejected);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 121000);
  assert.equal((await post('exchange', code + '.' + verifier)).status, 401);
  assert.equal(calls.mock.callCount(), 0);
});

test('requires the configured origin and a valid, unexpired session for this deployment', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected fetch'));
  assert.equal(await authRoute(submit(''), env), null);
  assert.equal((await authRoute(request('/api/auth/start'), {...env, SESSION_SECRET: 'short'})).status, 503);
  assert.equal((await post('exchange', '', 'https://elsewhere.example')).status, 403);
  const preflight = await authRoute(request('/api/auth/logout', {Origin: origin}, 'OPTIONS'), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Authorization');
  const session = await sealSession(submit(''), env, {...user, token});
  assert.equal((await post('logout', session, 'https://elsewhere.example')).status, 403);
  for (const bad of ['', token, 'X' + session, session.slice(0, -5)]) {
    await assert.rejects(authenticate(submit(bad), env), rejected);
  }
  for (const other of [{GITHUB_CLIENT_ID: 'other'}, {SITE_URL: origin + '/other'}, {SESSION_SECRET: 'bd'.repeat(32)}]) {
    await assert.rejects(authenticate(submit(session), {...env, ...other}), rejected);
  }
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 1800000);
  await assert.rejects(authenticate(submit(session), env), rejected);
  assert.equal(calls.mock.callCount(), 0);
});

test('rejects broader grants and a mismatched GitHub identity', async t => {
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('/user') ? user :
    {access_token: token, token_type: 'bearer', scope: 'repo'}));
  assert.equal((await post('exchange', await ticket() + '.' + verifier)).status, 401);
  const session = await sealSession(submit(''), env, {id: 1, token});
  await assert.rejects(authenticate(submit(session), env), rejected);
});
