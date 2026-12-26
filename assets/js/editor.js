import { signIn, signOut } from './github-auth.js';
import { documentId, postId, metadata, photoName, renderBody, maxBytes, maxUploads, introductionLimit, checkImageCount, check, linkURL } from './article.mjs';
import { choosePhoto, registerEmbeds } from './editor-images.js';
import { editBlock, registerBlocks } from './editor-blocks.js';
import { readPhoto, readProse, readSource } from './story-reader.js';
import { showSwapDiagram } from './swap-diagram.js';
import { addVideoPreviews } from './video-previews.js';

const $ = selector => document.querySelector(selector);
const settings = $('#workspace').dataset;
const query = new URLSearchParams(location.search);
const edit = query.get('edit');
const docs = query.get('type') === 'document';
const kind = docs ? 'documents' : 'blog';
const amendment = query.has('pr') || query.has('head')
  ? {kind, action: 'amend', pr: Number(query.get('pr')), head: query.get('head')} : null;
const deleting = docs && !!edit && query.get('action') === 'delete';
const wordpress = !docs && edit && query.get('legacy') === '1';
const collection = $('#collection');
const wallet = $('#wallet-title');
const requested = docs && !edit ? query.get('collection') || '' : '';
const initialCollection = documentId.test(requested) ? requested : '';
// Opening New entry in another collection must not replace an existing draft.
const draftId = edit ? (docs ? 'edit:' : '') + edit : initialCollection ? 'new:' + initialCollection : 'new';
const draftKey = settings.base + ':' + kind + '-draft:' +
  (amendment ? 'pr:' + amendment.pr + ':' + amendment.head : draftId);
let folder = settings.base + '/assets/img/' + kind + '/' + edit + '/';
const imageURL = src => photoName.test(src) ? folder + src : src;
const form = $('#article-form');
const summary = $('#summary');
const status = $('#save-status');
const error = $('#form-error');
const preview = $('#preview');
const submit = $('#submit');
const result = $('#submit-status');
let account, loginRequest, sending = false;
let editor, cover, published, original = null, saveTimer, token, widget, pending;

function canSubmit() {
  return location.protocol === 'https:' && location.origin + settings.base === settings.site && !!settings.endpoint && !!settings.key;
}

// Check maintainer access before composing, then check it again on the Worker
// at save time. No draft or published article is substituted for a stale PR.
function requestSubmission() {
  check(!docs && postId.test(edit) && /^[1-9]\d{0,8}$/.test(query.get('pr')) &&
    /^[a-f0-9]{40}$/.test(amendment.head), 'Invalid submission link.');
  const label = 'PR #' + amendment.pr;
  document.title = 'Edit submission · ' + label + ' | Pirate Chain';
  $('#submit-heading').textContent = 'Edit submission · ' + label;
  $('#submit-intro').textContent = 'Sign in with a GitHub account that has write access to this repository. Saving adds a commit to the existing pull request. Merging is a separate step on GitHub.';
  $('#fork-help').hidden = true;
  $('#loading').hidden = true;
  $('#review').hidden = false;
  $('#review .story').hidden = submit.hidden = preview.hidden = true;
  $('#back').textContent = 'Back to preview';
  $('#back').onclick = () => location.assign(settings.base + '/review/?pr=' + amendment.pr);
  $('#sign-in').disabled = !canSubmit();
  if ($('#sign-in').disabled) result.textContent = 'Open the published site to edit a submission.';
}

async function readSubmission() {
  result.textContent = 'Checking access and loading the submitted article…';
  const {original, source, raw, author} = await send('prepare', amendment);
  check(original?.id === edit && raw?.endsWith('/' + amendment.head), 'Reopen the preview to load this submission.');
  const data = readSource(source, kind, edit, raw);
  folder = raw + '/assets/img/blog/' + edit + '/';
  const cover = data.image ? {src: data.image.slice(folder.length), alt: data.image_alt} : null;
  return {...data, original, author, cover};
}

