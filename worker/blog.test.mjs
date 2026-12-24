import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imagePrefix, maxBytes, SubmissionError } from '../assets/js/article.mjs';
import { makePost } from './post.mjs';
import { sealSession } from './auth.mjs';
import worker from './index.mjs';

const origin = 'https://example.org';
const env = {
  SITE_URL: origin + '/pirate.black', REPOSITORY: 'org/site', BASE_BRANCH: 'main',
  GITHUB_CLIENT_ID: 'client', GITHUB_CLIENT_SECRET: 'secret', SESSION_SECRET: 'ab'.repeat(32), TURNSTILE_SECRET: 'widget-secret',
  SUBMISSIONS: {limit: async () => ({success: true})}
};
const image = {alt: 'One pixel', src: imagePrefix + 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA='};
const article = {
  original: null, title: 'Pirate: “News”', description: 'Notes for readers', author: 'Contributor',
  tags: ['Community', 'Guides'], cover: image,
  ops: [{insert: 'Heading'}, {insert: '\n', attributes: {header: 2}}, {insert: 'Text', attributes: {bold: true}},
    {insert: '\n'}, {insert: {photo: image}}, {insert: 'Link', attributes: {link: 'https://example.org'}},
    {insert: '\n', attributes: {list: 'bullet'}}]
};
const original = {id: '2025-12-01-test', sha: 'a'.repeat(40)};
const old = {src: 'b'.repeat(24) + '.webp', alt: 'Existing image'};
const edit = {...article, original, cover: old, ops: [{insert: 'Revised text.\n'}]};
const file = {path: '_posts/' + original.id + '.html', sha: original.sha, mode: '100644'};
const asset = {path: 'assets/img/blog/' + original.id + '/' + old.src, mode: '100644'};
const wiki = {
  wallets: [{slug: 'stashi', title: 'Stashi', description: 'Light wallet', icon: 'stashi/stashi-gold-mark.svg'}],
  collections: [
    {slug: 'guides', title: 'Guides', description: 'Getting started', parent: null},
    {slug: 'archive', title: 'Archive', description: 'Older guides', parent: null}
  ],
  entries: {welcome: 'guides'}
};
const wikiFile = {path: '_data/wiki.json', mode: '100644', type: 'blob', sha: 'c'.repeat(40)};
const permissionPath = '/collaborators/editor/permission';
const writer = {permission: 'write', user: {id: 42}};
const wallet = {slug: 'desktop', title: 'Desktop', description: 'Desktop wallet', icon: 'wallets/cli-gold.svg'};
const addWallet = {type: 'wallet', action: 'add', ...wallet};

async function send(value = article, options = {}, overrides = {}, fields = {}, route = 'submit') {
  const url = 'https://worker.example/api/' + route;
  const session = await sealSession(new Request(url), env, {id: 42, token: 'github-secret'});
  const request = new Request(url, {
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session},
    body: JSON.stringify({article: value, token: 'challenge', ...fields}), ...options
  });
  return worker.fetch(request, {...env, ...overrides});
}

function submitDocument(value, collection, fromCollection = null, action = 'save') {
  return send(value, {}, {}, {kind: 'documents', collection, fromCollection, action});
}

function maintain(actions, revision = wikiFile.sha) {
  return send(undefined, {}, {}, {kind: 'wiki', article: undefined, actions, revision});
}

function assertPreview(calls, movedDocument) {
  const {path, body: pull} = calls.at(-1);
  assert.equal(path, '/pulls');
  const url = env.SITE_URL + '/review/?head=' + encodeURIComponent(pull.head) +
    (movedDocument ? '&document=' + encodeURIComponent(movedDocument) : '');
  assert.equal(pull.body, 'Please review the changes, then approve, decline, or request changes in the comments.\n\n' +
    '[Preview changes](' + url + ')');
}

function assertWiki(tree, expected) {
  const changes = tree.filter(entry => entry.path === wikiFile.path);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].mode, '100644');
  assert.equal(changes[0].type, 'blob');
  assert.deepEqual(JSON.parse(changes[0].content), expected);
}

