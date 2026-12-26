import test from 'node:test';
import assert from 'node:assert/strict';
import { imagePrefix } from '../assets/js/article.mjs';
import { propose } from './github.mjs';
import { makePost } from './post.mjs';

const env = {REPOSITORY: 'org/site', BASE_BRANCH: 'main'};
const maintainer = {login: 'editor', id: 42, token: 'test-token'};
const writer = {login: 'writer', id: 7};
const draft = {original: null, title: 'News', description: 'An introduction.', tags: [], cover: null,
  ops: [{insert: 'Proposed text.\n'}]};
const post = makePost(draft, '2026-01-02', {user: writer});
const original = {id: post.id, sha: 'a'.repeat(40)};
const path = '_posts/' + post.id + '.html';
const request = {kind: 'blog', action: 'amend', pr: 21, head: 'b'.repeat(40)};
const article = {...draft, original, author: 'Untrusted', title: 'Revised news'};
const save = (patch = {}) => propose(env, {...request, article, ...patch}, maintainer);
const encoded = text => Buffer.from(text).toString('base64');

function mockGitHub(t, {modified = false, fork = true} = {}) {
  const base = {ref: 'main', sha: 'c'.repeat(40), repo: {full_name: env.REPOSITORY}};
  const target = fork ? 'writer/site' : env.REPOSITORY;
  const repo = {full_name: target, fork, default_branch: 'main', owner: fork ? {...writer, type: 'User'} : {type: 'Organization'}};
  const head = {sha: request.head, ref: post.branch, repo};
  const pull = {number: 21, state: 'open', user: writer, head, base, changed_files: 1, maintainer_can_modify: fork};
  const files = [{filename: path, status: modified ? 'modified' : 'added', sha: original.sha}];
  const tree = 'd'.repeat(40);
  const source = modified ? makePost({...draft, original}, undefined, {
    user: writer, credit: {author: 'Original author'}
  }).content : post.content;
  const published = makePost({...draft, author: 'Original author'}, '2026-01-02').content;
  const state = {pull, files, permission: 'write', writes: []};
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer ' + maintainer.token);
    assert.equal(new URL(url).origin, 'https://api.github.com');
    if (init.method === 'POST') {
      assert.equal(url, 'https://api.github.com/graphql');
      const {query, variables} = JSON.parse(init.body);
      assert.match(query, /createCommitOnBranch/);
      state.writes.push(variables.input);
      return Response.json(state.result || {data: {createCommitOnBranch: {commit: {oid: 'e'.repeat(40)}}}});
    }
    assert.equal(init.method, 'GET');
    const route = url.slice('https://api.github.com/repos/'.length);
    if (route === 'org/site/pulls/21') return Response.json(++reads > 1 && state.updated ? state.updated : pull);
    const replies = {
      'org/site/collaborators/editor/permission': {permission: state.permission, user: {id: maintainer.id}},
      'org/site/pulls/21/files?per_page=100': files,
      [target + '/commits/' + head.sha]: {sha: head.sha, commit: {tree: {sha: tree}}},
      [target + '/git/trees/' + tree + '?recursive=1']: {tree: [{path, mode: '100644', type: 'blob', sha: original.sha}]},
      [target + '/git/blobs/' + original.sha]: {encoding: 'base64', content: encoded(source)},
      ['org/site/contents/' + path + '?ref=' + base.sha]: {path, type: 'file', encoding: 'base64', content: encoded(published)}
    };
    assert.ok(Object.hasOwn(replies, route), route);
    return Response.json(replies[route]);
  });
  return state;
}

