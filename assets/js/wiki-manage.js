import {plan, slugify, validateWiki, walletIcons, walletSubjects} from './wiki-model.mjs';
import {signIn, signOut} from './github-auth.js';

const el = id => document.getElementById(id);
const settings = el('wiki-manager').dataset;
const {revision, endpoint} = settings;
const live = location.protocol === 'https:' && location.origin + settings.base === settings.site &&
  endpoint && settings.key && revision;
const storageKey = 'wiki-proposal:' + location.pathname;
const form = el('editor');
const status = el('status');
const iconURL = icon => settings.base + '/assets/img/' + icon;
let source, actions = [], account, login, widget, token;
let sending = false;

function node(tag, text, css) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (css) item.className = css;
  return item;
}

function preview(changes) {
  return changes.length ? plan(source, changes) : {wiki: source, summaries: []};
}

function entryCount(wiki, slug) {
  return Object.values(wiki.entries).filter(owner => owner === slug).length;
}

function showStructure(wiki) {
  el('wallet-count').textContent = wiki.wallets.length;
  el('collection-count').textContent = wiki.collections.length;
  el('preview-title').textContent = actions.length ? 'Wiki after merge' : 'Current wiki';
  const total = Object.keys(wiki.entries).length + wiki.wallets.length * walletSubjects.length;
  el('page-count').textContent = total + (total === 1 ? ' page' : ' pages');

  function row(item, count) {
    const li = document.createElement('li');
    const line = node('div', '', 'preview-row');
    const type = item.icon ? 'wallet' : 'collection';
    if (actions.some(change => change.type === type && change.slug === item.slug)) line.classList.add('changed');
    if (item.icon) {
      const icon = new Image(24, 24);
      icon.alt = '';
      icon.src = iconURL(item.icon);
      line.append(icon);
    }
    line.append(node('span', item.title), node('span', count + (count === 1 ? ' page' : ' pages')));
    li.append(line);
    return li;
  }

  el('planned-wallets').replaceChildren(...wiki.wallets.map(w => row(w, walletSubjects.length)));
  if (!wiki.wallets.length) el('planned-wallets').append(node('li', 'No wallet cards.'));
  el('planned-collections').replaceChildren();
  for (const parent of wiki.collections.filter(c => !c.parent)) {
    const li = row(parent, entryCount(wiki, parent.slug));
    const children = wiki.collections.filter(c => c.parent === parent.slug);
    if (children.length) {
      const ul = document.createElement('ul');
      for (const child of children) ul.append(row(child, entryCount(wiki, child.slug)));
      li.append(ul);
    }
    el('planned-collections').append(li);
  }
}

function render(next) {
  // Re-plan the whole batch first. Removing a collection may invalidate a later move.
  const {wiki, summaries} = preview(next);
  actions = next;
  el('empty').hidden = actions.length > 0;
  el('total').textContent = actions.length + (actions.length === 1 ? ' change' : ' changes');
  el('actions').replaceChildren();
  summaries.forEach((summary, index) => {
    const li = node('li', summary);
    const item = actions[index];
    if (item.description) li.append(node('small', item.description));
    const tools = document.createElement('div');
    const edit = node('button', 'Edit change', 'quiet');
    edit.onclick = () => openEditor(item.action, item.type, index);
    const undo = node('button', 'Undo', 'quiet');
    undo.dataset.undo = index;
    undo.onclick = () => {
      try {
        render(actions.filter((_, i) => i !== index));
        el('proposal-title').focus();
      } catch (error) {
        status.textContent = 'Undo dependent changes first. ' + error.message;
      }
    };
    tools.append(edit, undo);
    li.append(tools);
    el('actions').append(li);
  });
  showStructure(wiki);
  status.textContent = '';
  try {
    if (actions.length) sessionStorage.setItem(storageKey, JSON.stringify({revision, actions}));
    else sessionStorage.removeItem(storageKey);
  } catch {
    status.textContent = 'This browser cannot save changes across reloads. Keep this tab open.';
  }
  for (const button of el('choices').querySelectorAll('button')) {
    const [action, type] = button.dataset.action.split('-');
    button.disabled = actions.length >= 20 || (action !== 'add' &&
      !available(wiki, type).length) || (button.dataset.action === 'delete-collection' && wiki.collections.length < 2);
  }
  closeEditor();
}

function available(wiki, type, except) {
  return wiki[type + 's'].filter(item => !actions.some((change, index) =>
    index !== except && change.type === type && change.slug === item.slug));
}

