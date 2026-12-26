import { check, documentId, editableArticle, postId, maxBytes, SubmissionError } from './article.mjs';
import { readSource } from './story-reader.js';
import { addVideoPreviews } from './video-previews.js';
import { showSwapDiagram } from './swap-diagram.js';
import { validateWiki } from './wiki-model.mjs';
import { showWikiIndex, showWikiPage } from './review-wiki.js';

const $ = selector => document.querySelector(selector);
const root = $('#review-content');
const repository = $('#review').dataset.repository;
const pulls = 'https://api.github.com/repos/' + repository + '/pulls';
const params = new URLSearchParams(location.search);

function link(href, text, className = '') {
  const a = document.createElement('a');
  a.href = href;
  a.className = className;
  a.textContent = text;
  return a;
}

async function request(url) {
  const response = await fetch(url, {credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(20000)});
  check(response.status !== 403 && response.status !== 429,
    'GitHub limited requests from this network. Try again later or review the files on GitHub.');
  check(response.ok, 'GitHub could not load this proposal. Check the pull request and try again.');
  check(Number(response.headers.get('content-length')) <= maxBytes, 'This file is too large to preview.');
  return response;
}

async function load(url) {
  const response = await request(url);
  const text = await response.text();
  check(text.length <= maxBytes, 'This file is too large to preview.');
  return text;
}

async function listOpenPulls(page = 1) {
  const list = $('#open-pulls');
  const template = $('#open-pull').content.querySelector('li');
  const status = $('#open-pulls-status');
  const more = $('#more-pulls');
  $('#open-requests').hidden = false;
  more.hidden = true;
  status.textContent = 'Loading open pull requests…';
  try {
    const response = await request(pulls + '?state=open&per_page=20&page=' + page);
    const items = await response.json();
    for (const pull of items) {
      if (!Number.isSafeInteger(pull.number) || pull.state !== 'open') continue;
      const item = document.importNode(template, true);
      const preview = '?pr=' + pull.number;
      item.querySelector('.pull-summary').href = preview;
      item.querySelector('.pull-preview').href = preview;
      item.querySelector('.pull-github').href = 'https://github.com/' + repository + '/pull/' + pull.number;
      item.querySelector('strong').textContent = pull.title;
      item.querySelector('small').textContent = ['#' + pull.number, pull.user && '@' + pull.user.login, pull.draft && 'Draft']
        .filter(Boolean).join(' · ');
      list.append(item);
    }
    status.textContent = list.childElementCount ? '' : 'No open pull requests.';
    more.hidden = !response.headers.get('link')?.includes('rel="next"');
    more.textContent = 'Show more';
    more.onclick = () => listOpenPulls(page + 1);
  } catch {
    status.textContent = 'Could not load open pull requests from GitHub.';
    more.textContent = 'Try again';
    more.onclick = () => listOpenPulls(page);
    more.hidden = false;
  }
}

// The Worker knows the head branch before GitHub assigns a PR number. Look
// it up on the site repository, then pin all content to that PR's head SHA.
async function findPull() {
  const head = params.get('head');
  if (head !== null) {
    check(head.length <= 300 && /^[\w-]+:(blog|documents|wiki)\/[a-z0-9-]+$/.test(head), 'Invalid proposal link.');
    const query = new URLSearchParams({state: 'all', head, base: 'main', per_page: 1});
    const [pull] = JSON.parse(await load(pulls + '?' + query));
    check(pull?.head.label.toLowerCase() === head.toLowerCase(),
      'No matching pull request was found. If it was just submitted, reload this page in a moment.');
    // The listing can omit the file count and maintainer edit permission.
    if (pull.state === 'open' && pull.head.ref.startsWith('blog/') &&
        (pull.changed_files === undefined || pull.maintainer_can_modify === undefined)) {
      return JSON.parse(await load(pulls + '/' + pull.number));
    }
    return pull;
  }
  const number = params.get('pr');
  check(/^[1-9]\d{0,8}$/.test(number), 'Enter a valid pull request number.');
  return JSON.parse(await load(pulls + '/' + number));
}

