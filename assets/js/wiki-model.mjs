// Shared by the maintenance preview and the Worker. Proposals describe
// ordered changes. Only the Worker maps the result to files in Git.
import { check, documentId } from './article.mjs';

export const walletSubjects = Object.freeze(['installation', 'usage', 'troubleshooting']);
export const walletIcons = Object.freeze([
  'pirate-favicon.svg',
  'stashi/stashi-gold-mark.svg',
  'wallets/treasure-chest-gold.svg',
  'wallets/cli-gold.svg',
  'wallets/paper-wallet-gold.svg'
]);

const reserved = new Set(['constructor', 'prototype']);
// Wallet slugs are also fragment identifiers on the library page.
const libraryIds = new Set(['main', 'doc-search', 'wallet-guides', 'reset-search', 'video-images',
  'collections', 'community', 'resources', 'x-feed']);

export function slugify(title) {
  const slug = title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-|-$/g, '');
  return reserved.has(slug) ? 'wiki-' + slug : slug;
}

export function walletOwner(wiki, id) {
  return wiki.wallets.find(wallet => walletSubjects.some(subject => id === wallet.slug + '-' + subject));
}

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function fields(value, allowed) {
  check(record(value) && Object.keys(value).every(key => allowed.includes(key)), 'Unexpected wiki fields.');
}

function slug(value) {
  check(typeof value === 'string' && value.length <= 64 && documentId.test(value) && !reserved.has(value),
    'Use a unique slug of up to 64 lowercase letters, numbers and single hyphens.');
}