// Read only the post layout and the exact HTML subset emitted by renderBody.
// Fail closed on unfamiliar markup instead of silently losing a manual edit.
async function readPublished() {
  check(edit && (docs ? documentId : postId).test(edit), 'Invalid page address.');
  const slug = wordpress ? edit.slice(11) : edit;
  const response = await fetch(settings.base + '/' + kind + '/' + slug + '/', {cache: 'no-cache'});
  check(response.ok, 'Could not load this page. Go back and try again.');
  const document = new DOMParser().parseFromString(await response.text(), 'text/html');
  const story = document.querySelector('.story');
  check(story?.dataset.post === edit && story.dataset.revision, 'Could not verify this page.');
  const group = docs ? {collection: story.dataset.collection || null, wallet: story.dataset.wallet || null} : {};
  if (docs) {
    check(Boolean(group.collection) !== Boolean(group.wallet), 'Could not verify the location of this document.');
    check(!deleting || !group.wallet, 'Wallet guides stay with their wallet. Open Manage wiki to propose a wallet change.');
  }
  const image = story.querySelector('.cover');
  return {
    ...group,
    lang: story.lang || 'en',
    original: {id: edit, sha: story.dataset.revision},
    title: story.querySelector('h1').textContent,
    author: story.querySelector('.author').textContent,
    description: story.querySelector('.summary').textContent,
    tags: [...story.querySelectorAll('.topics a')].map(a => a.textContent),
    cover: image ? readPhoto(image, folder) : null,
    ops: readProse(story.querySelector('.prose'), folder, settings.base)
  };
}

function article() {
  return {
    original, title: $('#headline').value, author: published?.author || account?.login || 'GitHub contributor',
    description: summary.value, tags: $('#tags').value.split(',').map(tag => tag.trim()).filter(Boolean),
    cover, ops: editor.getContents().ops
  };
}

// The wiki stores placement separately from article source and signed bytes.
function placement() {
  if (!docs) return {};
  return {collection: published?.wallet ? null : collection.value, fromCollection: published?.collection || null};
}

function showCover(value) {
  cover = value;
  const image = $('#cover img');
  image.hidden = !cover;
  if (cover) {
    image.src = imageURL(cover.src);
    image.alt = cover.alt;
  } else image.removeAttribute('src');
  $('#cover span').textContent = cover ? 'Edit cover' : '＋ Add cover';
}

function showArticle(value) {
  original = value?.original || null;
  $('#headline').lang = summary.lang = editor.root.lang = $('#review .story').lang = published?.lang || 'en';
  if (docs && !published?.wallet) {
    collection.value = value?.collection ?? published?.collection ?? initialCollection;
    if (collection.selectedIndex === -1) collection.selectedIndex = 0;
  }
  $('#headline').value = value?.title || '';
  summary.value = value?.description || '';
  $('#author').value = published?.author || account?.login || '';
  $('#tags').value = value?.tags.join(', ') || '';
  showCover(value?.cover || null);
  editor.setContents(value?.ops || [], 'silent');
  editor.history.clear();
  stats();
}

function stats() {
  $('#summary-count').textContent = summary.value.length + ' / ' + summary.maxLength;
  const words = editor.getText().match(/\S+/g)?.length || 0;
  const existingPhotos = editor.root.querySelectorAll('figure img[data-name]').length;
  const existingInline = existingPhotos + editor.root.querySelectorAll('img.article-emoji').length;
  const uploads = editor.root.querySelectorAll('figure').length - existingPhotos +
    Number(!!cover && !photoName.test(cover.src));
  $('#word-count').textContent = words + (words === 1 ? ' word' : ' words');
  $('#image-count').textContent = uploads + ' / ' + maxUploads + ' new images';
  return {uploads, existingInline};
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.setItem(draftKey, JSON.stringify({...article(), ...placement()}));
    status.textContent = 'Saved in this browser';
  } catch {
    status.textContent = 'Draft not saved. Browser storage is full or unavailable.';
  }
}

function changed() {
  stats();
  error.textContent = '';
  clearTimeout(saveTimer);
  status.textContent = 'Saving…';
  saveTimer = setTimeout(save, 450);
}

function withURL(value) {
  return value && {...value, url: imageURL(value.src)};
}

