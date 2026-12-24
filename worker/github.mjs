// Adapted from ARRRmada's proposal flow. See ARRRmada-LICENSE.txt.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { check, documentId, metadata, SubmissionError } from '../assets/js/article.mjs';
import { makePost } from './post.mjs';
import { placeDocument, planMaintenance, readWiki, requireMaintainer } from './wiki.mjs';
import { proofPath, verifyProof } from './proof.mjs';
import archive from '../_data/wordpress.json' with { type: 'json' };

const stale = () => new SubmissionError('This page has changed. Reopen the published version before editing.', 409);

function github(user) {
  return async (path, body, allowed) => {
    const response = await fetch('https://api.github.com' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + user.token,
        'Content-Type': 'application/json',
        'User-Agent': 'pirate-black-blog',
        'X-GitHub-Api-Version': '2026-03-10'
      },
      redirect: 'manual',
      body: body && JSON.stringify(body)
    });
    if (allowed === response.status) return null;
    if (response.status === 401) throw new SubmissionError('Sign in to GitHub again.', 401);
    if (!response.ok) {
      console.error('GitHub error', response.status, response.headers.get('x-github-request-id'));
      throw new SubmissionError('GitHub could not prepare this proposal. Check your account permissions and retry.', 502);
    }
    return response.json();
  };
}

// Read the credited author from the pinned base blob, never the submission.
// Only the literal JSON scalars emitted by makePost are accepted.
function previousCredit(source) {
  const front = source.split('\n---\n', 1)[0];
  const field = key => {
    const line = front.split('\n').find(line => line.startsWith(key + ': '));
    if (line) return JSON.parse(line.slice(key.length + 2));
  };
  const author = field('author'), github_id = field('github_id'), github_login = field('github_login');
  check(typeof author === 'string' && author.trim(), 'Missing original byline.');
  if (github_id) check(Number.isSafeInteger(github_id) && /^[a-z0-9-]+$/i.test(github_login), 'Invalid byline.');
  return {author, github_id, github_login};
}