function mockServices(t, options = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      assert.equal(init.body.get('secret'), env.TURNSTILE_SECRET);
      assert.equal(init.body.get('response'), 'challenge');
      return Response.json({success: true, action: 'blog', hostname: 'example.org', ...options.verification});
    }
    assert.equal(init.headers.Authorization, 'Bearer github-secret');
    if (url === 'https://api.github.com/user') return Response.json({login: 'editor', id: 42});
    if (url.includes('/users/editor/gpg_keys')) return Response.json(options.keys || []);
    const [, owner, path] = url.match(/^https:\/\/api.github.com\/repos\/(org|editor)\/site(.*)$/);
    if (init.body) assert.equal(owner, options.maintenance || ['/pulls', '/forks'].includes(path) ? 'org' : 'editor');
    const body = init.body && JSON.parse(init.body);
    calls.push({owner, path, body});
    if (path === permissionPath) {
      return options.access ? Response.json(options.access) : new Response(null, {status: 404});
    }
    if (!path && options.create) {
      options.create = false;
      return new Response(null, {status: 404});
    }
    if (path.startsWith('/pulls?')) return Response.json(options.pulls || []);
    if (path.startsWith('/git/ref/heads/blog/')) return Response.json({object: {sha: 'prior'}});
    if (path === '/git/refs' && options.retry) return Response.json({}, {status: 422});
    const files = options.files || [];
    const replies = {
      '': {fork: true, owner: {id: options.owner || 42}, parent: {full_name: 'org/site'}},
      '/forks': {},
      ['/git/blobs/' + wikiFile.sha]: {content: Buffer.from(JSON.stringify(options.wiki || {})).toString('base64')},
      ['/git/blobs/' + original.sha]: {content: Buffer.from(options.source ||
        '---\nlayout: post\nauthor: "Original"\n---\n').toString('base64')},
      '/commits/main': {sha: 'head', commit: {tree: {sha: 'before'}}},
      '/git/trees/before?recursive=1': {tree: options.wiki ? [wikiFile, ...files] : files},
      '/git/blobs': {sha: 'photo'}, '/git/trees': {sha: options.tree || 'after'},
      '/git/commits': {sha: 'commit'},
      '/git/commits/prior': {tree: {sha: options.prior || 'after'}, parents: [{sha: 'head'}]},
      '/git/refs': {ref: 'new'}, '/pulls': {number: 21}
    };
    assert.ok(Object.hasOwn(replies, path), path);
    return Response.json(replies[path]);
  });
  return calls;
}

test('compose a standard Jekyll HTML post with local images and stable retry key', () => {
  const post = makePost(article, '2026-01-01');
  assert.equal(post.id, '2026-01-01-pirate-news');
  assert.equal(post.branch, makePost(article, '2026-01-02').branch);
  assert.equal(post.files.size, 1);
  assert.match(post.content, /^---\nlayout: post\ntitle: "Pirate: “News”"/);
  assert.match(post.content, /<h2>Heading<\/h2>\n<p><strong>Text<\/strong><\/p>/);
  assert.match(post.content, /<ul>\n<li><a href="https:\/\/example.org\/"/);
  assert.ok(post.content.includes("{{ '/" + [...post.files.keys()][0] + "' | relative_url }}"));
  assert.ok(!post.content.includes('base64'));
});

test('articles require a plain-text introduction separate from the formatted body', () => {
  const description = 'A'.repeat(500);
  const post = makePost({...article, description});
  assert.ok(post.content.includes('description: "' + description + '"'));
  assert.ok(!post.content.split('\n---\n')[1].includes(description));
  for (const value of [undefined, '', '  ', '<b>Intro</b>', 'two\nlines', description + 'a']) {
    assert.throws(() => makePost({...article, description: value}), /introduction/);
  }
  assert.throws(() => makePost({...article, description: 'a'.repeat(301)}, undefined, {kind: 'documents'}), /summary/);
});