function editEmbed(type, index, existing, droppedFile) {
  function update(value) {
    const Delta = Quill.import('delta');
    const change = new Delta().retain(index);
    if (existing) change.delete(1);
    if (value) change.insert({[type]: value});
    editor.updateContents(change, 'user');
    editor.setSelection(index + Number(!!value), 0);
  }
  if (type === 'photo') choosePhoto(withURL(existing), update, {droppedFile});
  else editBlock(type, existing, update);
}

function insertDocument() {
  const range = editor.getSelection(true);
  const selected = editor.getText(range.index, range.length);
  if (selected.includes('\n') || selected.length !== range.length || selected.length > 300) {
    error.textContent = 'Select up to 300 characters on one line, or place the cursor where the link belongs.';
    error.scrollIntoView({block: 'center'});
    return;
  }
  const dialog = $('#link-dialog');
  const guide = $('#document-link');
  guide.selectedIndex = 0;
  $('#link-label-text').value = selected;
  $('#cancel-link').onclick = () => dialog.close();
  $('#link-form').onsubmit = event => {
    event.preventDefault();
    const text = $('#link-label-text').value.trim() || guide.selectedOptions[0].textContent;
    const Delta = Quill.import('delta');
    dialog.close();
    editor.updateContents(new Delta().retain(range.index).delete(range.length)
      .insert(text, {link: linkURL(guide.value)}), 'user');
    editor.setSelection(range.index + text.length, 0);
    editor.format('link', false, 'silent');
  };
  dialog.showModal();
}

function initEditor() {
  registerEmbeds(imageURL);
  registerBlocks();
  editor = new Quill('#editor', {
    theme: 'snow',
    placeholder: docs ? 'Start writing…' : 'Continue where your introduction ends…',
    formats: ['header', 'bold', 'italic', 'underline', 'strike', 'code', 'script', 'link', 'blockquote', 'list',
      'photo', 'divider', 'table', 'youtube', 'emoji'],
    modules: {
      toolbar: {container: '#toolbar', handlers: {
        document: insertDocument,
        image() { editEmbed('photo', editor.getSelection(true).index); },
        table() { editEmbed('table', editor.getSelection(true).index); },
        youtube() { editEmbed('youtube', editor.getSelection(true).index); },
        divider() {
          const {index} = editor.getSelection(true);
          editor.insertEmbed(index, 'divider', true, 'user');
          editor.setSelection(index + 1, 0);
        }
      }},
      uploader: {
        mimetypes: ['image/jpeg', 'image/png', 'image/webp'],
        handler(range, files) { editEmbed('photo', range.index, null, files[0]); }
      }
    }
  });
  editor.root.setAttribute('aria-labelledby', 'body-label');
  editor.root.setAttribute('aria-required', 'true');
  editor.root.setAttribute('role', 'textbox');
  editor.root.setAttribute('aria-multiline', 'true');
  $('#undo').onclick = () => editor.history.undo();
  $('#redo').onclick = () => editor.history.redo();
  for (const button of $('#toolbar').querySelectorAll('button')) button.setAttribute('aria-label', button.title);
  function selectEmbed(event) {
    const node = event.target.closest('figure, .article-table, .article-video');
    if (!node) return;
    event.preventDefault();
    const blot = Quill.find(node);
    const type = blot.statics.blotName;
    editEmbed(type, editor.getIndex(blot), blot.value()[type]);
  }
  editor.root.addEventListener('click', selectEmbed);
  editor.root.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') selectEmbed(event);
  });
  $('#cover').onclick = () => choosePhoto(withURL(cover), value => { showCover(value); changed(); }, {cover: true});
}

function editView() {
  $('#review').hidden = true;
  $('#compose').hidden = false;
  preview.textContent = 'Preview';
  submit.disabled = true;
  pending = null;
  loginRequest?.abort();
  resetVerification();
  window.scrollTo(0, 0);
}