function plain(value, limit, label) {
  check(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029\ufffe\uffff<>]|\{[{%]/u.test(value),
    'Use plain text on one line for the ' + label + ' (up to ' + limit + ' characters).');
  return value.trim();
}

function validateItems(items, wallet) {
  const bySlug = new Map();
  const names = new Set();
  for (const item of items) {
    fields(item, ['slug', 'title', 'description', wallet ? 'icon' : 'parent']);
    slug(item.slug);
    check(!bySlug.has(item.slug), 'This slug is already in use.');
    bySlug.set(item.slug, item);
    const title = plain(item.title, 80, 'title');
    plain(item.description, 300, 'description');
    if (wallet) {
      check(!libraryIds.has(item.slug), 'Choose a wallet slug that is not already a section of the library.');
      check(walletIcons.includes(item.icon), 'Choose a wallet icon from the list.');
      check(!title.includes(','), 'Use a wallet name without commas so it can be used as a topic.');
    } else if (item.parent !== null) {
      slug(item.parent);
    }
    const key = (item.parent || '') + '/' + title.toLowerCase();
    check(!names.has(key), 'That name is already in use at this level.');
    names.add(key);
  }
  return bySlug;
}

export function validateWiki(wiki) {
  fields(wiki, ['wallets', 'collections', 'entries']);
  check(Array.isArray(wiki.wallets) && Array.isArray(wiki.collections) && record(wiki.entries),
    'Missing wiki data.');
  check(wiki.collections.length, 'Keep at least one collection.');
  validateItems(wiki.wallets, true);
  const collections = validateItems(wiki.collections, false);
  for (const item of wiki.collections) {
    check(item.parent === null || collections.get(item.parent)?.parent === null,
      'Choose an existing top-level parent. Collections can only be nested one level deep.');
  }
  const guides = new Set(wiki.wallets.flatMap(wallet => walletSubjects.map(subject => wallet.slug + '-' + subject)));
  for (const [id, owner] of Object.entries(wiki.entries)) {
    check(documentId.test(id) && collections.has(owner), 'Each entry must belong to an existing collection.');
    check(id !== 'manage', 'The address “manage” is reserved for wiki maintenance.');
    check(!guides.has(id), 'A wallet guide already uses the address ' + id + '.');
  }
  return wiki;
}

function starterPages(wallet) {
  return walletSubjects.map(subject => ({
    id: wallet.slug + '-' + subject,
    title: wallet.title + ' ' + subject,
    description: 'Help write the ' + subject + ' guide for ' + wallet.title + '.',
    tags: ['Wallets', wallet.title, subject[0].toUpperCase() + subject.slice(1)]
  }));
}

// Removing a card or collection never deletes a document. Reassign the
// existing URLs and lift child collections to the top level.
function retire(wiki, item, wallet, moveTo) {
  const ids = wallet ? walletSubjects.map(subject => item.slug + '-' + subject) :
    Object.keys(wiki.entries).filter(id => wiki.entries[id] === item.slug);
  let summary = 'Remove ' + (wallet ? 'wallet ' : 'collection ') + item.title + '.';
  if (ids.length) {
    const destination = wiki.collections.find(collection => collection.slug === moveTo);
    check(destination && destination !== item, 'Choose another collection for the existing documents.');
    for (const id of ids) wiki.entries[id] = moveTo;
    summary += ' Move ' + ids.length + (ids.length === 1 ? ' entry' : ' entries') + ' to ' + destination.title + '.';
  } else {
    check(!moveTo, 'This collection has no entries to move.');
  }
  if (!wallet) {
    const children = wiki.collections.filter(child => child.parent === item.slug);
    for (const child of children) child.parent = null;
    if (children.length) summary += ' Promote ' + children.length + (children.length === 1 ? ' subcollection.' : ' subcollections.');
  }
  return summary;
}

export function plan(source, actions) {
  validateWiki(source);
  check(Array.isArray(actions) && actions.length >= 1 && actions.length <= 20, 'Include 1 to 20 wiki changes.');
  const wiki = structuredClone(source);
  const pages = [], summaries = [], targets = new Set();
  for (const change of actions) {
    check(record(change) && ['wallet', 'collection'].includes(change.type) &&
      ['add', 'edit', 'delete'].includes(change.action), 'Unknown wiki action.');
    const {type, action} = change;
    const wallet = type === 'wallet';
    const details = action === 'delete' ? ['moveTo'] : ['title', 'description', wallet ? 'icon' : 'parent'];
    fields(change, ['type', 'action', 'slug', ...details]);
    slug(change.slug);
    const target = type + '/' + change.slug;
    check(!targets.has(target), 'Make only one change to each wallet or collection per proposal.');
    targets.add(target);
    const items = wallet ? wiki.wallets : wiki.collections;
    const index = items.findIndex(item => item.slug === change.slug);
    const old = items[index];
    if (action === 'add') check(!old, 'This ' + type + ' slug is already in use.');
    else check(old, 'Choose an existing ' + type + '.');

    if (action === 'delete') {
      summaries.push(retire(wiki, old, wallet, change.moveTo));
      items.splice(index, 1);
    } else {
      const item = {
        slug: change.slug,
        title: plain(change.title, 80, 'title'),
        description: plain(change.description, 300, 'description')
      };
      if (wallet) {
        item.icon = change.icon === undefined ? old?.icon || walletIcons[0] : change.icon;
      } else {
        item.parent = change.parent === undefined ? old?.parent ?? null : change.parent;
        if (item.parent !== null) slug(item.parent);
      }
      if (action === 'edit') {
        check(Object.keys(item).some(key => old[key] !== item[key]), 'Change at least one field before saving.');
        items[index] = item;
        summaries.push('Edit ' + type + ' ' + old.title + (item.title === old.title ? '.' : ' → ' + item.title + '.'));
      } else if (wallet) {
        items.unshift(item);
        pages.push(...starterPages(item));
        summaries.push('Add wallet ' + item.title + ' and create installation, usage and troubleshooting guides.');
      } else {
        items.push(item);
        summaries.push('Add collection ' + item.title + (item.parent ? ' under ' + item.parent : '') + '.');
      }
    }
    validateWiki(wiki);
  }
  return {wiki, pages, summaries};
}
