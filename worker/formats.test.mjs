import test from 'node:test';
import assert from 'node:assert/strict';
import { imagePrefix, linkURL, parseVideo, youtubeID, youtubeLink, SubmissionError } from '../assets/js/article.mjs';
import { makePost } from './post.mjs';

const original = {id: '2019-02-03-' + 'x'.repeat(204), sha: 'a'.repeat(40)};
const existing = {src: 'b'.repeat(24) + '.webp', alt: 'Cover'};
const upload = {src: imagePrefix + 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', alt: 'One pixel'};
const article = {
  original, title: 'Revised title', author: 'Writer', description: 'News from the archive',
  tags: ['Community'], cover: existing, ops: [{insert: 'A paragraph.\n'}]
};
const photo = value => ({insert: {photo: value}});
const body = ops => makePost({...article, ops}).content.split('\n---\n')[1];

test('old articles retain their original ID, large topic sets and deep headings', () => {
  const tags = Array.from({length: 50}, (_, i) => 'a'.repeat(78) + i);
  const post = makePost({...article, tags});
  assert.equal(post.id, original.id);
  assert.ok(post.content.includes('tags: ' + JSON.stringify(tags)));
  const headings = [2, 3, 4, 5, 6].flatMap(header => [{insert: 'Text'}, {insert: '\n', attributes: {header}}]);
  assert.equal(body(headings), [2, 3, 4, 5, 6].map(h => '<h' + h + '>Text</h' + h + '>\n').join(''));
  assert.throws(() => makePost({...article, tags: [...tags, 'extra']}), SubmissionError);
  assert.throws(() => makePost({...article, tags: ['a'.repeat(81)]}), SubmissionError);
  assert.throws(() => makePost({...article, original: {...original, id: original.id + 'x'}}), SubmissionError);
});

test('inline scripts, mail links, underline and dividers use fixed HTML elements', () => {
  assert.equal(body([
    {insert: 'H'}, {insert: '2', attributes: {script: 'sub'}}, {insert: 'O\n'},
    {insert: {divider: true}}, {insert: '1', attributes: {script: 'super'}},
    {insert: 'Contact us', attributes: {link: 'mailto:post+news@example.org', underline: true}}, {insert: '\n'}
  ]), '<p>H<sub>2</sub>O</p>\n<hr>\n<p><sup>1</sup><a href="mailto:post+news@example.org" rel="noopener noreferrer"><u>Contact us</u></a></p>\n');
  for (const link of ['mailto:user@example.org?cc=other@example.org', 'mailto:x@y.com%0d%0a', 'data:text/html,x']) {
    assert.throws(() => linkURL(link), SubmissionError);
  }
});

test('edit with 200 retained inline files, a retained cover and eight uploads', () => {
  const retained = Array.from({length: 200}, (_, i) => photo({
    src: i.toString(16).padStart(24, '0') + '.webp', alt: 'Picture ' + i
  }));
  const ops = [...article.ops, ...retained, ...Array(8).fill(photo(upload))];
  const post = makePost({...article, ops});
  const paths = [...post.files.entries()];
  assert.equal(paths.filter(([, bytes]) => !bytes).length, 201);
  assert.equal(paths.filter(([, bytes]) => bytes).length, 1); // identical new files are stored once
  assert.ok(paths.every(([path]) => path.startsWith('assets/img/blog/' + original.id + '/')));
  assert.equal(post.content.match(/<img /g).length, 208);
  assert.throws(() => makePost({...article, ops: [...ops, photo(existing)]}), SubmissionError);
  assert.throws(() => makePost({...article, ops, cover: upload}), SubmissionError);
  assert.throws(() => makePost({...article, original: null, cover: null, ops}), SubmissionError);
});

test('linked photographs keep their caption, alt text and local image path', () => {
  const html = body([...article.ops, photo({...existing, alt: 'One "photo"', caption: 'Two & {{ three }}',
    href: 'https://example.org/?q=one&count=3'})]);
  assert.ok(html.includes('<figure><a href="https://example.org/?q=one&amp;count=3" rel="noopener noreferrer"><img'));
  assert.ok(html.includes('/assets/img/blog/' + original.id + '/' + existing.src));
  assert.ok(html.includes('alt="One &quot;photo&quot;"></a><figcaption>Two &amp; &#123;&#123; three }}</figcaption></figure>'));
});

test('emoji are inline and can only refer to retained images belonging to this post', () => {
  const emoji = {src: 'a'.repeat(24) + '.webp', alt: ':piratechain:'};
  const ops = [{insert: 'Before '}, {insert: {emoji}}, {insert: ' after.\n'}];
  const post = makePost({...article, ops});
  const path = 'assets/img/blog/' + original.id + '/' + emoji.src;
  assert.ok(post.content.includes('<p>Before <img class="article-emoji" src="{{ \'/' + path +
    '\' | relative_url }}" alt=":piratechain:"> after.</p>'));
  assert.ok(post.files.has(path));
  assert.equal(post.files.get(path), undefined);
  assert.throws(() => makePost({...article, original: null, cover: null, ops}), SubmissionError);
  for (const bad of [upload, {...emoji, src: '../' + emoji.src}, {...emoji, src: 'https://example.org/' + emoji.src},
    {...emoji, alt: '<script>'}, {...emoji, href: 'https://example.org'}]) {
    assert.throws(() => body([...article.ops, {insert: {emoji: bad}}]), SubmissionError);
  }
});

test('tables preserve blank cells and render HTML and Liquid as text', () => {
  const rows = [['Name', 'Value'], ['', '<tag> {{ site.url }}']];
  const html = body([{insert: {table: {rows, heading: true}}}]);
  assert.ok(html.includes('<thead><tr><th scope="col">Name</th><th scope="col">Value</th></tr></thead>'));
  assert.ok(html.includes('<tr><td></td><td>&lt;tag&gt; &#123;&#123; site.url }}</td></tr>'));
  assert.ok(!body([{insert: {table: {rows, heading: false}}}]).includes('<thead>'));
});

test('only direct YouTube video URLs supply IDs to the thumbnail cache', () => {
  for (const url of ['https://www.youtube.com/watch?list=1&v=A1bcd-E_fgH&t=90',
    'https://youtu.be/A1bcd-E_fgH?si=token', 'https://m.youtube.com/shorts/A1bcd-E_fgH',
    'https://www.youtube-nocookie.com/embed/A1bcd-E_fgH', 'https://youtube.com/live/A1bcd-E_fgH']) {
    assert.equal(youtubeID(new URL(url)), 'A1bcd-E_fgH');
  }
  for (const url of ['https://youtube.com/playlist?list=A1bcd-E_fgH', 'https://youtu.be/a/b',
    'https://youtube.com.example.org/watch?v=A1bcd-E_fgH', 'https://youtube.com/watch?v=../bad']) {
    assert.equal(youtubeID(new URL(url)), undefined);
  }
});

test('video references are ordinary YouTube links without player embeds', () => {
  const youtube = {id: 'A1bcd-E_fgH', title: 'Updates & interviews'};
  assert.equal(body([{insert: {youtube}}]),
    '<p class="article-video"><a href="https://www.youtube.com/watch?v=A1bcd-E_fgH" rel="noopener noreferrer">Updates &amp; interviews</a></p>\n');
  const timed = {...youtube, start: 1810};
  assert.deepEqual(parseVideo('https://youtu.be/A1bcd-E_fgH?start=1810', youtube.title), timed);
  assert.deepEqual(parseVideo(youtubeLink(timed), youtube.title), timed);
  assert.ok(body([{insert: {youtube: timed}}]).includes('watch?v=A1bcd-E_fgH&amp;t=1810s"'));
  for (const start of ['1810', -1, 0.5, Number.MAX_SAFE_INTEGER + 1, null]) {
    assert.throws(() => body([{insert: {youtube: {...youtube, start}}}]), SubmissionError);
  }
  assert.throws(() => parseVideo('https://youtu.be/A1bcd-E_fgH?t=1sX', youtube.title), SubmissionError);
  assert.throws(() => parseVideo('https://youtu.be.example.org/A1bcd-E_fgH', youtube.title), SubmissionError);
});

test('unsafe and oversized blocks are rejected before publishing', () => {
  const badTables = [
    [], [[' ']], [['a'], ['b', 'c']], [[null]], [['Line\nbreak']], [['x'.repeat(2001)]],
    [Array(101).fill('x')], Array(201).fill(['x']), Array(31).fill(Array(100).fill('x')),
    Array(51).fill(['x'.repeat(2000)])
  ];
  const bad = [
    ...badTables.map(rows => ({table: {rows, heading: true}})),
    {table: {heading: false, rows: [['text']], html: 'test'}},
    {youtube: {id: 'short', title: 'Title'}}, {youtube: {id: 'A1bcd-E_fgH', title: '<img>'}},
    {photo: {...existing, href: 'javascript:alert(1)'}}, {photo: {...existing, caption: '<script>'}},
    {photo: {...existing, src: '../' + existing.src}}, {divider: '<hr>'}, {divider: true, photo: existing}
  ];
  for (const insert of bad) assert.throws(() => body([...article.ops, {insert}]), SubmissionError);
  assert.throws(() => body([{insert: 'x', attributes: {script: 'iframe'}}]), SubmissionError);
});

test('local wiki links accept only a document slug and stay portable across site hosts', () => {
  const link = '../documents/stashi-usage/';
  assert.ok(body([{insert: 'Stashi', attributes: {link}}]).includes("{{ '/documents/stashi-usage/' | relative_url }}"));
  for (const wrong of ['../documents//', '../documents/../../', '../documents/bad%20name/',
    '../documents/x\' | other_filter }}/', '../documents/x/y/', '/documents/x/']) {
    assert.throws(() => linkURL(wrong), SubmissionError);
  }
});