function review(forSubmission) {
  const input = article();
  if (forSubmission) metadata(input, kind);
  const {uploads, existingInline} = stats();
  checkImageCount(uploads, existingInline);
  const html = renderBody(input.ops, imageURL);
  check(new Blob([JSON.stringify(input)]).size < maxBytes - 2200, 'Article exceeds 4 MB. Remove an image or use smaller files.');
  $('#review .prose').innerHTML = html;
  addVideoPreviews($('#review .prose'));
  if (docs && edit === 'atomic-swaps') showSwapDiagram($('#review .prose'));
  $('#review h1').textContent = input.title || 'Untitled';
  $('#review .author').textContent = input.author || 'Author';
  $('#review .summary').textContent = input.description;
  $('#review time').hidden = docs;
  if (docs) {
    const group = published?.wallet ? wallet : collection;
    $('#review-collection').hidden = !group.value;
    $('#review-collection').textContent = group.selectedOptions[0].textContent;
  }
  if (!docs) $('#review time').textContent = new Date(edit ? edit.slice(0, 10) : Date.now())
    .toLocaleDateString('en-US', {dateStyle: 'long', timeZone: 'UTC'});
  $('#review .topics').replaceChildren(...input.tags.map(tag => {
    const span = document.createElement('span');
    span.textContent = tag;
    return span;
  }));
  const image = $('#review .cover');
  image.hidden = !input.cover || (!docs && html.includes(imageURL(input.cover.src)));
  if (input.cover) {
    image.src = imageURL(input.cover.src);
    image.alt = input.cover.alt;
  }
  preview.textContent = 'Back to editor';
  $('#review').hidden = false;
  $('#compose').hidden = true;
  result.textContent = '';
  $('#sign-in').disabled = submit.disabled = true;
  if (forSubmission) $('.submit-panel').scrollIntoView({block: 'center'});
  else window.scrollTo(0, 0);
  try {
    metadata(input, kind);
    if (docs && !published?.wallet) check(collection.value, 'Choose a collection before submitting.');
    if (edit) check(original.sha === published.original.sha, 'The published page changed. Save your text, discard this draft and apply your changes to the latest version.');
    if (!canSubmit()) {
      result.textContent = 'Local preview only. Open the published editor to submit a pull request.';
      return;
    }
    pending = amendment ? {...amendment, article: input} :
      {kind, article: deleting ? {original} : input, action: deleting ? 'delete' : 'save', ...placement()};
    updateAccount();
  } catch (err) {
    result.textContent = err.message;
  }
}

function verify() {
  const unavailable = () => {
    token = null;
    enableSubmit();
    result.textContent = 'Verification failed. Refresh the page and try again.';
  };
  function render() {
    if (!pending || !account || widget !== undefined) return;
    widget = turnstile.render('#verification', {
      sitekey: settings.key, action: 'blog', theme: 'dark', size: 'flexible',
      callback(value) {
        token = value;
        enableSubmit();
      },
      'expired-callback'() { token = null; enableSubmit(); },
      'error-callback': unavailable
    });
  }
  if (window.turnstile) return render();
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onload = render;
  script.onerror = unavailable;
  document.head.append(script);
}

function resetVerification() {
  token = null;
  if (widget !== undefined) turnstile.remove(widget);
  widget = undefined;
  enableSubmit();
}

function enableSubmit() {
  submit.disabled = sending || !pending || !token || !account || (deleting && !$('#confirm-delete').checked);
}

function updateAccount() {
  resetVerification();
  $('#signature').value = '';
  $('#proof-panel').hidden = !account || !pending || deleting;
  $('#sign-in').hidden = Boolean(account);
  $('#sign-in').disabled = !pending && !(amendment && !published);
  $('#sign-out').hidden = $('#account span').hidden = !account;
  $('#author').value = published?.author || account?.login || '';
  $('#review .author').textContent = $('#author').value || 'GitHub contributor';
  if (pending && !deleting) pending.article.author = $('#review .author').textContent;
  if (account) {
    $('#account img').src = account.avatar_url;
    $('#account strong').textContent = '@' + account.login;
    if (pending) verify();
  }
}