function closeEditor() {
  form.hidden = el('cancel').hidden = true;
  el('choices').hidden = false;
  el('action-title').textContent = 'New change';
  el('actions').inert = false;
  updateControls();
}

// Disable hidden controls so native validation only sees the selected action.
function field(id, visible, value = '') {
  const control = el(id);
  control.closest('label').hidden = control.disabled = !visible;
  control.value = value;
}

function openEditor(action, type, index = actions.length) {
  const wiki = preview(actions.slice(0, index)).wiki;
  const staged = actions[index];
  const wallet = type === 'wallet', adding = action === 'add', removing = action === 'delete';
  const items = available(wiki, type, index);
  const options = (id, items, first) => {
    const select = el(id);
    select.replaceChildren(new Option(first, ''));
    for (const item of items) {
      const parent = item.parent && wiki.collections.find(c => c.slug === item.parent);
      select.add(new Option((parent ? parent.title + ' / ' : '') + item.title, item.slug));
    }
  };

  el('actions').inert = el('choices').hidden = true;
  form.hidden = el('cancel').hidden = false;
  el('action-title').textContent = action[0].toUpperCase() + action.slice(1) + ' ' + type;
  el('select-label').textContent = 'Choose a ' + type;
  options('selected', items, 'Select…');
  field('selected', !adding, staged?.slug);
  el('save').textContent = staged ? 'Update proposal' : 'Add to proposal';
  status.textContent = '';

  function populate(initial) {
    el('problem').textContent = '';
    const item = items.find(i => i.slug === el('selected').value);
    const value = initial || item;
    const show = !removing && (adding || !!item);
    const children = !wallet && item && wiki.collections.some(c => c.parent === item.slug);
    const count = !removing || !item ? 0 : wallet ? walletSubjects.length : entryCount(wiki, item.slug);
    field('title', show, value?.title);
    field('description', show, value?.description);
    field('slug', show && adding, value?.slug);
    field('icon', show && wallet, value?.icon || walletIcons[0]);
    if (show && wallet) el('icon-preview').src = iconURL(el('icon').value);
    options('parent', wiki.collections.filter(c => !c.parent && c.slug !== item?.slug), 'Top level');
    field('parent', show && !wallet && !children, value?.parent || '');
    options('move-to', wiki.collections.filter(c => wallet || c.slug !== item?.slug), 'Choose a collection…');
    field('move-to', count > 0, initial?.moveTo);
    el('save').hidden = !adding && !item;
    let help = '';
    if (adding && wallet) help = 'This adds a card at the top of Pirate Documents and three starter pages. Edit each guide after merge to add its content.';
    if (item && !removing) help = children ? 'Move the subcollections first to change this collection’s parent.' :
      wallet ? 'This edits the wallet card. Guide titles, contents and URLs stay the same.' : 'Existing page addresses stay the same.';
    if (item && removing) {
      help = count ? 'Move ' + count + (count === 1 ? ' page' : ' pages') + ' to another collection. All content and URLs stay the same.' :
        'This collection has no pages to move.';
      if (children) help += ' Its subcollections will move to the top level.';
    }
    el('impact').textContent = help;
  }

  let customSlug = Boolean(staged);
  el('slug').oninput = () => { customSlug = !!el('slug').value; };
  el('title').oninput = () => {
    if (adding && !customSlug) el('slug').value = slugify(el('title').value);
  };
  el('selected').onchange = () => populate();
  populate(staged);
  updateControls();
  el(adding ? 'title' : 'selected').focus();

  form.onsubmit = event => {
    event.preventDefault();
    const change = {type, action, slug: el(adding ? 'slug' : 'selected').value};
    if (removing) {
      if (!el('move-to').disabled) change.moveTo = el('move-to').value;
    } else {
      change.title = el('title').value.trim();
      change.description = el('description').value.trim();
      if (wallet) change.icon = el('icon').value;
      else change.parent = el('parent').value || null;
    }
    const next = [...actions];
    next[index] = change;
    try {
      render(next);
      el('proposal-title').focus();
    } catch (error) {
      el('problem').textContent = error.message;
    }
  };
}

function updateControls() {
  const pending = Boolean(login) || sending;
  const ready = live && actions.length && form.hidden && !pending;
  el('composer').inert = pending;
  el('actions').inert = pending || !form.hidden;
  el('sign-in').hidden = !live || !!account || !!login;
  el('sign-in').disabled = !ready;
  el('cancel-login').hidden = !login;
  el('account').hidden = !account;
  el('sign-out').disabled = sending;
  el('submit').hidden = Boolean(live && !account);
  el('submit').disabled = !ready || !account || !token || !el('sent').hidden;
}

