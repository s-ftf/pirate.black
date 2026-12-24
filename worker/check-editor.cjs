// Exercise the production UI against local files only. Simulate verification
// and the Worker response, then build a real Jekyll site from the submitted post.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

function buildProposal(dir, post, wikiChanges) {
  for (const name of ['_config.yml', '_layouts', '_includes', '_plugins', 'assets', 'blog', 'review', 'documents', '_documents']) {
    fs.cpSync(name, path.join(dir, name), {
      recursive: true, filter: source => source !== path.join('assets', 'img', 'blog')
    });
  }
  fs.mkdirSync(path.join(dir, '_data'));
  fs.copyFileSync('_data/resources.yml', path.join(dir, '_data/resources.yml'));
  for (const change of wikiChanges) fs.writeFileSync(path.join(dir, change.path), change.content);
  fs.mkdirSync(path.join(dir, '_posts'));
  fs.writeFileSync(path.join(dir, '_posts', post.id + '.html'), post.content);
  const proofDir = path.join(dir, 'assets/proofs/blog', post.id);
  fs.mkdirSync(proofDir, {recursive: true});
  fs.writeFileSync(path.join(proofDir, createHash('sha256').update(post.content).digest('hex') + '.asc'), 'test proof');
  for (const [name, bytes] of post.files) {
    fs.mkdirSync(path.join(dir, path.dirname(name)), {recursive: true});
    fs.writeFileSync(path.join(dir, name), bytes);
  }
  execFileSync('bundle', ['exec', 'jekyll', 'build', '--strict_front_matter'], {
    cwd: dir, env: {...process.env, BUNDLE_GEMFILE: path.resolve('Gemfile')}
  });
  return path.join(dir, '_site');
}

async function desktopCards(page) {
  const cards = await page.locator('.entry:visible').evaluateAll(entries => entries.map(entry => ({
    url: entry.querySelector('h2 a').href,
    box: entry.getBoundingClientRect().toJSON(),
    // The image zooms on hover, but its visible frame stays fixed.
    art: entry.querySelector('.entry-art').getBoundingClientRect().toJSON(),
    title: entry.querySelector('h2').getBoundingClientRect().toJSON()
  })));
  assert.ok(cards.length >= 2, 'Expected at least two cards');
  assert.ok(cards.every(({box, art, title}) => box.top === art.top && art.height > 0 &&
    art.top + art.height * .75 <= title.top && title.left > art.left && title.right < art.right),
    'Every card should have a wide cover with its title inset at the bottom');
  const [first, second] = cards;
  assert.ok(first.box.top === second.box.top && first.box.right <= second.box.left,
    'Cards should share a row in separate columns');
  return first.url;
}

