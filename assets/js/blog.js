const pageSize = 9; // One lead and four pairs of cards.
const filters = document.querySelector('#filters');
const search = filters.querySelector('input');
const topics = filters.querySelector('[name="tag"]');
const years = filters.querySelector('[name="year"]');
const results = document.querySelector('.archive-results');
const clear = document.querySelector('#clear-filters');
const pagination = document.querySelector('#pagination');
const pages = pagination.querySelector('select');
const previous = document.querySelector('#previous-page');
const next = document.querySelector('#next-page');

const articles = [...document.querySelectorAll('.entry')].map(entry => ({
  entry,
  text: [...entry.querySelectorAll('.byline, h2, p, .topics')]
    .map(part => part.textContent).join(' ').toLowerCase().replace(/\s+/g, ' '),
  year: entry.querySelector('time').dateTime.slice(0, 4),
  tags: [...entry.querySelectorAll('.topics a')].map(tag => tag.textContent)
}));

function showPage(requested = 1, replace = false) {
  const query = search.value.trim().toLowerCase();
  const matches = articles.filter(({text, year, tags}) =>
    (!years.value || year === years.value) && (!topics.value || tags.includes(topics.value)) && text.includes(query));
  const total = matches.length;
  const last = Math.max(1, Math.ceil(total / pageSize));
  const page = Number.isInteger(requested) ? Math.max(1, Math.min(requested, last)) : 1;
  const start = (page - 1) * pageSize;
  const visible = new Set(matches.slice(start, start + pageSize));
  for (const article of articles) article.entry.hidden = !visible.has(article);

  const range = last > 1 ? (start + 1) + '–' + (start + visible.size) + ' of ' : '';
  document.querySelector('#article-count').textContent = total ? range + total + (total === 1 ? ' article' : ' articles') : '';
  document.querySelector('#no-matches').hidden = total !== 0;
  clear.hidden = !query && !topics.value && !years.value;
  pagination.hidden = last === 1;
  if (pages.length !== last) {
    pages.replaceChildren();
    for (let i = 1; i <= last; i++) pages.add(new Option('Page ' + i + ' of ' + last, i));
  }
  pages.value = page;
  previous.disabled = page === 1;
  next.disabled = page === last;

  const url = new URL(location.href);
  for (const field of [search, topics, years]) {
    if (field.value.trim()) url.searchParams.set(field.name, field.value.trim());
    else url.searchParams.delete(field.name);
  }
  if (page > 1) url.searchParams.set('page', page);
  else url.searchParams.delete('page');
  if (url.href !== location.href) {
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
  }
}

function restore() {
  const params = new URLSearchParams(location.search);
  search.value = params.get(search.name) || '';
  for (const field of [topics, years]) {
    field.value = params.get(field.name) || '';
    if (field.selectedIndex < 0) field.selectedIndex = 0;
  }
  showPage(Number(params.get('page')), true);
}

function navigate(page) {
  showPage(page);
  results.querySelector('[role="status"]').focus({preventScroll: true});
  results.scrollIntoView();
}

if (articles.length) {
  for (const year of new Set(articles.map(article => article.year))) years.add(new Option(year, year));
  filters.hidden = results.hidden = false;
  // Keep one history entry for a search instead of one per character.
  let typing = false;
  search.oninput = () => { showPage(1, typing); typing = true; };
  search.onchange = () => { typing = false; };
  years.onchange = topics.onchange = () => showPage();
  clear.onclick = () => {
    search.value = topics.value = years.value = '';
    showPage();
    search.focus();
  };
  previous.onclick = () => navigate(Number(pages.value) - 1);
  next.onclick = () => navigate(Number(pages.value) + 1);
  pages.onchange = () => navigate(Number(pages.value));
  window.addEventListener('popstate', () => { typing = false; restore(); });
  restore();
}