test('body text is literal, metadata stays in YAML values and image paths stay server-owned', () => {
  const post = makePost({...article, title: '“Test” "quoted": note', ops: [{insert: '<tag> & {{ page.title }} {% raw %}'}]});
  assert.ok(post.content.includes('&lt;tag&gt; &amp; &#123;&#123; page.title }} &#123;% raw %}'));
  for (const patch of [
    {author: 'hello\nlayout: other'}, {description: ']]>'}, {slug: 'other'}, {tags: ['a,b']},
    {original: {...original, id: '../other'}}, {original: {...original, sha: '0'}},
    {cover: old}, {cover: {...image, alt: ''}}, {cover: {...image, src: imagePrefix + 'dGVzdA=='}},
    {cover: {...image, src: 'https://example.org/photo.webp'}}, {ops: []},
    {ops: [{insert: 'link', attributes: {link: 'javascript:alert(1)'}}]},
    {ops: [{insert: 'x', attributes: {style: 'display:none'}}]},
    {ops: [{insert: 'x'}, ...Array(8).fill({insert: {photo: image}})]}
  ]) assert.throws(() => makePost({...article, ...patch}), SubmissionError);
});

test('CORS, configuration, rate limits and size limits run before any upstream call', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected fetch'));
  const preflight = await send(article, {method: 'OPTIONS', body: null});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal((await send(article, {headers: {Origin: 'https://other.example'}})).status, 403);
  assert.equal((await send(article, {}, {GITHUB_CLIENT_SECRET: ''})).status, 503);
  assert.equal((await send(article, {}, {SUBMISSIONS: {limit: () => ({success: false})}})).status, 429);
  assert.equal((await send(article, {body: 'x'.repeat(maxBytes + 1)})).status, 413);
  assert.equal((await send(article, {body: '{}'})).status, 403);
  assert.equal(calls.mock.callCount(), 0);
});

test('reject wrong Turnstile action without contacting GitHub', async t => {
  const calls = mockServices(t, {verification: {action: 'listing'}});
  assert.equal((await send()).status, 403);
  assert.deepEqual(calls, []);
});

test('new article opens one PR with a post and one deduplicated image', async t => {
  const calls = mockServices(t);
  const response = await send();
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {number: 21});
  const {tree, base_tree} = calls.find(c => c.path === '/git/trees').body;
  assert.equal(base_tree, 'before');
  assert.equal(tree.length, 2);
  assert.match(tree[0].path, /^_posts\/\d{4}-\d\d-\d\d-pirate-news\.html$/);
  assert.match(tree[1].path, /^assets\/img\/blog\/[\w-]+\/[a-f0-9]{24}\.webp$/);
  assert.equal(tree[1].sha, 'photo');
  assert.equal(calls.filter(c => c.path === '/git/blobs').length, 1);
  const pull = calls.at(-1).body;
  assert.equal(pull.base, 'main');
  assert.match(tree[0].content, /author: "editor"\n.*\n.*\ngithub_id: 42\ngithub_login: "editor"/);
  assert.deepEqual(calls.find(c => c.path === '/git/commits').body.author,
    {name: 'editor', email: '42+editor@users.noreply.github.com'});
  assert.match(pull.head, /^editor:blog\/[a-f0-9]{24}$/);
  assertPreview(calls);
  assert.equal(calls.find(c => c.path === '/git/refs').body.ref, 'refs/heads/' + pull.head.split(':')[1]);
  assert.deepEqual(calls.find(c => c.path === '/git/commits').body.parents, ['head']);
});

test('retitling keeps the date, URL and original image without uploading it again', async t => {
  const calls = mockServices(t, {files: [file, asset]});
  assert.equal((await send(edit)).status, 201);
  const {tree} = calls.find(c => c.path === '/git/trees').body;
  assert.deepEqual(tree.map(entry => entry.path), [file.path]);
  assert.ok(tree[0].content.includes(asset.path));
  assert.match(tree[0].content, /author: "Original"/);
  assert.match(tree[0].content, /editor_login: "editor"/);
  assert.ok(!calls.some(c => c.path === '/git/blobs'));
  assertPreview(calls);
});

