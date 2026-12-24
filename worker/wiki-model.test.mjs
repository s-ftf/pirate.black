import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SubmissionError, metadata } from '../assets/js/article.mjs';
import { plan, slugify, validateWiki, walletIcons, walletOwner, walletSubjects } from '../assets/js/wiki-model.mjs';

const source = {
  wallets: [{slug: 'old', title: 'Old wallet', description: 'The first wallet', icon: walletIcons[1]}],
  collections: [
    {slug: 'guides', title: 'Guides', description: 'Get started', parent: null},
    {slug: 'private', title: 'Privacy', description: 'Privacy guides', parent: 'guides'},
    {slug: 'archive', title: 'Archive', description: 'Historical information', parent: null}
  ],
  entries: {welcome: 'guides', backup: 'private'}
};
const addWallet = {type: 'wallet', action: 'add', slug: 'new', title: 'New wallet', description: 'Try this wallet'};
const addCollection = {type: 'collection', action: 'add', slug: 'help', title: 'Help', description: 'Support', parent: null};
const reject = (...actions) => assert.throws(() => plan(source, actions), SubmissionError);

test('each published document belongs to exactly one collection or wallet', () => {
  const wiki = JSON.parse(readFileSync(new URL('../_data/wiki.json', import.meta.url)));
  assert.equal(validateWiki(wiki), wiki);
  for (const icon of walletIcons) assert.ok(readFileSync(new URL('../assets/img/' + icon, import.meta.url)).length);
  const pages = [...Object.keys(wiki.entries), ...wiki.wallets.flatMap(wallet =>
    walletSubjects.map(subject => wallet.slug + '-' + subject))];
  const documents = readdirSync(new URL('../_documents/', import.meta.url)).filter(file => file.endsWith('.html'));
  assert.deepEqual(pages.map(id => id + '.html').sort(), documents.sort());
});

test('add a wallet at the top with three editable guide pages and stable addresses', () => {
  const initial = structuredClone(source);
  const {wiki, pages, summaries} = plan(source, [addWallet]);
  assert.deepEqual(source, initial);
  assert.deepEqual(wiki.wallets.map(w => w.slug), ['new', 'old']);
  assert.equal(wiki.wallets[0].icon, 'pirate-favicon.svg');
  assert.deepEqual(pages.map(p => p.id), ['new-installation', 'new-usage', 'new-troubleshooting']);
  assert.equal(summaries.length, 1);
  for (const {id, ...info} of pages) {
    assert.equal(walletOwner(wiki, id), wiki.wallets[0]);
    assert.deepEqual(metadata({...info, original: null, author: 'Editor'}, 'documents'), {...info, author: 'Editor'});
  }
  assert.equal(walletOwner(wiki, 'new-other'), undefined);
  assert.equal(walletOwner(wiki, 'other-new-usage'), undefined);
  const updated = plan(wiki, [{...addWallet, action: 'edit', title: 'Renamed wallet', icon: walletIcons[2]}]);
  assert.equal(updated.wiki.wallets[0].icon, walletIcons[2]);
  assert.equal(walletOwner(updated.wiki, 'new-usage').title, 'Renamed wallet');
  assert.equal(wiki.wallets[0].title, 'New wallet');
  assert.deepEqual(updated.pages, []);
});

test('remove a wallet while retaining all three guides in the selected collection', () => {
  const remove = {type: 'wallet', action: 'delete', slug: 'old'};
  reject(remove);
  reject({...remove, moveTo: 'missing'});
  const {wiki, pages} = plan(source, [addCollection, {...remove, moveTo: 'help'}]);
  assert.deepEqual(wiki.wallets, []);
  assert.deepEqual(pages, []);
  for (const subject of walletSubjects) assert.equal(wiki.entries['old-' + subject], 'help');
  assert.throws(() => plan(wiki, [{...addWallet, slug: 'old'}]), SubmissionError);
});