$('#confirm-delete').onchange = enableSubmit;
$('#sign-in').onclick = async () => {
  $('#sign-in').disabled = true;
  result.textContent = 'Complete sign-in in the GitHub window.';
  const request = loginRequest = new AbortController();
  try {
    const user = await signIn(settings.endpoint, request.signal);
    if (request.signal.aborted) return;
    account = user;
    if (amendment && !published) {
      published = await readSubmission();
      await start();
    }
    result.textContent = '';
    updateAccount();
  } catch (err) {
    if (request.signal.aborted) return;
    result.textContent = err.message;
    if (account) updateAccount();
    else $('#sign-in').disabled = false;
  }
};

$('#sign-out').onclick = async () => {
  const previous = account;
  account = null;
  const sent = !$('#sent').hidden;
  const notice = sent ? $('#logout-status') : result;
  updateAccount();
  if (sent) $('#account').hidden = true;
  notice.textContent = 'Signing out…';
  try {
    await signOut(settings.endpoint, previous.session);
    notice.textContent = 'Signed out of the editor.';
  } catch {
    notice.textContent = 'Local session cleared. To revoke app access, open GitHub Settings → Applications.';
  }
};

async function send(path, extra) {
  const response = await fetch(new URL('/api/' + path, settings.endpoint), {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + account.session},
    body: JSON.stringify({...pending, ...extra})
  });
  const data = await response.json();
  if (response.status === 401) {
    account = null;
    updateAccount();
  }
  if (!response.ok) throw new Error(data.error || 'Please try again later.');
  return data;
}

function busy(value) {
  sending = value;
  for (const id of ['back', 'preview', 'sign-out', 'download-source', 'confirm-delete', 'signature']) {
    $('#' + id).disabled = value;
  }
  if (value) submit.disabled = true;
  else enableSubmit();
}