function clearAccount() {
  account = token = null;
  if (widget !== undefined) turnstile.remove(widget);
  widget = undefined;
  updateControls();
}

function verify() {
  function failed() {
    token = null;
    status.textContent = 'Verification failed. Sign out and try again.';
    updateControls();
  }
  function renderWidget() {
    if (!account || widget !== undefined) return;
    widget = turnstile.render('#verification', {
      sitekey: settings.key, action: 'blog', theme: 'dark', size: 'flexible',
      callback(value) { token = value; updateControls(); },
      'error-callback': failed,
      'expired-callback'() { token = null; updateControls(); }
    });
  }
  if (window.turnstile) return renderWidget();
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onload = renderWidget;
  script.onerror = failed;
  document.head.append(script);
}

el('sign-in').onclick = async () => {
  login = new AbortController();
  updateControls();
  status.textContent = 'Finish signing in with GitHub in the new window.';
  try {
    const user = await signIn(endpoint, login.signal);
    login.signal.throwIfAborted();
    account = user;
    el('account').querySelector('strong').textContent = '@' + user.login;
    el('account').querySelector('img').src = user.avatar_url;
    status.textContent = '';
    verify();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    login = null;
    updateControls();
  }
};

el('cancel-login').onclick = () => login?.abort();
el('sign-out').onclick = async () => {
  const session = account.session;
  clearAccount();
  status.textContent = 'Signing out…';
  try {
    await signOut(endpoint, session);
    status.textContent = 'Signed out of the wiki.';
  } catch {
    status.textContent = 'Local session cleared. To revoke app access, open GitHub Settings → Applications.';
  }
};

el('submit').onclick = async () => {
  if (el('submit').disabled) return;
  sending = true;
  updateControls();
  status.textContent = 'Opening a pull request…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + account.session},
      body: JSON.stringify({kind: 'wiki', revision, actions, token})
    });
    if (response.status === 401) clearAccount();
    const data = await response.json();
    if (!response.ok || !Number.isSafeInteger(data.number) || data.number < 1) {
      throw new Error(data.error || 'Could not confirm the proposal. Check GitHub before retrying.');
    }
    const link = el('sent').querySelector('a');
    link.href = 'https://github.com/' + settings.repo + '/pull/' + data.number;
    link.textContent = 'View pull request #' + data.number + ' ↗';
    el('composer').hidden = el('submission').hidden = true;
    for (const tools of el('actions').querySelectorAll('div')) tools.hidden = true;
    el('sent').hidden = false;
    status.textContent = '';
    try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
    turnstile.remove(widget);
    widget = undefined;
    link.focus();
  } catch (error) {
    status.textContent = error.name === 'TimeoutError' || error instanceof TypeError ?
      'The service did not respond. Check GitHub before retrying. Your proposal is still here.' : error.message;
    token = null;
    if (widget !== undefined) turnstile.reset(widget);
  } finally {
    sending = false;
    updateControls();
  }
};

try {
  source = validateWiki(JSON.parse(el('wiki-config').textContent));
  const icons = ['Pirate Chain', 'Stashi', 'Treasure chest', 'Command line', 'Paper wallet'];
  walletIcons.forEach((path, index) => el('icon').add(new Option(icons[index], path)));
  el('icon').onchange = () => { el('icon-preview').src = iconURL(el('icon').value); };
  el('local-notice').hidden = Boolean(live);
  el('auth-notice').hidden = !live;
  for (const button of el('choices').querySelectorAll('button')) {
    button.onclick = () => openEditor(...button.dataset.action.split('-'));
  }
  el('cancel').onclick = () => { closeEditor(); el('action-title').focus(); };
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Storage may be unavailable. */ }
  try {
    render(draft?.revision === revision ? draft.actions : []);
    if (actions.length) status.textContent = 'Proposal restored from this tab.';
    else if (draft) status.textContent = 'The published wiki changed. Start a new proposal from the latest version.';
  } catch (error) {
    render([]);
    status.textContent = 'Unable to restore this proposal. ' + error.message;
  }
  el('workspace').hidden = false;
  el('load-status').hidden = true;
} catch (error) {
  el('load-status').textContent = 'Unable to load the wiki. ' + error.message;
}
