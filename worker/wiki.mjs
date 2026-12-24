import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { check, SubmissionError } from '../assets/js/article.mjs';
import { plan, validateWiki, walletOwner } from '../assets/js/wiki-model.mjs';
import { makePost } from './post.mjs';

const path = '_data/wiki.json';
const outdated = () => new SubmissionError('The wiki changed. Reload Pirate Documents and review your changes again.', 409);

export async function requireMaintainer(api, repo, user) {
  const access = await api(repo + '/collaborators/' + user.login + '/permission', undefined, 404);
  if (access?.user?.id !== user.id || !['write', 'admin'].includes(access.permission)) {
    throw new SubmissionError('Managing the wiki requires GitHub write access to this repository.', 403);
  }
}

export async function readWiki(api, repo, paths, revision) {
  const file = paths.get(path);
  if (file?.mode !== '100644' || (revision !== undefined && file.sha !== revision)) throw outdated();
  const blob = await api(repo + '/git/blobs/' + file.sha);
  const wiki = JSON.parse(Buffer.from(blob.content, 'base64').toString());
  return validateWiki(wiki);
}

function wikiFile(wiki) {
  // Keep entries deterministic to minimise unrelated diffs between proposals.
  const entries = Object.fromEntries(Object.keys(wiki.entries).sort().map(id => [id, wiki.entries[id]]));
  return {path, type: 'blob', mode: '100644', content: JSON.stringify({...wiki, entries}, null, 2) + '\n'};
}

// A public contributor can change only their document’s placement. Always
// read the current collection from the same commit as the article source.
export function placeDocument(wiki, input, id, remove) {
  const {collection, fromCollection, article} = input;
  if (walletOwner(wiki, id)) {
    check(!remove, 'Remove the wallet through Manage wiki before removing its guides.');
    check(article.original && collection === null && fromCollection === null, 'This wallet guide has a fixed location.');
    return null;
  }
  const current = Object.hasOwn(wiki.entries, id) ? wiki.entries[id] : null;
  if (current !== fromCollection || Boolean(current) !== Boolean(article.original)) throw outdated();
  if (remove) delete wiki.entries[id];
  else {
    check(wiki.collections.some(item => item.slug === collection), 'Choose an existing wiki collection.');
    if (current === collection) return null;
    wiki.entries[id] = collection;
  }
  return wikiFile(validateWiki(wiki));
}

export function planMaintenance(wiki, input, user, paths) {
  const {wiki: next, pages, summaries} = plan(wiki, input.actions);
  const changes = [wikiFile(next)];
  for (const {id, title, description, tags} of pages) {
    if (['.html', '.md', '.markdown'].some(ext => paths.has('_documents/' + id + ext))) throw outdated();
    const {content} = makePost({
      original: null, author: 'Pirate Documents', title, description, tags, cover: null,
      ops: [{insert: 'This guide is waiting for a contributor.\n'}]
    }, undefined, {kind: 'documents'});
    changes.push({path: '_documents/' + id + '.html', type: 'blob', mode: '100644', content});
  }
  const key = createHash('sha256').update(JSON.stringify([user.id, input.revision, changes])).digest('hex');
  return {
    changes, files: [], branch: 'wiki/' + key.slice(0, 24),
    message: 'Update Pirate Documents (' + summaries.length + (summaries.length === 1 ? ' change)' : ' changes)'),
    // Indented code keeps user-supplied names literal in the PR description.
    details: summaries.map(line => '    ' + line).join('\n') +
      '\n\n- [ ] Check the collection tree and wallet guides. Add content to new guide pages after merging.'
  };
}