async function check() {
  const { makePost } = await import('./post.mjs');
  const site = JSON.parse(fs.readFileSync('worker/wrangler.jsonc')).vars.SITE_URL + '/';
  const endpoint = fs.readFileSync('_config.yml', 'utf8').match(/^submission_url: (.+)$/m)[1];
  let root = '_site', article, submission;
  const user = {login: 'Guest', id: 42};
  const prepare = new URL('/api/prepare', endpoint).href;
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome'});
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'blog-check-'));
  try {
    const page = await browser.newPage({serviceWorkers: 'block'});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('https://challenges.cloudflare.com/turnstile/')) {
        return route.fulfill({contentType: 'text/javascript',
          body: 'window.turnstile = {render(el, opts) { opts.callback("test"); return 1; }, remove() {}}'});
      }
      if (url === site + 'assets/js/github-auth.js') {
        return route.fulfill({contentType: 'text/javascript', body: `
          export async function signIn() {return {login:"Guest", id:42,
            avatar_url:"https://avatars.githubusercontent.com/u/42", session:"test-session"}}
          export async function signOut() {}`});
      }
      if (url === endpoint || url === prepare) {
        const headers = {'Access-Control-Allow-Origin': new URL(site).origin,
          'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST'};
        if (route.request().method() === 'OPTIONS') return route.fulfill({status: 204, headers});
        assert.equal(route.request().headers().authorization, 'Bearer test-session');
        submission = route.request().postDataJSON();
        article = submission.article;
        return route.fulfill({json: url === prepare ? {content: 'test source'} : {number: 41}, headers});
      }
      if (!url.startsWith(site)) return route.abort();
      let file = url.slice(site.length).split('?')[0];
      if (!file || file.endsWith('/')) file += 'index.html';
      return route.fulfill({path: path.join(root, file)});
    });

    await require('./check-reserve.cjs')(page, site);
    await require('./check-review.cjs')(page, site);
    const wordpress = JSON.parse(fs.readFileSync('_data/wordpress.json'));
    const medium = JSON.parse(fs.readFileSync('_data/medium.json'));
    const archived = new Set([...Object.keys(wordpress), ...Object.keys(medium)]);
    await page.goto(site + '#exchanges');
    const trackers = page.locator('.exchange-trackers a');
    assert.equal(await trackers.count(), 3);
    for (const logo of await trackers.locator('img').all()) {
      await logo.scrollIntoViewIfNeeded();
      await logo.evaluate(img => img.decode());
    }
    for (const width of [375, 1280]) {
      await page.setViewportSize({width, height: 800});
      const rects = await trackers.evaluateAll(links => links.map(link => link.getBoundingClientRect().toJSON()));
      assert.ok(rects.every(rect => rect.left >= 0 && rect.right <= width));
      assert.ok(rects.slice(1).every((rect, i) => width === 375
        ? rect.top >= rects[i].bottom : rect.top === rects[i].top && rect.left >= rects[i].right));
    }
    await page.click('.swaps-guide');
    const diagram = page.locator('.swap-diagram');
    await diagram.waitFor();
    for (const width of [1280, 320, 375]) {
      await page.setViewportSize({width, height: 800});
      assert.equal(await diagram.locator('tbody tr:visible').count(), 4);
      await diagram.getByText('Both refund').click();
      assert.equal(await diagram.locator('[data-phase=refund]:visible').count(), 2);
      assert.equal(await diagram.locator('[data-phase=claim]:visible').count(), 0);
      assert.ok(await diagram.evaluate(el => el.scrollWidth <= el.clientWidth && document.body.scrollWidth <= innerWidth));
      await diagram.getByText('Swap completes').click();
      assert.equal(await diagram.locator('[data-phase=claim]:visible').count(), 2);
    }
    await page.locator('.prose a[href$="/documents/pirate-chain-swap-history/"]').click();
    await page.locator('.prose a[href$="/documents/atomic-swaps/"]').waitFor();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    console.log('Verified exchange links, both swap outcomes and the technical guide.');
    await page.goto(site + '#publications');
    const tiles = page.locator('#publications .video-grid > .video-item');
    assert.equal(await tiles.count(), 6);
    assert.equal(await tiles.locator('.video-player [data-video-id]').count(), 3);
    const homepageCards = page.locator('.publication-card');
    assert.deepEqual((await homepageCards.allTextContents()).map(v => v.trim()), ['', '', '']);
    assert.equal(await homepageCards.count(), 3);
    for (const width of [1280, 375]) {
      await page.setViewportSize({width, height: 800});
      const boxes = await homepageCards.evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON()));
      assert.ok(boxes.every(box => box.left >= 0 && box.right <= width));
      assert.ok(boxes.slice(1).every((box, i) => width > 720 ?
        box.top === boxes[i].top && box.left >= boxes[i].right : box.top >= boxes[i].bottom));
    }
    for (const image of await homepageCards.locator('img').all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(img => img.decode());
    }
    const newest = await homepageCards.first().getAttribute('href');
    await homepageCards.first().click();
    await page.locator('.story[data-post]').waitFor();
    assert.equal(new URL(page.url()).pathname, newest);
    await page.setViewportSize({width: 1280, height: 800});
    await page.goto(site + 'blog/');
    assert.ok(await page.isHidden('.archive-results'));
    const first = await desktopCards(page);
    await page.click('#next-page');
    const second = await desktopCards(page);
    assert.notEqual(second, first);
    assert.equal(await page.locator(':focus').getAttribute('href'), new URL(second).pathname);
    await page.selectOption('[name="year"]', '2021');
    const firstInYear = await desktopCards(page);
    assert.notEqual(firstInYear, second);
    await page.fill('[name="q"]', 'pirate post');
    assert.notEqual(await desktopCards(page), firstInYear);
    await page.fill('[name="q"]', 'nonexistent-article-123456');
    assert.ok(await page.isVisible('#no-matches'));
    assert.equal(await page.locator('.entry:visible').count(), 0);
    await page.click('#clear-filters');
    assert.equal(await desktopCards(page), first);
    await page.selectOption('[name="lang"]', 'es');
    assert.equal(new URL(page.url()).searchParams.get('lang'), 'es');
    assert.ok(await page.locator('.entry:visible .entry-copy').evaluateAll(
      cards => cards.length > 0 && cards.every(card => card.lang === 'es')));
    await page.click('#clear-filters');
    assert.equal(await page.inputValue('[name="lang"]'), '');
    await page.selectOption('[name="tag"]', 'Orchard');
    assert.notEqual(await desktopCards(page), first);

    // Thumbnails are a presentation detail. They must keep the original
    // destination and never become uploaded images when editing a post.
    const october = '2026-10-01-pirate-chain-monthly-update-october-2026';
    await page.goto(site + 'blog/' + october.slice(11) + '/');
    const thumb = page.locator('.prose .video-link .video-thumbnail img').first();
    await thumb.scrollIntoViewIfNeeded();
    await thumb.evaluate(img => img.decode());
    const video = await thumb.evaluate(img => ({
      file: img.src, id: new URL(img.closest('a').href).searchParams.get('v'),
      ratio: img.clientWidth / img.clientHeight
    }));
    assert.equal(video.file, site + 'assets/img/youtube/yt-' + video.id + '.jpg');
    assert.ok(Math.abs(video.ratio - 16 / 9) < 0.02);
    assert.equal(await page.locator('iframe').count(), 0);

    await page.setViewportSize({width: 375, height: 800});
    await page.goto(site + 'blog/');
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.click('#next-page');
    assert.equal(new URL(page.url()).searchParams.get('page'), '2');
    await page.selectOption('[name="year"]', '2018');
    const dates = await page.locator('.entry:visible time').evaluateAll(times => times.map(t => t.dateTime));
    assert.ok(dates.length && dates.every(date => date.startsWith('2018-')));
    await page.locator('.entry:visible h2 a').first().click();
    const selectedPost = await page.locator('.story[data-post]').getAttribute('data-post');
    await page.waitForLoadState('load');
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.click('.story-actions .action');
    const editParams = new URL(page.url()).searchParams;
    assert.equal(editParams.get('edit'), selectedPost);
    assert.equal(editParams.get('legacy'), wordpress[selectedPost] ? '1' : null);

    await page.goto(site + 'documents/');
    const wiki = JSON.parse(fs.readFileSync('_data/wiki.json'));
    const ids = fs.readdirSync('_documents').filter(name => name.endsWith('.html')).map(name => name.slice(0, -5));
    assert.equal(await page.locator('.doc-link').count(), ids.length);
    assert.equal(await page.locator('.wiki-folder:visible').count(), 1);
    assert.equal(await page.locator('a[href*="type=document"]:visible').count(), 1);
    assert.equal(await page.locator('.mast a[href*="type=document"]').count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    if (wiki.wallets.length) await page.click('.collections-jump');
    else await page.click('.wiki-drawer summary');
    await page.locator('.wiki-tree').waitFor();
    await page.click('[data-folder="' + wiki.collections.at(-1).slug + '"]');
    assert.ok(await page.isHidden('.wiki-tree'));
    await page.setViewportSize({width: 1280, height: 800});
    await page.locator('.wiki-tree').waitFor();
    for (const {slug} of wiki.collections) {
      await page.click('[data-folder="' + slug + '"]');
      const active = page.locator('.wiki-folder:visible');
      assert.equal(await active.getAttribute('data-collection'), slug);
      assert.equal(await active.locator('.doc-link').count(), Object.values(wiki.entries).filter(v => v === slug).length);
      assert.equal(new URL(page.url()).hash, '#collection/' + slug);
      assert.equal(await active.locator('.action').getAttribute('href'),
        new URL(site).pathname + 'blog/write.html?type=document&collection=' + slug);
    }
    await page.fill('#doc-search input', 'nonexistent-document-xyz');
    assert.equal(await page.locator('.doc-link:visible').count(), 0);
    assert.equal(await page.locator('.wiki-folder:visible').count(), 0);
    await page.click('#reset-search');
    await page.selectOption('#doc-search select', {index: 1});
    assert.ok(await page.locator('.doc-link:visible').count() > 0);
    const selected = (wiki.collections.find(group => group.parent) || wiki.collections[0]).slug;
    await page.click('[data-folder="' + selected + '"]');
    assert.equal(await page.inputValue('#doc-search select'), '');
    await page.locator('.wiki-folder:visible .action').click();
    await page.setViewportSize({width: 375, height: 800});
    await page.locator('#collection').waitFor();
    assert.equal(await page.inputValue('#collection'), selected);
    const write = site + 'blog/write.html?type=document';
    await page.fill('#headline', 'A guide');
    await page.fill('#summary', 'A helpful summary.');
    await page.locator('.ql-editor').fill('Follow these steps.');
    await page.click('.ql-document');
    await page.selectOption('#document-link', {index: 1});
    await page.click('#link-form [type="submit"]');
    assert.equal(await page.locator('.ql-editor a').count(), 1);
    await page.click('#preview');
    assert.ok(await page.isDisabled('#submit'));
    await page.click('#sign-in');
    await page.click('#proof-panel summary');
    const downloaded = page.waitForEvent('download');
    await page.click('#download-source');
    assert.equal(fs.readFileSync(await (await downloaded).path(), 'utf8'), 'test source');
    await page.click('#submit');
    await page.locator('#sent').waitFor();
    assert.equal(article.author, user.login);
    assert.equal(submission.kind, 'documents');
    assert.equal(submission.action, 'save');
    assert.equal(submission.collection, selected);
    assert.equal(submission.fromCollection, null);
    assert.equal(article.original, null);
    assert.match(makePost(article, undefined, {kind: 'documents'}).content, /href="{{ '\/documents\/[a-z0-9-]+\/' \| relative_url }}"/);
    await page.click('#sign-out');
    assert.ok(await page.isHidden('#account'));

    for (const id of ids) {
      await page.goto(write + '&edit=' + id);
      await page.locator('#compose').waitFor();
      await page.click('#preview');
      await page.click('#sign-in');
      await page.click('#submit');
      await page.locator('#sent').waitFor();
      const source = fs.readFileSync('_documents/' + id + '.html', 'utf8');
      assert.equal(article.original.id, id);
      assert.equal(submission.collection, wiki.entries[id] || null);
      assert.equal(submission.fromCollection, wiki.entries[id] || null);
      const expected = source.replace(/^(?:editor|github)_(?:id|login): .*\n/gm, '');
      assert.ok(makePost(article, undefined, {kind: 'documents'}).content === expected, 'Reopening changed ' + id);
    }
    const ordinary = Object.keys(wiki.entries)[0];
    if (ordinary) {
      await page.goto(site + 'documents/' + ordinary + '/');
      await page.getByText('Propose deletion').click();
      await page.click('#sign-in');
      assert.ok(await page.isDisabled('#submit'));
      await page.check('#confirm-delete');
      await page.click('#submit');
      await page.locator('#sent').waitFor();
      assert.equal(submission.action, 'delete');
      assert.equal(submission.kind, 'documents');
      assert.equal(article.original.id, ordinary);
      assert.deepEqual(Object.keys(article), ['original']);
    }
    console.log('Verified document creation, signing download, deletion and ' + ids.length + ' unchanged edits.');
    await require('./check-management.cjs')(page, site, () => submission);
    const {planMaintenance} = await import('./wiki.mjs');
    const {changes} = planMaintenance(wiki, submission, user, new Map());
    const newWallet = submission.actions.find(change => change.type === 'wallet').slug;

    // Verify real published HTML, including galleries, emoji, tables and links.
    // A proposal without edits must preserve the entire file and its identity.
    for (const id of archived) {
      await page.goto(site + 'blog/write.html?edit=' + id + (wordpress[id] ? '&legacy=1' : ''));
      await page.locator('#compose').waitFor();
      await page.click('#preview');
      await page.locator('#review').waitFor();
      if (id === october) assert.equal(await thumb.getAttribute('src'), video.file);
      const intro = await page.inputValue('#summary');
      assert.ok(intro && await page.isVisible('#review .summary'), 'Missing introduction for ' + id);
      assert.equal(await page.textContent('#review .summary'), intro);
      assert.ok(!(await page.textContent('#review .prose')).trimStart().startsWith(intro), 'Repeated introduction for ' + id);
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), id + ' overflows on mobile');
      await page.click('#sign-in');
      await page.click('#submit');
      await page.locator('#sent').waitFor();
      const source = fs.readFileSync('_posts/' + id + '.html');
      const revision = createHash('sha1').update('blob ' + source.length + '\0').update(source).digest('hex');
      assert.deepEqual(article.original, {id, sha: revision});
      assert.ok(makePost(article).content === source.toString().replace(/^(?:editor|github)_(?:id|login): .*\n/gm, ''), 'Reopening changed ' + id);
    }
    console.log('Verified unchanged edits on ' + archived.size + ' archived posts.');
    await page.setViewportSize({width: 1280, height: 800});
    await page.goto(site + 'blog/write.html');
    await page.fill('#headline', 'A new article');
    assert.equal(await page.locator('#summary').evaluate(el => el.validity.valueMissing), true);
    assert.equal(await page.locator('#summary-label').textContent(), 'Introduction');
    await page.fill('#summary', 'Testing the rich text editor.');
    assert.ok(await page.locator('#author').evaluate(input => input.readOnly));
    await page.fill('#tags', 'News, Guides');
    await page.click('.ql-editor');
    await page.click('.ql-bold');
    await page.keyboard.type('Bold text');
    await page.keyboard.press('Control+b');
    await page.keyboard.type(' with <tags> and {{site.title}}');
    await page.keyboard.press('Enter');
    for (const [button, image, alt] of [['.ql-image', 'mining/pirate-circuit-board.webp', 'Circuit board'],
      ['#cover', 'social/pirate-og-image.png', 'Pirate logo']]) {
      await page.click(button);
      await page.setInputFiles('#file', 'assets/img/' + image);
      await page.locator('#photo-dialog img').waitFor();
      await page.fill('#alt', alt);
      await page.click('#photo-form [type="submit"]');
    }
    await page.getByText('Saved in this browser', {exact: true}).waitFor();
    await page.reload();
    await page.getByText('Draft restored from this browser').waitFor();
    assert.equal(await page.inputValue('#summary'), 'Testing the rich text editor.');
    await page.click('.details [type="submit"]');
    await page.click('#sign-in');
    await page.click('#submit');
    await page.locator('#sent').waitFor();
    const post = makePost(article, '2025-01-02', {user});
    assert.equal(post.files.size, 2);
    assert.match(post.content, /<strong>Bold text<\/strong>/);

    root = buildProposal(dir, post, changes);
    await page.goto(site + 'documents/');
    const card = page.locator('.wallet-guide').first();
    assert.equal(await card.getAttribute('id'), newWallet);
    const guides = await card.locator('.doc-link').evaluateAll(links => links.map(link => link.href));
    assert.equal(guides.length, 3);
    for (const url of guides) {
      await page.goto(url);
      assert.equal(await page.locator('.document').getAttribute('data-wallet'), newWallet);
      assert.equal(await page.getByText('Propose deletion').count(), 0);
      await page.click('.story-actions .action');
      await page.locator('#wallet-title').waitFor();
      assert.equal(await page.inputValue('#wallet-title'), newWallet);
      assert.match(await page.locator('.ql-editor').innerText(), /waiting for a contributor/);
    }
    console.log('Built a new wallet and reopened all three starter guides for editing.');
    await page.goto(site + 'blog/?tag=Guides');
    assert.equal(await page.locator('.entry .github-person img').evaluate(img => img.clientWidth), 24);
    await page.click('.entry h2 a');
    assert.equal(await page.locator('.github-person .author').textContent(), user.login);
    const download = await page.getByText('Signed source').getAttribute('href');
    assert.equal(fs.readFileSync(path.join(root, download.slice(new URL(site).pathname.length)), 'utf8'), post.content);
    await page.click('.story-actions .action');
    await page.setViewportSize({width: 375, height: 800});
    await page.locator('#editor figure img').waitFor();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.equal(await page.getAttribute('#cover img', 'alt'), 'Pirate logo');
    await page.click('#preview');
    await page.click('#sign-in');
    await page.click('#submit');
    await page.locator('#sent').waitFor();
    assert.equal(makePost(article, undefined, {user}).content, post.content);
    await page.reload();
    await page.fill('#headline', 'Retitled');
    await page.click('#editor figure img');
    await page.fill('#alt', 'New description');
    await page.click('#photo-form [type="submit"]');
    await page.click('#cover');
    await page.click('#remove-photo');
    await page.click('#preview');
    await page.click('#sign-in');
    await page.click('#submit');
    await page.locator('#sent').waitFor();
    const edited = makePost(article, undefined, {user});
    assert.equal(edited.id, post.id);
    assert.equal(edited.content, post.content.replace(/^image.*\n/gm, '')
      .replace('Circuit board', 'New description').replace('A new article', 'Retitled'));
    assert.deepEqual(errors, []);
    console.log('Editor verified creation, draft recovery, publication, reopening and targeted edits.');
  } finally {
    await browser.close();
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
