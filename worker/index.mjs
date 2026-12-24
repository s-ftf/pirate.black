// Adapted from ARRRmada's public endpoint. See ARRRmada-LICENSE.txt.
import { maxBytes, SubmissionError } from '../assets/js/article.mjs';
import { authRoute, authenticate } from './auth.mjs';
import { propose } from './github.mjs';

async function readSubmission(request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
    throw new SubmissionError('Expected JSON.', 415);
  }
  const tooLarge = () => new SubmissionError('Article exceeds 4 MB. Remove an image or use smaller files.', 413);
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw tooLarge();
  if (!request.body) throw new SubmissionError('Missing article.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new SubmissionError('Invalid JSON.');
  }
}

async function verify(token, env, site, ip) {
  const invalid = () => new SubmissionError('Complete the verification again and resubmit.', 403);
  if (typeof token !== 'string' || !token || token.length > 2048) throw invalid();
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', redirect: 'manual',
    body: new URLSearchParams({secret: env.TURNSTILE_SECRET, response: token, remoteip: ip})
  });
  if (!response.ok) throw new SubmissionError('Verification is unavailable. Try again later.', 503);
  const result = await response.json();
  if (result.success !== true || result.hostname !== site.hostname || result.action !== 'blog') throw invalid();
}

export default {
  async fetch(request, env) {
    const auth = await authRoute(request, env);
    if (auth) return auth;
    const site = new URL(env.SITE_URL);
    const headers = {'Cache-Control': 'no-store', Vary: 'Origin'};
    const reply = (status, data) => Response.json(data, {status, headers});
    const path = new URL(request.url).pathname;
    if (!['/api/submit', '/api/prepare'].includes(path)) return reply(404, {error: 'Unknown endpoint.'});
    const prepare = path === '/api/prepare';
    if (request.headers.get('Origin') !== site.origin) return reply(403, {error: 'Origin not allowed.'});
    headers['Access-Control-Allow-Origin'] = site.origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
    if (request.method !== 'POST') return reply(405, {error: 'Use POST.'});
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET || !env.TURNSTILE_SECRET || !env.SUBMISSIONS) {
      return reply(503, {error: 'Submissions are not configured yet.'});
    }
    try {
      const ip = request.headers.get('CF-Connecting-IP') || '';
      const {success} = await env.SUBMISSIONS.limit({key: ip || 'unknown'});
      if (!success) throw new SubmissionError('Too many attempts. Try again in a minute.', 429);
      const input = await readSubmission(request);
      if (!prepare) await verify(input?.token, env, site, ip);
      const user = await authenticate(request, env);
      const data = await propose(env, input || {}, user, prepare);
      return reply(prepare ? 200 : 201, data);
    } catch (error) {
      if (error instanceof SubmissionError) return reply(error.status, {error: error.message});
      console.error('Submission failed', error.name);
      return reply(502, {error: 'Submissions are temporarily unavailable. Try again later.'});
    }
  }
};
