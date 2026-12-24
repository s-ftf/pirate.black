const drawer = document.querySelector('.wiki-drawer');
const compact = matchMedia('(max-width: 800px)');
function resize() {
  drawer.open = !compact.matches || location.hash === '#collections';
}
resize();
compact.addEventListener('change', resize);

const search = document.getElementById('doc-search');
if (search) setupLibrary();

function setupLibrary() {
  const query = search.querySelector('input');
  const topic = search.querySelector('select');
  const results = document.querySelector('.wiki-results');
  const list = results.querySelector('.doc-list');
  const wallets = document.querySelector('.wallet-guides');
  const folders = [...document.querySelectorAll('.wiki-folder')];
  const navigation = document.querySelectorAll('[data-folder]');
  const defaultFolder = document.querySelector('.default-folder') || folders[0];
  const items = [...document.querySelectorAll('.doc-link')].map(link => {
    const tags = JSON.parse(link.dataset.tags);
    const title = link.dataset.title || link.querySelector('h3').textContent;
    const description = link.dataset.description || link.querySelector('p').textContent;
    const group = link.dataset.wallet || link.closest('.wiki-folder').querySelector('h2').textContent;
    const text = [title, description, group, ...tags].join(' ').toLowerCase();
    return {href: link.href, title, description, group, text, tags};
  });

  function resultRow(item) {
    const link = document.createElement('a');
    link.href = item.href;
    link.className = 'doc-link';
    const text = document.createElement('div');
    for (const [tag, content] of [['small', item.group], ['h3', item.title], ['p', item.description]]) {
      const part = document.createElement(tag);
      part.textContent = content;
      text.append(part);
    }
    const arrow = document.createElement('span');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    link.append(text, arrow);
    return link;
  }

  function display() {
    const words = query.value.trim().toLowerCase().split(/\s+/);
    const filtering = Boolean(topic.value || words[0]);
    const target = folders.find(section => '#' + section.id === location.hash) || defaultFolder;
    if (wallets) wallets.hidden = filtering;
    for (const folder of folders) folder.hidden = filtering || folder !== target;
    for (const link of navigation) {
      if (!filtering && link.dataset.folder === target.dataset.collection) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    results.hidden = !filtering;
    if (filtering) {
      const found = items.filter(item => (!topic.value || item.tags.includes(topic.value)) &&
        words.every(word => item.text.includes(word)));
      results.querySelector('h2').textContent = !found.length ? 'No matching documents' :
        found.length + (found.length === 1 ? ' result' : ' results');
      list.replaceChildren(...found.map(resultRow));
    } else list.replaceChildren();
  }

  function filter() {
    const url = new URL(location.href);
    for (const [key, value] of [['q', query.value.trim()], ['tag', topic.value]]) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null, '', url);
    display();
  }

  function restore() {
    if (location.hash === '#collections') drawer.open = true;
    const params = new URLSearchParams(location.search);
    query.value = params.get('q') || '';
    topic.value = params.get('tag') || '';
    if (topic.selectedIndex < 0) topic.selectedIndex = 0;
    display();
  }
  document.querySelector('.collections-jump')?.addEventListener('click', () => { drawer.open = true; });
  query.oninput = topic.onchange = filter;
  document.getElementById('reset-search').onclick = () => {
    topic.value = query.value = '';
    filter();
    query.focus();
  };
  // Native hashes remain bookmarkable and usable without JavaScript. Move
  // the viewport to the selected folder after revealing previously hidden rows.
  document.querySelector('.wiki-explorer').addEventListener('click', event => {
    const link = event.target.closest('a[href*="#collection/"], .wiki-wallet-link');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
    event.preventDefault();
    if (link.href !== location.href) history.pushState(null, '', link.href);
    restore();
    if (compact.matches) drawer.open = false;
    const destination = document.getElementById(link.hash.slice(1));
    destination?.focus({preventScroll: true});
    destination?.scrollIntoView({block: 'start'});
  });
  window.addEventListener('popstate', restore);
  window.addEventListener('hashchange', restore);
  search.hidden = false;
  restore();
  document.querySelector('.wiki-panes').classList.add('interactive');
}