function showRevision(pull) {
  const url = 'https://github.com/' + repository + '/pull/' + pull.number;
  $('#review-pull').href = url;
  $('#review-pull').textContent = 'PR #' + pull.number + ' ↗';
  const state = pull.merged_at ? 'Merged' : pull.state === 'closed' ? 'Closed' : 'Open';
  $('#review-info span').textContent = state + ' pull request · ' + pull.head.sha.slice(0, 7);
  $('#review-files').href = url + '/files';
  $('#review-info').hidden = false;
  document.title = 'Preview PR #' + pull.number + ' | Pirate Chain';
}

function fillByline(row, data, id, docs) {
  if (!docs) {
    const time = document.createElement('time');
    time.dateTime = id.slice(0, 10);
    time.textContent = new Date(time.dateTime).toLocaleDateString('en-US', {dateStyle: 'long', timeZone: 'UTC'});
    row.append(time);
  }
  function credit(login, userId, name) {
    const label = document.createElement('span');
    label.textContent = name || '@' + login;
    if (name) label.className = 'author';
    if (!login) return label;
    const profile = link('https://github.com/' + login, name ? '' : 'Edited by ', 'github-person');
    const avatar = new Image(24, 24);
    avatar.alt = '';
    avatar.src = 'https://avatars.githubusercontent.com/u/' + userId + '?s=64';
    profile.append(avatar, label);
    return profile;
  }
  row.append(credit(data.github_login, data.github_id, data.author));
  if (data.editor_login) row.append(credit(data.editor_login, data.editor_id));
}

// Match the section anchors created by _plugins/post_revision.rb.
function addContents(prose, docs) {
  const headings = [...prose.querySelectorAll('h2,h3,h4,h5,h6')].filter(h => h.textContent.trim());
  if (headings.length < 4) return;
  const contents = document.createElement('details');
  contents.className = 'article-contents';
  const summary = document.createElement('summary');
  summary.textContent = docs ? 'In this document' : 'In this article';
  const list = document.createElement('ol');
  headings.forEach((heading, index) => {
    const text = heading.textContent.trim();
    const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 72).replace(/-$/, '');
    heading.id = 'section-' + (index + 1) + (slug ? '-' + slug : '');
    const item = document.createElement('li');
    item.append(link('#' + heading.id, text));
    list.append(item);
  });
  contents.append(summary, list);
  prose.before(contents);
}

function renderStory(data, id, docs) {
  // Adopt before resolving document links in the video and image helpers.
  const story = document.importNode($('#review-story').content.querySelector('article'), true);
  story.dataset.post = id;
  story.classList.toggle('document', docs);
  const credits = story.querySelector('.byline');
  fillByline(credits, data, id, docs);
  if (!docs) {
    const medium = JSON.parse($('#review-sources').textContent)?.[id];
    if (medium) {
      story.lang = medium.lang;
      credits.append(link(medium.url, 'Medium edition ↗', 'archive-source'));
    }
  }
  story.querySelector('h1').textContent = data.title;
  story.querySelector('.summary').textContent = data.description;
  const section = docs ? '../documents/' : '../blog/';
  for (const tag of data.tags) story.querySelector('.topics').append(link(section + '?tag=' + encodeURIComponent(tag), tag));
  const prose = story.querySelector('.prose');
  // readSource returns only markup regenerated by the shared article renderer.
  prose.innerHTML = data.html;
  for (const image of prose.querySelectorAll('img')) {
    image.loading = 'lazy';
    image.decoding = 'async';
  }
  addContents(prose, docs);
  if (data.image && (docs || !data.html.includes(data.image))) {
    const cover = new Image();
    cover.className = 'cover';
    cover.src = data.image;
    cover.alt = data.image_alt;
    prose.before(cover);
  }
  addVideoPreviews(prose);
  if (docs && id === 'atomic-swaps') showSwapDiagram(prose);
  return story;
}

async function addSignature(story, data, source, sourceURL, raw, proofs) {
  const signer = data.editor_login || data.github_login;
  if (!signer) return;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  // As on the published page, only link a proof for these exact source bytes.
  const proof = proofs.find(path => path.endsWith('/' + digest + '.asc'));
  if (!proof) return;
  const signature = document.createElement('aside');
  signature.className = 'signature';
  const label = document.createElement('strong');
  label.textContent = 'GPG signature · @' + signer;
  signature.append(label, link(sourceURL, 'Signed source'), link(raw + '/' + proof, 'Signature'),
    link('https://github.com/' + signer + '.gpg', 'Public keys'), link('../blog/contributing.html#verify', 'How to verify'));
  story.append(signature);
}