test('load a pinned submission and save one commit to the same fork branch as the maintainer', async t => {
  const {writes} = mockGitHub(t);
  const loaded = await propose(env, request, maintainer, true);
  assert.deepEqual(loaded.original, original);
  assert.equal(loaded.raw, 'https://raw.githubusercontent.com/writer/site/' + request.head);
  assert.equal(loaded.source, post.content);
  assert.equal(loaded.author, writer.login);
  const {content} = await propose(env, {...request, article}, maintainer, true);
  assert.match(content, /title: "Revised news"\nauthor: "writer"/);
  assert.match(content, /github_id: 7\ngithub_login: "writer"\neditor_id: 42\neditor_login: "editor"/);
  assert.equal(writes.length, 0);
  assert.deepEqual(await save(), {number: 21});
  assert.equal(writes.length, 1);
  const [commit] = writes;
  assert.deepEqual(commit.branch, {repositoryNameWithOwner: 'writer/site', branchName: post.branch});
  assert.equal(commit.expectedHeadOid, request.head);
  assert.deepEqual(commit.fileChanges, {additions: [{path, contents: encoded(content)}]});
});

test('amending an existing article retains its published credit', async t => {
  const {writes} = mockGitHub(t, {modified: true});
  await save();
  const content = Buffer.from(writes[0].fileChanges.additions[0].contents, 'base64').toString();
  assert.match(content, /author: "Original author"/);
  assert.match(content, /editor_login: "editor"/);
  assert.doesNotMatch(content, /github_login:/);
});

test('a same-repository submission receives its new cover and post in one commit', async t => {
  const {writes} = mockGitHub(t, {fork: false});
  const image = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=';
  await save({article: {...article, cover: {src: imagePrefix + image, alt: 'One pixel'}}});
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].branch, {repositoryNameWithOwner: env.REPOSITORY, branchName: post.branch});
  const {additions} = writes[0].fileChanges;
  assert.equal(additions.length, 2);
  const [story, cover] = additions;
  assert.equal(story.path, path);
  assert.match(cover.path, /^assets\/img\/blog\/2026-01-02-news\/[a-f0-9]{24}\.webp$/);
  assert.equal(cover.contents, image);
  assert.ok(Buffer.from(story.contents, 'base64').toString().includes('image: "/' + cover.path + '"'));
});

test('reject unauthorized, stale, unrelated or unchanged edits before writing', async t => {
  const state = mockGitHub(t);
  state.permission = 'read';
  await assert.rejects(save(), {status: 403});
  await assert.rejects(propose(env, request, maintainer, true), {status: 403});
  state.permission = 'write';
  state.pull.maintainer_can_modify = false;
  await assert.rejects(save(), {status: 403});
  state.pull.maintainer_can_modify = true;
  state.pull.base.ref = 'other';
  await assert.rejects(save(), {status: 403});
  state.pull.base.ref = env.BASE_BRANCH;
  state.pull.head.repo.default_branch = post.branch;
  await assert.rejects(save(), {status: 403});
  state.pull.head.repo.default_branch = 'main';
  await assert.rejects(save({head: 'f'.repeat(40)}), {status: 409});
  await assert.rejects(save({article: {...article, original: {...original, sha: '0'.repeat(40)}}}), {status: 409});
  await assert.rejects(save({article: {...article, original: {...original, id: '2026-01-02-other'}}}), {status: 409});
  await assert.rejects(save({article: {...draft, original}}), {status: 400});
  state.pull.changed_files++;
  await assert.rejects(save(), {status: 403});
  state.files.push({filename: 'index.html', status: 'modified'});
  await assert.rejects(save(), {status: 403});
  assert.equal(state.writes.length, 0);
});

test('recheck that the PR is open before committing and handle GraphQL rejection', async t => {
  const state = mockGitHub(t);
  state.updated = {...state.pull, state: 'closed'};
  await assert.rejects(save(), {status: 409});
  assert.equal(state.writes.length, 0);
  state.updated = state.pull;
  state.result = {data: {createCommitOnBranch: null}, errors: [{type: 'FORBIDDEN'}]};
  await assert.rejects(save(), {status: 409});
  assert.equal(state.writes.length, 1);
});