export async function propose(env, input, user, prepare = false) {
  const {article, kind = 'blog', action = 'save', signature} = input;
  const docs = kind === 'documents', remove = action === 'delete';
  const maintenance = kind === 'wiki';
  check(kind === 'blog' || docs || maintenance, 'Unknown section.');
  check(action === 'save' || (remove && docs && !prepare && !signature), 'Only documents can be removed.');
  const original = article?.original;
  if (maintenance) {
    check(!prepare && !article && !signature && typeof input.revision === 'string' &&
      /^[a-f0-9]{40}$/.test(input.revision), 'Invalid wiki proposal.');
  } else if (remove) {
    check(typeof original?.id === 'string' && documentId.test(original.id) &&
      typeof original.sha === 'string' && /^[a-f0-9]{40}$/.test(original.sha), 'Invalid document revision.');
  } else metadata({...article, author: user.login}, kind);

  const api = github(user);
  const repo = '/repos/' + env.REPOSITORY;
  const base = env.BASE_BRANCH;
  if (maintenance) await requireMaintainer(api, repo, user);
  const parent = await api(repo + '/commits/' + encodeURIComponent(base));
  const treeSha = parent.commit.tree.sha;
  const snapshot = await api(repo + '/git/trees/' + treeSha + '?recursive=1');
  if (snapshot.truncated) throw new Error('Incomplete repository tree');
  const paths = new Map(snapshot.tree.map(file => [file.path, file]));
  const context = {env, user, api, repo, base, paths, parent, treeSha, maintenance};
  const wiki = (maintenance || docs) ? await readWiki(api, repo, paths, maintenance ? input.revision : undefined) : null;
  if (maintenance) return openProposal(context, planMaintenance(wiki, input, user, paths));

  const folder = docs ? '_documents/' : '_posts/';
  let source, credit;
  if (original) {
    const file = paths.get(folder + original.id + '.html');
    if (file?.sha !== original.sha || file.mode !== '100644') throw stale();
    if (!remove) {
      const blob = await api(repo + '/git/blobs/' + file.sha);
      source = Buffer.from(blob.content, 'base64').toString();
      credit = previousCredit(source);
    }
  }
  const post = remove ? {id: original.id, files: [], title: original.id,
    branch: 'documents/remove-' + original.id + '-' + original.sha.slice(0, 12)} :
    makePost(article, undefined, {kind, user, credit});
  const {id, title, files, content} = post;
  const path = folder + id + '.html';
  if (!original && ['.html', '.md', '.markdown'].some(ext => paths.has(folder + id + ext))) {
    throw new SubmissionError('This address already exists. Change the title or edit that page.', 409);
  }
  const placement = docs && placeDocument(wiki, input, id, remove);
  let moveOnly = false;
  if (source && !prepare) {
    const withoutEditor = text => text.replace(/^editor_(?:id|login): .*\n/gm, '');
    moveOnly = placement && !signature && withoutEditor(source) === withoutEditor(content);
    if (!moveOnly && source !== content && withoutEditor(source) === withoutEditor(content)) {
      throw new SubmissionError('Change the page before claiming an edit.');
    }
    if (!moveOnly && source === content && !signature) throw new SubmissionError('Change the page before submitting.');
  }
  for (const [image, bytes] of files) {
    const existing = paths.get(image);
    if (existing ? !original || existing.mode !== '100644' : !bytes) throw stale();
  }
  if (prepare) return {content};

  const changes = [remove ? {path, type: 'blob', mode: '100644', sha: null} :
    {path, type: 'blob', mode: '100644', content}];
  let branch = post.branch;
  if (placement) {
    if (moveOnly) changes.length = 0;
    changes.push(placement);
    branch += '-' + createHash('sha256').update(JSON.stringify([input.fromCollection, input.collection])).digest('hex').slice(0, 12);
  }
  if (signature) {
    const keys = await api('/users/' + user.login + '/gpg_keys?per_page=100');
    const proof = await verifyProof(content, signature, keys);
    changes.push({path: proofPath(kind, id, content), type: 'blob', mode: '100644', content: proof});
    branch += '-' + createHash('sha256').update(proof).digest('hex').slice(0, 12);
  }
  const label = title.replace(/[^\p{L}\p{M}\p{N} &'-]/gu, ' ').trim();
  const message = (remove ? 'Remove' : original ? 'Edit' : 'Add') + (docs ? ' document ' : ' article ') + (label || id);
  const url = env.SITE_URL + '/' + kind + '/' + (!docs && Object.hasOwn(archive, id) ? id.slice(11) : id) + '/';
  const details = [
    original ? '[View the current page](' + url + ')' : '',
    signature ? 'A detached signature matched the submitting account’s GPG key at submission.' : '',
    remove ? '- [ ] Confirm this document should be removed and check incoming links.' :
      '- [ ] Check the text, byline, sources, links, image rights and any private information.',
  ].filter(Boolean).join('\n\n');
  return openProposal(context, {changes, files, branch, message, details});
}

async function openProposal({env, user, api, repo, base, paths, parent, treeSha, maintenance},
                            {changes, files, branch, message, details}) {
  const [owner, name] = env.REPOSITORY.split('/');
  const useFork = !maintenance && owner.toLowerCase() !== user.login.toLowerCase();
  const head = (useFork ? user.login : owner) + ':' + branch;
  async function openPull() {
    const pulls = await api(repo + '/pulls?state=open&head=' + encodeURIComponent(head) + '&base=' + encodeURIComponent(base));
    return pulls[0]?.number;
  }
  const existing = await openPull();
  if (existing) return {number: existing};

  // A non-maintainer works in their own fork. Never write another repository
  // with a coincidentally matching name or change an existing branch.
  let target = repo;
  if (useFork) {
    target = '/repos/' + user.login + '/' + name;
    let fork = await api(target, undefined, 404);
    if (!fork) {
      await api(repo + '/forks', {default_branch_only: true});
      for (let count = 0; count < 4 && !fork; count++) {
        if (count) await new Promise(resolve => setTimeout(resolve, count * 750));
        fork = await api(target, undefined, 404);
      }
    }
    if (!fork) throw new SubmissionError('GitHub is still creating your fork. Retry shortly.', 503);
    if (fork.owner?.id !== user.id || !fork.fork || fork.parent?.full_name?.toLowerCase() !== env.REPOSITORY.toLowerCase()) {
      throw new SubmissionError('Your GitHub repository with this name is not a fork of this project. No files were changed.', 409);
    }
  }
  for (const [image, bytes] of files) {
    if (paths.has(image)) continue;
    const blob = await api(target + '/git/blobs', {encoding: 'base64', content: bytes.toString('base64')});
    changes.push({path: image, type: 'blob', mode: '100644', sha: blob.sha});
  }
  const updated = await api(target + '/git/trees', {base_tree: treeSha, tree: changes});
  if (updated.sha === treeSha) throw new SubmissionError('Change the page before submitting.');
  const author = {name: user.login, email: user.id + '+' + user.login + '@users.noreply.github.com'};
  const commit = await api(target + '/git/commits', {message, tree: updated.sha, parents: [parent.sha], author, committer: author});
  const created = await api(target + '/git/refs', {ref: 'refs/heads/' + branch, sha: commit.sha}, 422);
  if (!created) {
    const retry = await openPull();
    if (retry) return {number: retry};
    const ref = await api(target + '/git/ref/heads/' + branch);
    const prior = await api(target + '/git/commits/' + ref.object.sha);
    if (prior.tree.sha !== updated.sha || prior.parents.length !== 1 || prior.parents[0].sha !== parent.sha) throw stale();
  }
  const body = [
    'Proposed by [' + user.login + '](https://github.com/' + user.login + ') using the site editor.',
    details,
    '- [ ] Review all changed files and confirm the site build passed.',
    'Merging publishes this change on GitHub Pages.'
  ].filter(Boolean).join('\n\n');
  const pull = await api(repo + '/pulls', {head, base, title: message, body}, 422);
  const number = pull?.number || await openPull();
  if (!number) throw new SubmissionError('GitHub could not open this proposal. Retry or inspect your fork.', 502);
  return {number};
}