function reviewLink(id) {
  const url = new URL(location.href);
  url.hash = '';
  url.searchParams.set('document', id);
  return url.href;
}

async function preview() {
  const pull = await findPull();
  const {sha, repo, ref} = pull.head;
  check(Number.isSafeInteger(pull.number) && /^[a-f0-9]{40}$/.test(sha), 'Invalid GitHub revision.');
  showRevision(pull);
  const origin = repo?.full_name || repository;
  check(/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(origin), 'Invalid GitHub repository.');
  const raw = 'https://raw.githubusercontent.com/' + origin + '/' + sha;
  const files = JSON.parse(await load(pulls + '/' + pull.number + '/files?per_page=100'));
  const pages = files.filter(file => /^_(posts|documents)\/[\w-]+\.html$/.test(file.filename));
  const registry = files.some(file => file.filename === '_data/wiki.json');
  const management = registry && ref.startsWith('wiki/');

  // A move can change only the registry, and a signature can be the only
  // addition to an unchanged page. Both still have a readable source file.
  const proofs = files.filter(file => file.status !== 'removed')
    .map(file => file.filename.match(/^assets\/proofs\/(blog|documents)\/([\w-]+)\/[a-f0-9]{64}\.asc$/)).filter(Boolean);
  const proof = proofs[0];
  const page = pages[0];
  const docs = management || (page ? page.filename.startsWith('_documents/') : registry || proof?.[1] === 'documents');
  const wiki = docs && validateWiki(JSON.parse(await load(raw + '/_data/wiki.json')));
  const browseWiki = registry && (management || !page || page.status === 'removed');
  const requested = browseWiki && params.get('document');
  if (browseWiki && !requested && page?.status !== 'removed') return showWikiIndex(root, wiki, reviewLink);
  check(management || pages.length <= 1, 'Several pages changed. Review the individual files on GitHub.');
  const id = requested || page?.filename.split('/')[1].slice(0, -5) || proof?.[2];
  check(id && (docs ? documentId : postId).test(id), 'This pull request has no article or wiki page to preview.');
  if (docs && !requested && page?.status === 'removed') {
    const notice = document.createElement('p');
    notice.className = 'notice';
    const title = JSON.parse($('#review-documents').textContent)[id]?.[0] || id;
    notice.append('This proposal removes ', link('../documents/' + id + '/', title), ' from Pirate Documents.');
    root.append(notice);
    return showWikiIndex(root, wiki, reviewLink);
  }
  const sourceURL = raw + (docs ? '/_documents/' : '/_posts/') + id + '.html';
  const source = await load(sourceURL);
  let data;
  try {
    data = readSource(source, docs ? 'documents' : 'blog', id, raw);
  } catch {
    throw new SubmissionError('This revision uses unsupported formatting. Review the changed files on GitHub.');
  }
  const story = renderStory(data, id, docs);
  const signatures = proofs.filter(match => match[1] === (docs ? 'documents' : 'blog') && match[2] === id);
  if (signatures.length) await addSignature(story, data, source, sourceURL, raw, signatures.map(match => match[0]));
  if (docs) showWikiPage(root, story, wiki, id, browseWiki ? reviewLink : undefined);
  else {
    story.querySelector('.story-actions').hidden = false;
    if (editableArticle(pull, files, repository, 'main')?.id === id) {
      const edit = story.querySelector('#review-edit');
      edit.href = '../blog/write.html?' + new URLSearchParams({edit: id, pr: pull.number, head: sha});
      edit.hidden = false;
    } else if (pull.state === 'open' && repo?.fork && pull.maintainer_can_modify === false) {
      story.querySelector('#review-readonly').hidden = false;
    }
    root.append(story);
  }
  document.title = data.title + ' | ' + document.title;
}

if (params.has('head') || params.has('pr')) {
  $('#review-loading').hidden = false;
  preview().catch(error => {
    $('#review-error').textContent = error instanceof SubmissionError ? error.message :
      'Could not load this preview. Try again or review the changes on GitHub.';
    $('#review-error').hidden = false;
    $('#review-form').hidden = false;
  }).finally(() => { $('#review-loading').hidden = true; });
} else {
  $('#review-form').hidden = false;
  listOpenPulls();
}