$('#download-source').onclick = async () => {
  busy(true);
  result.textContent = 'Preparing source…';
  try {
    const {content} = await send('prepare');
    check(typeof content === 'string', 'Unable to download the source.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], {type: 'text/plain;charset=utf-8'}));
    link.download = 'pirate-source.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    result.textContent = '';
  } catch (err) {
    result.textContent = err.message;
  } finally {
    busy(false);
  }
};

submit.onclick = async () => {
  if (submit.disabled) return;
  busy(true);
  result.textContent = amendment ? 'Saving changes to the pull request…' : 'Opening a pull request…';
  try {
    const file = $('#signature').files[0];
    let signature;
    if (!deleting && file) {
      const warning = 'Choose only a detached ASCII-armored GPG signature (.asc).';
      check(file.size < 16384, warning);
      signature = await file.text();
      check(/^-----BEGIN PGP SIGNATURE-----\r?\n[\s\S]+\n-----END PGP SIGNATURE-----\s*$/.test(signature) &&
        !signature.includes('PRIVATE KEY'), warning);
    }
    const data = await send('submit', {token, signature});
    check(Number.isSafeInteger(data.number) && (!amendment || data.number === amendment.pr),
      'Could not confirm the pull request. Check GitHub before retrying.');
    clearTimeout(saveTimer);
    saveTimer = null;
    try { if (!deleting) localStorage.removeItem(draftKey); } catch { /* Storage may be disabled. */ }
    $('#review').hidden = preview.hidden = true;
    $('#sent').hidden = false;
    $('#sent').append($('#account'));
    $('#signature').value = '';
    $('#sign-out').disabled = false;
    pending = null;
    resetVerification();
    $('#sent a').href = 'https://github.com/' + settings.repo + '/pull/' + data.number;
    $('#sent a').textContent = 'View pull request #' + data.number + ' ↗';
    window.scrollTo(0, 0);
  } catch (err) {
    result.textContent = err instanceof TypeError || err.name === 'TimeoutError'
      ? 'Could not reach the submission service. Your draft is still open. Please retry.' : err.message;
    token = null;
    busy(false);
    if (widget !== undefined) turnstile.reset(widget);
  }
};

function openPreview(forSubmission) {
  try { review(forSubmission); }
  catch (err) {
    error.textContent = err.message;
    error.scrollIntoView({block: 'center'});
  }
}

async function start() {
  if (amendment && !published) return requestSubmission();
  summary.maxLength = docs ? 300 : introductionLimit;
  if (docs) {
    $('#headline').placeholder = 'Document title';
    $('#headline').setAttribute('aria-label', 'Document title');
    $('#summary-label').textContent = 'Summary';
    summary.placeholder = 'A short summary for readers…';
    $('#summary-help').textContent = 'Shown below the title and in the document library.';
    $('#body-label').textContent = 'Document body';
    document.title = 'Document editor | Pirate Chain';
    $('.editor-heading h1').textContent = 'New document';
  }
  if (amendment) {
    const label = 'PR #' + amendment.pr;
    $('.editor-heading h1').textContent = 'Edit submission · ' + label;
    $('#draft-help').textContent = 'This draft stays in your browser until you save changes to ' + label + '.';
    $('#review').hidden = true;
    $('#review .story').hidden = submit.hidden = preview.hidden = false;
    $('#submit-heading').textContent = 'Update ' + label + '?';
    $('#submit-intro').textContent = 'Your changes will be committed to the existing pull request. The original author keeps their byline. Any previous signature applies only to the earlier revision.';
    $('#back').textContent = 'Continue editing';
    submit.textContent = 'Save changes to ' + label;
    $('#sent h1').textContent = label + ' updated';
    $('#sent p').textContent = 'Review the new commit and checks on GitHub before merging.';
  } else if (edit !== null) {
    $('.editor-heading h1').textContent = docs ? 'Edit document' : 'Edit article';
    published = await readPublished();
  }
  if (published?.wallet) {
    wallet.value = published.wallet;
    check(wallet.value, 'The wallet list has changed. Reload the editor.');
    $('#wallet-field').hidden = false;
  } else if (docs) {
    $('#collection-field').hidden = collection.disabled = false;
    collection.required = true;
    if (published) check([...collection.options].some(opt => opt.value === published.collection),
      'The collection list has changed. Reload the editor.');
  }
  initEditor();
  if (deleting) {
    showArticle(published);
    $('#submit-heading').textContent = 'Propose deletion of this document?';
    $('#deletion').hidden = false;
    preview.hidden = true;
    $('#back').textContent = 'Cancel';
    $('#back').onclick = () => location.assign(settings.base + '/documents/' + edit + '/');
    $('#loading').hidden = true;
    review(true);
    return;
  }
  let draft;
  try { draft = JSON.parse(localStorage.getItem(draftKey)); } catch { /* Storage may be disabled. */ }
  if (draft && draft.original?.id !== published?.original.id) draft = null;
  // A maintainer may move a page without changing its article revision.
  if (docs && published && draft?.fromCollection !== undefined && draft.fromCollection !== published.collection) {
    draft.collection = '';
  }
  showArticle(draft || published);
  if (draft) status.textContent = 'Draft restored from this browser';
  if (docs && !published?.wallet && !collection.value && (requested || draft?.collection || published)) {
    error.textContent = 'The collection changed or is unavailable. Choose where this document belongs.';
  }
  if (edit && draft && draft.original.sha !== published.original.sha) {
    error.textContent = 'The published version changed. Copy any changes you need before discarding this older draft.';
  }
  $('#loading').hidden = true;
  $('#compose').hidden = false;
  preview.disabled = false;
  form.addEventListener('input', changed);
  editor.on('text-change', changed);
  window.addEventListener('pagehide', () => { if (saveTimer) save(); });
  $('#reset').onclick = () => {
    if (!confirm(amendment ? 'Discard changes and restore the submitted article?' :
      edit ? 'Discard changes and restore the published page?' : 'Discard this draft and its images?')) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try { localStorage.removeItem(draftKey); } catch { /* Storage may be disabled. */ }
    showArticle(published);
    error.textContent = status.textContent = '';
  };
  form.onsubmit = event => { event.preventDefault(); openPreview(true); };
  preview.onclick = () => $('#review').hidden ? openPreview(false) : editView();
  $('#back').onclick = editView;
}

start().catch(err => { $('#loading').textContent = 'Unable to open the editor. ' + err.message; });
