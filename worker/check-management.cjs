const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');

// Use check-editor's local site, GitHub sign-in, Turnstile and submission mocks.
async function checkManagement(page, site, getSubmission) {
  const bytes = readFileSync('_data/wiki.json');
  const revision = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  const {wallets, collections, entries} = JSON.parse(bytes);
  const parent = collections.find(item => !item.parent);
  const originalCount = Object.keys(entries).length + wallets.length * 3;
  const wallet = {type: 'wallet', action: 'add', slug: 'test-wallet', title: 'Test wallet',
    description: 'Test desktop wallet', icon: 'wallets/cli-gold.svg'};
  const collection = {type: 'collection', action: 'add', slug: 'test-guides', title: 'Test guides',
    description: 'Guides for testing', parent: parent.slug};

  await page.goto(site + 'documents/manage/');
  await page.locator('#workspace').waitFor();
  assert.ok(await page.isDisabled('#sign-in'));
  assert.equal(await page.textContent('#page-count'), originalCount + ' pages');
  const changes = page.locator('#actions > li');
  const undoLast = () => changes.last().getByRole('button', {name: 'Undo'}).click();
  for (const change of [wallet, collection]) {
    await page.click('[data-action="add-' + change.type + '"]');
    await page.fill('#title', change.title);
    assert.equal(await page.inputValue('#slug'), change.slug);
    await page.fill('#description', change.description);
    if (change.icon) await page.selectOption('#icon', change.icon);
    else await page.selectOption('#parent', change.parent);
    await page.click('#save');
  }
  await page.reload();
  await page.locator('#workspace').waitFor();
  assert.equal(await changes.count(), 2);
  assert.equal(await page.textContent('#page-count'), originalCount + 3 + ' pages');
  assert.equal(await page.locator('#planned-wallets .preview-row span').first().textContent(), wallet.title);
  const child = page.locator('#planned-collections ul .preview-row').filter({hasText: collection.title});
  assert.ok(await child.isVisible());

  // Retire an existing wallet into the staged collection. Undo must preserve
  // that destination until the transfer itself has been undone.
  if (wallets.length) {
    await page.click('[data-action="delete-wallet"]');
    await page.selectOption('#selected', wallets[0].slug);
    await page.selectOption('#move-to', collection.slug);
    await page.click('#save');
    assert.match(await child.textContent(), /3 pages/);
    await changes.nth(1).getByRole('button', {name: 'Undo'}).click();
    assert.match(await page.textContent('#status'), /Undo dependent changes/);
    assert.equal(await changes.count(), 3);
    await undoLast();
    assert.match(await child.textContent(), /0 pages/);
  }
  await page.click('[data-action="edit-collection"]');
  await page.selectOption('#selected', parent.slug);
  assert.equal(await page.inputValue('#title'), parent.title);
  await page.fill('#title', 'Renamed for testing');
  await page.click('#save');
  assert.match(await page.textContent('#planned-collections'), /Renamed for testing/);
  await undoLast();
  assert.equal(await changes.count(), 2);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));

  await page.click('#sign-in');
  await page.click('#submit');
  await page.locator('#sent').waitFor();
  assert.deepEqual(getSubmission(), {kind: 'wiki', revision, actions: [wallet, collection], token: 'test'});
  assert.match(await page.locator('#sent a').first().getAttribute('href'), /\/pull\/41$/);
  await page.click('#sign-out');
  await page.reload();
  await page.locator('#workspace').waitFor();
  assert.equal(await changes.count(), 0);
  console.log('Verified wiki draft recovery, wallet and collection changes, undo and submission.');
}

module.exports = checkManagement;
