const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');

module.exports = async function checkReview(page, site) {
  const {makePost} = await import('./post.mjs');
  const {REPOSITORY, BASE_BRANCH} = JSON.parse(readFileSync('worker/wrangler.jsonc')).vars;
  const contributor = {login: 'editor', id: 43, type: 'User'};
  const post = makePost({
    original: null, title: 'Proposed article', description: 'Review this introduction.', tags: ['News'],
    cover: {alt: 'Cover', src: 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA='},
    ops: [{insert: 'A <literal> note.\n'}, {insert: 'Guide', attributes: {link: '../documents/atomic-swaps/'}}]
  }, '2026-01-02', {user: contributor});
  const [[image, bytes]] = post.files;
  const blob = createHash('sha1').update('blob ' + Buffer.byteLength(post.content) + '\0').update(post.content).digest('hex');
  const article = {filename: '_posts/' + post.id + '.html', status: 'added', sha: blob};
  const doc = {filename: '_documents/atomic-swaps.html', status: 'modified'};
  const registry = {filename: '_data/wiki.json', status: 'modified'};
  const wiki = JSON.parse(readFileSync(registry.filename));
  wiki.collections.find(group => group.slug === wiki.entries['atomic-swaps']).title = 'Proposed collection';
  const source = new Map([
    [article.filename, post.content], [image, bytes], [registry.filename, JSON.stringify(wiki)],
    [doc.filename, readFileSync(doc.filename, 'utf8').replace(/^title: .*$/m, 'title: "Proposed guide"')]
  ]);

  // Serve only the configured base repository's PR and the exact fork revision.
  const api = 'https://api.github.com/repos/' + REPOSITORY + '/pulls';
  const listing = api + '?state=open&per_page=20&page=';
  const sha = 'b'.repeat(40);
  const fork = 'editor/' + REPOSITORY.split('/')[1];
  const raw = 'https://raw.githubusercontent.com/' + fork + '/' + sha + '/';
  const github = /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//;
  let pull, files, openRequests;
  await page.route(github, route => {
    const url = route.request().url();
    const headers = {'Access-Control-Allow-Origin': '*'};
    if (url === listing + '1') {
      return route.fulfill({...openRequests, headers: {...headers, ...openRequests.headers}});
    }
    if (url === listing + '2') {
      return route.fulfill({headers, json: [{...pull, number: 22, title: 'Another proposal'}]});
    }
    if (url.startsWith(api + '?') && new URL(url).searchParams.get('head') === pull.head.label) {
      return route.fulfill({headers, json: [{...pull, maintainer_can_modify: undefined}]});
    }
    if (url === api + '/21') return route.fulfill({headers, json: pull});
    if (url === api + '/21/files?per_page=100') return route.fulfill({headers, json: files});
    if (!url.startsWith(raw) || !source.has(url.slice(raw.length))) return route.abort();
    const body = source.get(url.slice(raw.length));
    return route.fulfill({headers, body, contentType: Buffer.isBuffer(body) ? 'image/webp' : 'text/plain'});
  });
  async function open(ref, changes, query = '') {
    files = changes;
    pull = {number: 21, state: 'open', changed_files: files.length, user: contributor, maintainer_can_modify: true,
      head: {label: 'editor:' + ref, ref, sha, user: contributor,
        repo: {full_name: fork, fork: true, default_branch: BASE_BRANCH, owner: contributor}},
      base: {ref: BASE_BRANCH, repo: {full_name: REPOSITORY}}};
    await page.goto(site + 'review/?' + (query || new URLSearchParams({head: pull.head.label})));
  }

  try {
    await open(post.branch, [article, {filename: image, status: 'added'}]);
    assert.equal(await page.textContent('.story h1'), post.title);
    assert.equal(await page.textContent('.story .summary'), 'Review this introduction.');
    assert.match(await page.textContent('.story .byline'), /editor/);
    assert.equal(await page.textContent('.prose p:first-child'), 'A <literal> note.');
    assert.equal(await page.locator('.prose a').evaluate(a => a.href), site + 'documents/atomic-swaps/');
    assert.doesNotMatch(await page.textContent('.mast'), /\bPreview\b/);
    const pullURL = 'https://github.com/' + REPOSITORY + '/pull/21';
    assert.equal(await page.getAttribute('#review-info #review-pull', 'href'), pullURL);
    assert.equal(await page.getAttribute('#review-pull + #review-files', 'href'), pullURL + '/files');
    assert.ok(await page.isVisible('#review-edit'));
    const cover = page.locator('.story .cover');
    await cover.evaluate(img => img.decode());
    assert.equal(await cover.getAttribute('src'), raw + image);

    // Public PR titles are plain text, even when they contain HTML.
    const title = 'Add <em>news</em> & updates';
    openRequests = {
      headers: {'Access-Control-Expose-Headers': 'Link', Link: '<' + listing + '2>; rel="next"'},
      json: [{...pull, title, user: {login: 'editor'}}]
    };
    await page.goto(site + 'review/');
    const item = page.locator('#open-pulls li');
    const text = await item.textContent();
    assert.match(text, /#21(?!\d)/);
    assert.ok(text.includes(title));
    assert.equal(await item.locator('em').count(), 0);
    const previews = item.getByRole('link', {name: 'Preview', exact: true});
    const githubLinks = item.getByRole('link', {name: 'View PR on GitHub'});
    assert.equal(await previews.getAttribute('href'), '?pr=21');
    assert.ok(await previews.locator('svg').isVisible());
    assert.equal(await githubLinks.getAttribute('href'), pullURL);
    await page.click('#more-pulls');
    await previews.nth(1).waitFor();
    assert.equal(await item.count(), 2);
    assert.equal(await previews.nth(1).getAttribute('href'), '?pr=22');
    assert.equal(await githubLinks.nth(1).getAttribute('href'), 'https://github.com/' + REPOSITORY + '/pull/22');
    assert.ok(await page.isHidden('#more-pulls'));
    await previews.first().click();
    assert.equal(await page.textContent('.story h1'), post.title);

    openRequests = {json: []};
    await page.goto(site + 'review/');
    const status = page.locator('#open-pulls-status');
    await status.filter({hasText: 'No open pull requests.'}).waitFor();
    assert.equal(await item.count(), 0);
    openRequests = {status: 403, json: {message: 'API rate limit exceeded'}};
    await page.reload();
    await status.filter({hasText: 'Could not load open pull requests from GitHub.'}).waitFor();
    assert.equal(await page.textContent('#more-pulls'), 'Try again');
    await page.fill('#pr', '21');
    await page.press('#pr', 'Enter');
    assert.equal(await page.textContent('.story h1'), post.title);

    // Amend the exact reviewed revision, keeping the original author and fork image.
    await page.click('#review-edit');
    const editor = new URL(page.url());
    assert.equal(editor.origin + editor.pathname, site + 'blog/write.html');
    assert.deepEqual(Object.fromEntries(editor.searchParams), {edit: post.id, pr: '21', head: sha});
    const proposal = {kind: 'blog', action: 'amend', pr: 21, head: sha};
    const original = {id: post.id, sha: article.sha};
    const endpoint = await page.getAttribute('#workspace', 'data-endpoint');
    const prepare = new URL('/api/prepare', endpoint).href;
    const calls = [];
    const headers = {'Access-Control-Allow-Origin': new URL(site).origin};
    let denied = true;
    async function amend(route) {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fallback();
      if (denied) return route.fulfill({headers, status: 403, json: {error: 'Write access required.'}});
      const body = request.postDataJSON();
      calls.push({url: request.url(), auth: request.headers().authorization, body});
      const json = request.url() === prepare
        ? {original, source: post.content, raw: raw.slice(0, -1).replace(sha, body.head), author: contributor.login}
        : {number: 21};
      return route.fulfill({headers, json});
    }
    await page.route(prepare, amend);
    await page.route(endpoint, amend);
    try {
      await page.click('#sign-in');
      await page.locator('#submit-status').filter({hasText: 'Write access required.'}).waitFor();
      assert.ok(await page.isHidden('#compose') && await page.isHidden('#proof-panel'));
      denied = false;
      await page.click('#sign-out');
      await page.locator('#submit-status').filter({hasText: 'Signed out'}).waitFor();
      await page.click('#sign-in');
      await page.locator('#compose').waitFor();
      assert.deepEqual(calls, [{url: prepare, auth: 'Bearer test-session', body: proposal}]);
      assert.equal(await page.inputValue('#headline'), post.title);
      assert.equal(await page.inputValue('#author'), contributor.login);
      assert.equal(await page.getAttribute('#cover img', 'src'), raw + image);
      assert.match(await page.textContent('.ql-editor'), /A <literal> note/);
      await page.fill('#headline', 'Revised article');
      await page.getByText('Saved in this browser', {exact: true}).waitFor();
      // A different reviewed commit of the same PR must not restore that draft.
      const fresh = new URL(editor);
      fresh.searchParams.set('head', 'c'.repeat(40));
      await page.goto(fresh.href);
      await page.click('#sign-in');
      await page.locator('#compose').waitFor();
      assert.equal(await page.inputValue('#headline'), post.title);
      await page.goto(editor.href);
      await page.click('#sign-in');
      await page.getByText('Draft restored from this browser', {exact: true}).waitFor();
      await page.click('#preview');
      assert.equal(await page.textContent('#review h1'), 'Revised article');
      await page.click('#submit');
      await page.locator('#sent').waitFor();
      const submits = calls.filter(call => call.url === endpoint);
      assert.equal(submits.length, 1);
      const {article: edited, ...rest} = submits[0].body;
      assert.equal(submits[0].auth, 'Bearer test-session');
      assert.deepEqual(rest, {...proposal, token: 'test'});
      assert.deepEqual(edited.original, original);
      assert.equal(edited.title, 'Revised article');
      assert.equal(edited.author, contributor.login);
      assert.equal(edited.cover.src, image.split('/').pop());
      assert.equal(await page.getAttribute('#sent a', 'href'), pullURL);
    } finally {
      await page.unroute(prepare, amend);
      await page.unroute(endpoint, amend);
    }

    for (const permission of [{state: 'closed'}, {state: 'open', maintainer_can_modify: false}]) {
      Object.assign(pull, permission);
      await page.goto(site + 'review/?pr=21');
      assert.equal(await page.textContent('.story h1'), post.title);
      assert.ok(await page.isHidden('#review-edit'));
    }

    // Compare an imported article with Jekyll's output, including its byline
    // and section links. Ignore indentation and the different image hosts.
    const archive = '2026-12-02-the-price-of-centralization-why-pirate-chain-is-building-beyond-centralized-exchanges';
    const archived = {filename: '_posts/' + archive + '.html', status: 'modified'};
    source.set(archived.filename, readFileSync(archived.filename, 'utf8'));
    const layout = () => page.locator('.story').evaluate(story => ({
      byline: [...story.querySelector('.byline').children].map(item => item.textContent.trim()),
      summary: story.querySelector('.summary').textContent,
      sections: [...story.querySelectorAll('.article-contents a')].map(a => a.hash),
      images: [...story.querySelectorAll('img:not([hidden])')].map(img => img.src.split('/').pop()),
      body: story.querySelector('.prose').innerText
    }));
    await page.goto(site + 'blog/' + archive + '/');
    const published = await layout();
    await open(post.branch, [archived]);
    assert.deepEqual(await layout(), published);

    const branch = 'documents/' + 'a'.repeat(24);
    const guide = makePost({
      original: null, title: 'New wiki entry', description: 'First submission.', tags: ['Guides'],
      cover: null, ops: [{insert: 'Proposed text.\n'}]
    }, undefined, {kind: 'documents', user: {login: 'editor', id: 42}});
    const added = {filename: '_documents/' + guide.id + '.html', status: 'added'};
    source.set(added.filename, guide.content);
    source.set(registry.filename, JSON.stringify({...wiki, entries: {...wiki.entries, [guide.id]: wiki.entries['atomic-swaps']}}));
    await open(guide.branch, [added, registry]);
    assert.equal(await page.textContent('.document h1'), guide.title);
    assert.equal(await page.textContent('.document .author'), 'editor');
    assert.match(await page.textContent('.wiki-crumbs'), /Proposed collection/);
    assert.equal(await page.locator('.document time').count(), 0);

    source.set(registry.filename, JSON.stringify(wiki));
    await open(branch, [doc, registry], 'pr=21');
    assert.equal(await page.textContent('.story h1'), 'Proposed guide');
    assert.match(await page.textContent('.wiki-crumbs'), /Proposed collection/);
    await page.locator('.story .swap-diagram').waitFor();
    const destination = wiki.collections.find(group => !group.parent);
    wiki.entries['atomic-swaps'] = destination.slug;
    source.set(registry.filename, JSON.stringify(wiki));
    await open(branch, [registry], 'pr=21&document=atomic-swaps');
    assert.equal(await page.getAttribute('.story', 'data-collection'), destination.slug);

    await open('wiki/' + 'c'.repeat(24), [registry]);
    await page.locator('.wiki-tree').getByText('Proposed collection').waitFor({state: 'attached'});
    await page.locator('.doc-link[href*="document=atomic-swaps"]').click();
    assert.equal(await page.textContent('.story h1'), 'Proposed guide');
    delete wiki.entries['atomic-swaps'];
    source.set(registry.filename, JSON.stringify(wiki));
    await open('documents/remove-atomic-swaps', [{...doc, status: 'removed'}, registry]);
    assert.equal(await page.locator('#review-content .notice a').evaluate(a => a.href), site + 'documents/atomic-swaps/');
    assert.equal(await page.locator('.doc-link[href*="document=atomic-swaps"]').count(), 0);

    source.set(article.filename, post.content + '<svg onload="window.untrusted = true"></svg>\n');
    await open(post.branch, [article]);
    await page.locator('#review-error').waitFor();
    assert.match(await page.textContent('#review-error'), /unsupported formatting/);
    assert.equal(await page.isVisible('.story'), false);
    assert.equal(await page.evaluate(() => window.untrusted), undefined);
    console.log('Verified open PRs, manual lookup, fork previews, maintainer edits, wiki changes and rejection of unsupported HTML.');
  } finally {
    await page.unroute(github);
  }
};