test('WordPress edits preview the proposal and update the dated post', async t => {
  const archive = JSON.parse(readFileSync('_data/wordpress.json'));
  const [id] = Object.keys(archive);
  const path = '_posts/' + id + '.html';
  const calls = mockServices(t, {files: [{...file, path}]});
  const response = await send({...edit, cover: null, original: {...original, id}});
  assert.equal(response.status, 201);
  assert.equal(calls.find(c => c.path === '/git/trees').body.tree[0].path, path);
  assertPreview(calls);
});

test('stale versions, missing images and new-post collisions never update a branch', async t => {
  const collision = {path: '_posts/' + makePost(article).id + '.html'};
  const calls = mockServices(t, {files: [file, collision]});
  assert.equal((await send({...edit, original: {...original, sha: 'f'.repeat(40)}})).status, 409);
  assert.equal((await send(edit)).status, 409);
  assert.equal((await send()).status, 409);
  assert.ok(calls.every(c => !c.body));
});

test('a no-op edit opens no PR', async t => {
  const calls = mockServices(t, {files: [file, asset], tree: 'before'});
  assert.equal((await send(edit)).status, 400);
  assert.equal(calls.at(-1).path, '/git/trees');
});

test('an identical submission returns the existing pull request', async t => {
  const calls = mockServices(t, {pulls: [{number: 19}]});
  assert.deepEqual(await (await send()).json(), {number: 19});
  assert.equal(calls.length, 3);
});

test('retry an interrupted PR only on a branch with the same tree and parent', async t => {
  const options = {retry: true, prior: 'other'};
  const calls = mockServices(t, options);
  assert.equal((await send()).status, 409);
  assert.ok(!calls.some(c => c.path === '/pulls'));
  options.prior = 'after';
  assert.equal((await send()).status, 201);
  assert.equal(calls.at(-1).path, '/pulls');
});

test('Worker and Jekyll target the same project', () => {
  const config = readFileSync(new URL('../_config.yml', import.meta.url), 'utf8');
  const {vars} = JSON.parse(readFileSync(new URL('wrangler.jsonc', import.meta.url)));
  assert.equal(config.match(/^url: (.+)$/m)[1] + config.match(/^baseurl: (.*)$/m)[1], vars.SITE_URL);
  assert.equal(config.match(/^repository: (.+)$/m)[1], vars.REPOSITORY);
});

test('reject anonymous submissions and foreign forks before any git write', async t => {
  const calls = mockServices(t, {owner: 11});
  const headers = {Origin: origin, 'Content-Type': 'application/json'};
  assert.equal((await send(article, {headers})).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await send()).status, 409);
  assert.ok(calls.every(c => !c.body));
});

test('prepare is read-only and the signed proposal includes the same source and a detached proof', async t => {
  const {generateKey, sign, createMessage} = await import('openpgp');
  const pair = await generateKey({type: 'ecc', curve: 'curve25519Legacy', userIDs: [{name: 'Test'}], format: 'object'});
  const keys = [{raw_key: pair.publicKey.armor()}, {raw_key: 'unsupported key'}];
  const calls = mockServices(t, {keys});
  const prepared = await send(article, {}, {}, {}, 'prepare');
  assert.equal(prepared.status, 200);
  const {content} = await prepared.json();
  const message = await createMessage({binary: new TextEncoder().encode(content)});
  const signature = await sign({message, signingKeys: pair.privateKey, detached: true});
  assert.equal((await send({...article, title: 'Altered'}, {}, {}, {signature})).status, 400);
  keys[0].revoked = true;
  assert.equal((await send(article, {}, {}, {signature})).status, 400);
  keys[0].revoked = false;
  assert.ok(calls.every(c => !c.body));
  assert.equal((await send(article, {}, {}, {signature})).status, 201);
  const {tree} = calls.find(c => c.path === '/git/trees').body;
  assert.equal(tree[0].content, content);
  assert.match(tree[1].path, /^assets\/proofs\/blog\/[\w-]+\/[a-f0-9]{64}\.asc$/);
  assert.match(tree[1].content, /^-----BEGIN PGP SIGNATURE-----/);
  assertPreview(calls);
});