test('create a child, update its name and parent, and promote it without changing entry membership', () => {
  const child = {...addCollection, parent: 'guides'};
  const {wiki} = plan(source, [child]);
  const added = wiki.collections.at(-1);
  assert.equal(added.parent, 'guides');
  const rename = {...child, action: 'edit', title: 'Support', parent: 'archive'};
  const revised = plan(wiki, [rename]).wiki;
  assert.deepEqual(revised.collections.at(-1), {slug: 'help', title: 'Support', description: 'Support', parent: 'archive'});
  const promoted = plan(revised, [{...rename, parent: null}]).wiki;
  assert.equal(promoted.collections.at(-1).parent, null);
  assert.deepEqual(promoted.entries, source.entries);
  assert.equal(added.parent, 'guides');
});

test('remove a populated collection only with an explicit destination and promote its children', () => {
  const remove = {type: 'collection', action: 'delete', slug: 'guides'};
  reject(remove);
  reject({...remove, moveTo: 'guides'});
  reject({...remove, moveTo: 'nonexistent'});
  const {wiki, summaries} = plan(source, [{...remove, moveTo: 'archive'}]);
  assert.deepEqual(wiki.entries, {backup: 'private', welcome: 'archive'});
  assert.deepEqual(wiki.collections.map(item => item.parent), [null, null]);
  assert.match(summaries[0], /1 entry/);
  assert.match(summaries[0], /1 subcollection/);
  const emptied = plan(source, [{...remove, slug: 'archive'}]).wiki;
  assert.equal(emptied.collections.length, 2);
  assert.throws(() => plan({wallets: [], collections: [source.collections[0]], entries: {}}, [remove]), SubmissionError);
});

test('keep the hierarchy flat below root collections and reject orphaned data', () => {
  for (const parent of ['private', 'missing', 'help', '', 42, {toString: false}]) reject({...addCollection, parent});
  const edit = {type: 'collection', action: 'edit', ...source.collections[0]};
  reject({...edit, parent: 'guides'});
  reject({...edit, parent: 'private'});
  reject({...edit, parent: 'archive'});
  reject({...addCollection, title: 'GUIDES'});
  reject({...addCollection, slug: 'guides'});
  reject({...addWallet, slug: 'old'});
  for (const entries of [{bad: 'missing'}, {'old-installation': 'guides'}, {'../test': 'guides'}, {manage: 'guides'}]) {
    assert.throws(() => validateWiki({...source, entries}), SubmissionError);
  }
});

test('reject invalid batches, duplicate changes, missing targets and unexpected fields atomically', () => {
  const initial = structuredClone(source);
  reject();
  reject(...Array.from({length: 21}, (_, i) => ({...addCollection, slug: 'c-' + i, title: 'Topic ' + i})));
  reject(addWallet, {...addWallet, action: 'edit', title: 'Another wallet'});
  reject({...addWallet, action: 'edit'});
  reject({type: 'wallet', action: 'edit', ...source.wallets[0]});
  reject({...addWallet, pages: []});
  reject({...addCollection, moveTo: 'archive'});
  reject({...addCollection, action: 'rename'});
  reject(addCollection, null);
  assert.deepEqual(source, initial);
});

test('reject malformed paths, untrusted markup, dangerous object keys and invalid starter metadata', () => {
  assert.equal(slugify('  Réseau / v2  '), 'reseau-v2');
  assert.equal(slugify('A'.repeat(80)), 'a'.repeat(64));
  assert.equal(slugify('constructor'), 'wiki-constructor');
  for (const slug of ['../old', '__proto__', 'constructor', 'prototype', 'hidden/', 'X', 'a--b', 'a'.repeat(65), 'doc-search', 'collections', 'community', 'resources', 'x-feed']) {
    reject({...addWallet, slug});
  }
  for (const title of [' ', 'a'.repeat(81), '{{ site.data }}', '{% raw %}', '</script>', 'line\nbreak', '\u202eTest']) {
    reject({...addWallet, title});
  }
  reject({...addWallet, title: 'One, Two'});
  reject({...addCollection, description: 'a'.repeat(301)});
  reject({...addWallet, description: '<svg>'});
  reject({...addWallet, icon: '//evil.invalid/a.svg'});
  reject({...addWallet, ...JSON.parse('{"__proto__":{"slug":"guides"}}')});
  assert.throws(() => validateWiki({...source, entries: JSON.parse('{"__proto__":"guides"}')}), SubmissionError);
});
