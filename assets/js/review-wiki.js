import { check } from './article.mjs';
import { walletOwner, walletSubjects } from './wiki-model.mjs';

const home = '../documents/';

function element(tag, className, ...children) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  item.append(...children);
  return item;
}

function link(href, text, className) {
  const item = element('a', className, text);
  item.href = href;
  return item;
}

function nav(className, label, ...children) {
  const item = element('nav', className, ...children);
  item.setAttribute('aria-label', label);
  return item;
}

function icon(className) {
  const item = element('span', className);
  item.setAttribute('aria-hidden', 'true');
  return item;
}

// Match the two-level tree and child-inclusive counts in _plugins/wiki.rb.
function collections(wiki) {
  const groups = new Map(wiki.collections.map(group => [group.slug, {...group, ids: [], children: []}]));
  for (const group of groups.values()) {
    if (group.parent) groups.get(group.parent).children.push(group);
  }
  for (const [id, slug] of Object.entries(wiki.entries)) groups.get(slug).ids.push(id);
  return groups;
}

function folderLink(group, base, className) {
  const item = link(base + '#collection/' + group.slug, element('span', '', group.title), className);
  item.dataset.folder = group.slug;
  if (!group.parent || className === 'subfolder') item.prepend(icon('folder-icon'));
  const count = group.children.reduce((total, child) => total + child.ids.length, group.ids.length);
  item.append(element('span', 'wiki-count', String(count)));
  return item;
}

function sidebar(wiki, groups, current) {
  const base = current ? home : '';
  const tree = nav('wiki-tree', 'Wiki collections');
  if (current) tree.append(link(home, '← Pirate Documents', 'wiki-return'));
  for (const group of groups.values()) {
    if (group.parent) continue;
    const branch = element('div', 'wiki-branch', folderLink(group, base));
    if (group.children.length) {
      branch.append(element('div', 'wiki-children', ...group.children.map(child => folderLink(child, base))));
    }
    tree.append(branch);
  }
  if (wiki.wallets.length) {
    const wallets = link(base + '#wallet-guides', icon('wallet-icon'), 'wiki-wallet-link');
    wallets.append('Wallet guides', element('span', 'wiki-count', String(wiki.wallets.length * walletSubjects.length)));
    tree.append(wallets);
  }
  const drawer = element('details', 'wiki-drawer', element('summary', '', 'Collections'), tree);
  const side = element('aside', 'wiki-sidebar', drawer, link('../blog/contributing.html', 'Writing guide', 'wiki-help'));
  side.id = 'collections';
  const compact = matchMedia('(max-width: 800px)');
  function update() {
    const selected = current || location.hash || tree.querySelector('[data-folder]').hash;
    drawer.open = !compact.matches || location.hash === '#collections';
    for (const item of tree.querySelectorAll('a')) {
      if (item.hash === selected) item.setAttribute('aria-current', 'location');
      else item.removeAttribute('aria-current');
    }
  }
  compact.addEventListener('change', update);
  if (!current) window.addEventListener('hashchange', update);
  update();
  return side;
}

function guides(wallet, reviewLink, current) {
  return walletSubjects.map(subject => {
    const id = wallet.slug + '-' + subject;
    const name = subject[0].toUpperCase() + subject.slice(1);
    if (id === current) {
      const label = element('span', '', name);
      label.setAttribute('aria-current', 'page');
      return label;
    }
    const item = link(reviewLink(id), name, current ? '' : 'doc-link');
    if (!current) item.append(element('span', '', '→'));
    return item;
  });
}

export function showWikiPage(root, story, wiki, id, reviewLink = slug => home + slug + '/') {
  const groups = collections(wiki);
  const wallet = walletOwner(wiki, id);
  const group = groups.get(wiki.entries[id]);
  check(wallet || group, 'This document has no location in the proposed wiki.');
  const section = wallet ? '#wallet-guides' : '#collection/' + group.slug;
  const crumbs = nav('wiki-crumbs', 'Document location', link(home, 'Pirate Documents'));
  if (group?.parent) crumbs.append(link(home + '#collection/' + group.parent, groups.get(group.parent).title));
  const back = home + (wallet ? '#' + wallet.slug : section);
  crumbs.append(link(back, (wallet || group).title));
  story.prepend(element('div', 'story-actions', crumbs));
  if (wallet) {
    story.dataset.wallet = wallet.slug;
    const name = element('strong', '', wallet.title);
    name.style.maxWidth = '100%';
    story.append(nav('wallet-series', wallet.title + ' guides', name, ...guides(wallet, reviewLink, id)));
  } else story.dataset.collection = group.slug;
  story.append(nav('story-actions', 'Document actions', link(back, '← ' + (wallet ? 'Wallet guides' : group.title))));
  root.append(element('div', 'wiki-reader', sidebar(wiki, groups, section), story));
}

export function showWikiIndex(root, wiki, reviewLink) {
  const library = element('section', 'library', element('header', 'library-header',
    element('div', '', element('h1', '', 'Pirate Documents'),
      element('p', '', 'Wallet manuals, practical guides and technical references for Pirate Chain.'))));
  if (wiki.wallets.length) {
    const grid = element('div', 'wallet-grid');
    for (const wallet of wiki.wallets) {
      const image = new Image(38, 38);
      image.alt = '';
      image.src = '../assets/img/' + wallet.icon;
      grid.append(element('div', 'wallet-guide',
        element('div', 'wallet-heading', image, element('h3', '', wallet.title)),
        element('p', '', wallet.description), element('div', '', ...guides(wallet, reviewLink))));
    }
    const heading = element('div', 'wallet-title', element('h2', '', 'Wallet guides'),
      link('#collections', 'Collections ↓', 'collections-jump'));
    const wallets = element('section', 'wallet-guides', heading, grid);
    wallets.id = 'wallet-guides';
    library.append(wallets);
  }

  // Structural proposals move existing documents without changing their text.
  // Use the site's catalog for labels so opening this view needs no per-page fetches.
  const catalog = JSON.parse(document.getElementById('review-documents')?.textContent || '{}');
  const title = id => catalog[id]?.[0] || id;
  const groups = collections(wiki);
  const panes = element('div', 'wiki-panes');
  const first = wiki.collections.find(group => !group.parent).slug;
  for (const group of groups.values()) {
    const folder = element('section', 'wiki-folder');
    folder.id = 'collection/' + group.slug;
    folder.dataset.collection = group.slug;
    folder.tabIndex = -1;
    if (group.slug === first) folder.classList.add('default-folder');
    if (group.parent) folder.append(link('#collection/' + group.parent, '← ' + groups.get(group.parent).title, 'wiki-parent'));
    folder.append(element('div', 'wiki-toolbar', element('h2', '', group.title)), element('p', '', group.description));
    for (const child of group.children) {
      const subfolder = folderLink(child, '', 'subfolder');
      subfolder.append(element('span', '', '→'));
      folder.append(subfolder);
    }
    const list = element('div', 'doc-list');
    for (const id of group.ids.sort((a, b) => title(a).localeCompare(title(b)))) {
      const copy = element('div', '', element('h3', '', title(id)));
      if (catalog[id]?.[1]) copy.append(element('p', '', catalog[id][1]));
      const item = link(reviewLink(id), copy, 'doc-link');
      item.append(element('span', '', '→'));
      list.append(item);
    }
    if (!group.ids.length && !group.children.length) list.append(element('p', 'empty-collection', 'No entries yet.'));
    folder.append(list);
    panes.append(folder);
  }
  library.append(element('div', 'wiki-explorer', sidebar(wiki, groups), panes));
  root.append(library);
}