test('create a document on a new fork, preserve credit on edit, propose only a pinned deletion', async t => {
  const opts = {create: true, wiki};
  const calls = mockServices(t, opts);
  assert.equal((await submitDocument(article, 'guides')).status, 201);
  assertPreview(calls);
  assert.ok(calls.find(c => c.path === '/forks'));
  const trees = () => calls.filter(c => c.path === '/git/trees').map(c => c.body.tree);
  const [doc, , image] = trees()[0];
  assert.equal(trees()[0].length, 3);
  assert.equal(doc.path, '_documents/pirate-news.html');
  assert.match(doc.content, /layout: document/);
  assert.match(image.path, /^assets\/img\/documents\/pirate-news\//);
  opts.wiki = {...wiki, entries: {...wiki.entries, 'pirate-news': 'guides'}};
  assertWiki(trees()[0], opts.wiki);
  opts.files = [{...file, path: doc.path}];
  opts.source = makePost({...article, author: 'Original'}, undefined, {kind: 'documents'}).content;
  const prior = {id: 'pirate-news', sha: original.sha};
  assert.equal((await submitDocument({...edit, original: prior, cover: null}, 'guides', 'guides')).status, 201);
  assertPreview(calls);
  assert.deepEqual(trees()[1].map(change => change.path), [doc.path]);
  assert.match(trees()[1][0].content, /author: "Original"/);
  assert.equal((await send(edit, {}, {}, {action: 'delete'})).status, 400);
  const remove = original => submitDocument({original}, 'guides', 'guides', 'delete');
  assert.equal((await remove({...prior, sha: 'b'.repeat(40)})).status, 409);
  assert.equal((await remove(prior)).status, 201);
  assertPreview(calls);
  assert.equal(trees()[2].length, 2);
  assert.deepEqual(trees()[2][0], {path: doc.path, sha: null, type: 'blob', mode: '100644'});
  assertWiki(trees()[2], wiki);
});

test('moving a document checks its prior collection and leaves its source and credits intact', async t => {
  const value = {...edit, original: {...original, id: 'welcome'}, cover: null};
  const {content} = makePost(value, undefined, {
    kind: 'documents', user: {id: 12, login: 'previous-editor'},
    credit: {author: 'Original', github_id: 11, github_login: 'writer'}
  });
  const calls = mockServices(t, {wiki, source: content, files: [{...file, path: '_documents/welcome.html'}]});
  assert.equal((await submitDocument(value, 'archive', 'archive')).status, 409);
  assert.equal((await submitDocument(value, 'missing', 'guides')).status, 400);
  assert.ok(calls.every(c => !c.body));
  assert.equal((await submitDocument(value, 'archive', 'guides')).status, 201);
  const {tree} = calls.find(c => c.path === '/git/trees').body;
  assert.deepEqual(tree.map(entry => entry.path), [wikiFile.path]);
  assertWiki(tree, {...wiki, entries: {welcome: 'archive'}});
  assert.match(calls.at(-1).body.head, /^editor:documents\//);
  assertPreview(calls, 'welcome');

  // An edit alongside a move already identifies the document in the diff.
  assert.equal((await submitDocument({...value, title: 'New title'}, 'archive', 'guides')).status, 201);
  assertPreview(calls);
});

test('contributors can edit a wallet guide but cannot move or delete it', async t => {
  const value = {...edit, original: {...original, id: 'stashi-usage'}, cover: null};
  const guide = {...file, path: '_documents/stashi-usage.html'};
  const calls = mockServices(t, {wiki, files: [guide]});
  assert.equal((await submitDocument(value, 'guides')).status, 400);
  assert.equal((await submitDocument(value, null, 'guides')).status, 400);
  assert.equal((await submitDocument({original: value.original}, null, null, 'delete')).status, 400);
  assert.ok(calls.every(c => !c.body));
  assert.equal((await submitDocument(value, null)).status, 201);
  assertPreview(calls);
  const {tree} = calls.find(c => c.path === '/git/trees').body;
  assert.deepEqual(tree.map(entry => entry.path), [guide.path]);
  assert.match(tree[0].content, /editor_login: "editor"/);
});

test('wiki management requires repository write access for the authenticated GitHub ID', async t => {
  const opts = {wiki, maintenance: true};
  const calls = mockServices(t, opts);
  for (const access of [null, {...writer, permission: 'read'}, {...writer, user: {id: 99}}]) {
    opts.access = access;
    const response = await maintain([addWallet]);
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /write access/);
  }
  assert.equal(calls.length, 3);
  assert.ok(calls.every(c => c.owner === 'org' && c.path === permissionPath && !c.body));
});

test('stale wiki revisions and occupied starter page paths never write to GitHub', async t => {
  const opts = {wiki, maintenance: true, access: writer};
  const calls = mockServices(t, opts);
  assert.equal((await maintain([addWallet], 'd'.repeat(40))).status, 409);
  assert.ok(!calls.some(c => c.path.startsWith('/git/blobs/')));
  opts.files = [{...file, path: '_documents/desktop-usage.md'}];
  assert.equal((await maintain([addWallet])).status, 409);
  assert.ok(calls.every(c => !c.body));
});

test('a maintainer proposes a wallet, three starter guides and a subcollection on one upstream branch', async t => {
  const calls = mockServices(t, {wiki, maintenance: true, access: writer});
  const child = {slug: 'privacy', title: 'Privacy', description: 'Privacy guides', parent: 'guides'};
  const response = await maintain([addWallet, {type: 'collection', action: 'add', ...child}]);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {number: 21});
  assert.equal(calls[0].path, permissionPath);
  assert.ok(calls.every(c => c.owner === 'org'));
  assert.deepEqual(calls.filter(c => c.body).map(c => c.path), ['/git/trees', '/git/commits', '/git/refs', '/pulls']);
  const {tree, base_tree} = calls.find(c => c.path === '/git/trees').body;
  assert.equal(base_tree, 'before');
  assert.equal(tree.length, 4);
  assertWiki(tree, {...wiki, wallets: [wallet, ...wiki.wallets], collections: [...wiki.collections, child]});
  for (const subject of ['installation', 'usage', 'troubleshooting']) {
    const guide = tree.find(entry => entry.path === '_documents/desktop-' + subject + '.html');
    assert.equal(guide.mode, '100644');
    assert.match(guide.content, /^---\nlayout: document\n/);
    assert.ok(guide.content.includes('title: "Desktop ' + subject + '"'));
    assert.match(guide.content, /author: "Pirate Documents"/);
    assert.match(guide.content, /waiting for a contributor/);
  }
  const pull = calls.at(-1).body;
  assert.match(pull.head, /^org:wiki\/[a-f0-9]{24}$/);
  assert.equal(pull.base, 'main');
  assert.equal(calls.find(c => c.path === '/git/refs').body.ref, 'refs/heads/' + pull.head.split(':')[1]);
  assertPreview(calls);
});

test('retiring a wallet transfers its three existing guides without deleting or rewriting any page', async t => {
  const files = ['installation', 'usage', 'troubleshooting'].map(subject =>
    ({...file, path: '_documents/stashi-' + subject + '.html'}));
  const calls = mockServices(t, {wiki, files, maintenance: true, access: {...writer, permission: 'admin'}});
  const response = await maintain([{type: 'wallet', action: 'delete', slug: 'stashi', moveTo: 'archive'}]);
  assert.equal(response.status, 201);
  const {tree} = calls.find(c => c.path === '/git/trees').body;
  assert.deepEqual(tree.map(entry => entry.path), [wikiFile.path]);
  assertWiki(tree, {...wiki, wallets: [], entries: {
    ...wiki.entries, 'stashi-installation': 'archive', 'stashi-usage': 'archive', 'stashi-troubleshooting': 'archive'
  }});
  assertPreview(calls);
});

test('an unchanged edit cannot claim editor credit', async t => {
  const source = makePost({...edit, author: 'Original'}).content;
  const calls = mockServices(t, {files: [file, asset], source});
  const response = await send(edit);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /before claiming an edit/);
  assert.ok(calls.every(c => !c.body));
});
