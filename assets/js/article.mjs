// The editor preview and Worker use the same small subset of Quill Deltas.
// Only the Worker supplies the paths used in the committed HTML.
export const postId = /^(?=.{1,215}$)\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const documentId = /^(?=.{1,100}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const photoName = /^[a-f0-9]{24}\.webp$/;
export const imagePrefix = 'data:image/webp;base64,';
export const maxBytes = 4 * 1024 * 1024;
export const maxUploads = 8;
export const introductionLimit = 500;
const videoID = /^[A-Za-z0-9_-]{11}$/;
export const tableLimits = {rows: 200, columns: 100, cells: 3000, length: 2000};
const articleLength = 100000;

export class SubmissionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function check(value, message) {
  if (!value) throw new SubmissionError(message);
}

// Both the preview and the Worker check the complete GitHub diff. Only an
// article and its own images and proofs can be edited as one submission.
export function editableArticle(pull, files, repository, base) {
  const target = pull.head?.repo;
  if (pull.state !== 'open' || pull.merged_at || pull.base?.ref !== base ||
      pull.base.repo?.full_name !== repository || !target || target.private ||
      !/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(target.full_name) ||
      !/^blog\/[a-z0-9-]+$/.test(pull.head.ref) || pull.head.ref === base ||
      pull.head.ref === target.default_branch || files.length !== pull.changed_files) return;
  if (target.full_name !== repository && (!target.fork || pull.maintainer_can_modify !== true)) return;
  const page = files.find(file => file.filename.startsWith('_posts/'));
  const id = page?.filename.match(/^_posts\/(.+)\.html$/)?.[1];
  if (!id || !postId.test(id) || !['added', 'modified'].includes(page.status)) return;
  const images = 'assets/img/blog/' + id + '/';
  const proofs = 'assets/proofs/blog/' + id + '/';
  for (const file of files) {
    if (file === page) continue;
    if (file.status !== 'added') return;
    if (file.filename.startsWith(images) && photoName.test(file.filename.slice(images.length))) continue;
    if (file.filename.startsWith(proofs) && /^[a-f0-9]{64}\.asc$/.test(file.filename.slice(proofs.length))) continue;
    return;
  }
  return {id, page};
}

function fields(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)), 'Unexpected article fields.');
}

function plain(value, limit, name) {
  check(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[\p{Cc}\p{Bidi_Control}\p{Cs}\u2028\u2029\ufffe\uffff<>]/u.test(value),
    'Check ' + name + '. Use plain text up to ' + limit + ' characters without angle brackets or line breaks.');
  return value.trim();
}

export function metadata(input, kind = 'blog') {
  check(kind === 'blog' || kind === 'documents', 'Unknown section.');
  fields(input, ['title', 'author', 'description', 'tags', 'original', 'cover', 'ops']);
  const {original, tags} = input;
  if (original !== null) {
    fields(original, ['id', 'sha']);
    check(typeof original.id === 'string' && (kind === 'documents' ? documentId : postId).test(original.id) &&
      typeof original.sha === 'string' && /^[a-f0-9]{40}$/.test(original.sha), 'Invalid article revision.');
  }
  check(Array.isArray(tags) && tags.length <= 50, 'Use at most 50 topics.');
  return {
    title: plain(input.title, 140, 'the title'),
    author: plain(input.author, 80, 'the byline'),
    description: kind === 'blog' ? plain(input.description, introductionLimit, 'the introduction') :
      plain(input.description, 300, 'the summary'),
    tags: [...new Set(tags.map(tag => {
      const topic = plain(tag, 80, 'each topic');
      check(!topic.includes(','), 'Separate topics with commas.');
      return topic;
    }))]
  };
}

function escapeHTML(text) {
  // Left braces are character references so text can never open a Liquid tag.
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll('{', '&#123;');
}

export function linkURL(value) {
  // In-editor links resolve from /blog/write.html. Only a single document
  // slug may be converted to a site-relative link at publication time.
  if (typeof value === 'string' && value.startsWith('../documents/') && value.endsWith('/') &&
      documentId.test(value.slice('../documents/'.length, -1))) return value;
  if (typeof value === 'string' && value.length <= 261 &&
      /^mailto:[\w.+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(value)) return value;
  return webURL(value);
}

function webURL(value) {
  let url;
  if (typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 2048) {
    try { url = new URL(value); } catch { /* handled below */ }
  }
  check(url && !url.username && !url.password && url.href.length <= 2048,
    'Use a complete HTTP or HTTPS link without login details.');
  return url.href;
}

export function photo(value, inline = false) {
  fields(value, inline ? ['src', 'alt', 'caption', 'href'] : ['src', 'alt']);
  const {src, alt, caption, href} = value;
  check(typeof src === 'string' && (photoName.test(src) ||
    (src.startsWith(imagePrefix) && src.length <= 1048600 && /^[A-Za-z0-9+/]+={0,2}$/.test(src.slice(imagePrefix.length)))),
    'Choose a valid WebP image up to 768 KB.');
  const image = {src, alt: plain(alt, 240, 'the image description')};
  if (caption !== undefined) image.caption = plain(caption, 1000, 'the image caption');
  if (href !== undefined) image.href = webURL(href);
  return image;
}

// Imported inline emoji are references to files already in this post. They
// never accept an upload, a user-supplied path or a remote image source.
export function emoji(value) {
  const image = photo(value);
  check(photoName.test(image.src), 'An inline emoji must reference an existing article image.');
  return image;
}

// A published gallery costs only filename references on an edit. Keep the
// stricter upload limit for new files, including any replacement cover.
export function checkImageCount(uploads, existingInline) {
  check(uploads <= maxUploads, 'Use at most eight new images including the cover.');
  check(existingInline <= 200, 'Use at most 200 existing images in the article body.');
}

function linked(html, href) {
  return '<a href="' + escapeHTML(href) + '" rel="noopener noreferrer">' + html + '</a>';
}

function renderPhoto(value, imageURL) {
  const {src, alt, caption, href} = photo(value, true);
  const img = '<img src="' + imageURL(src) + '" alt="' + escapeHTML(alt) + '">';
  if (!caption && !href) return img;
  const text = caption ? '<figcaption>' + escapeHTML(caption) + '</figcaption>' : '';
  return '<figure>' + (href ? linked(img, href) : img) + text + '</figure>';
}

function formatInline(html, attrs) {
  if (attrs.script !== undefined) {
    check(attrs.script === 'sub' || attrs.script === 'super', 'Use subscript or superscript.');
    const tag = attrs.script === 'sub' ? 'sub' : 'sup';
    html = '<' + tag + '>' + html + '</' + tag + '>';
  }
  for (const [style, tag] of Object.entries({bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code'})) {
    if (attrs[style]) html = '<' + tag + '>' + html + '</' + tag + '>';
  }
  if (attrs.link) html = linked(html, linkURL(attrs.link));
  return html;
}

export function youtube(value) {
  fields(value, ['id', 'title', 'start']);
  check(typeof value.id === 'string' && videoID.test(value.id), 'Use a valid YouTube video ID.');
  const video = {id: value.id, title: plain(value.title, 300, 'the video title')};
  if (value.start !== undefined) {
    check(Number.isSafeInteger(value.start) && value.start >= 0, 'Use whole seconds for the video start time.');
    video.start = value.start;
  }
  return video;
}

export function youtubeLink({id, start}) {
  return 'https://www.youtube.com/watch?v=' + id + (start === undefined ? '' : '&t=' + start + 's');
}

export function youtubeID(url) {
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
  let id;
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1).replace(/\/$/, '');
  else if (/^(?:(?:www|m)\.)?youtube(?:-nocookie)?\.com$/.test(url.hostname)) {
    id = url.pathname === '/watch' ? url.searchParams.get('v') :
      url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})\/?$/)?.[1];
  }
  if (videoID.test(id)) return id;
}

export function parseVideo(input, title) {
  if (videoID.test(input)) return youtube({id: input, title});
  const url = new URL(webURL(input));
  const id = youtubeID(url);
  const seconds = url.searchParams.get('t') ?? url.searchParams.get('start');
  if (seconds === null) return youtube({id, title});
  check(/^\d+s?$/.test(seconds), 'Use whole seconds for the video start time.');
  return youtube({id, title, start: Number.parseInt(seconds, 10)});
}

export function checkTableSize(height, width) {
  check(height > 0 && height <= tableLimits.rows && width > 0 && width <= tableLimits.columns &&
    height * width <= tableLimits.cells, 'Use at most 200 rows, 100 columns and 3,000 cells per table.');
}

export function table(value) {
  fields(value, ['rows', 'heading']);
  const {rows, heading} = value;
  check(Array.isArray(rows) && rows.length && typeof heading === 'boolean', 'Check the table and header row.');
  const width = rows[0]?.length;
  checkTableSize(rows.length, width);
  let hasText = false;
  for (const row of rows) {
    check(Array.isArray(row) && row.length === width, 'Use the same number of cells in each row.');
    for (const cell of row) {
      check(typeof cell === 'string' && cell.length <= tableLimits.length &&
        !/[\p{Cc}\p{Bidi_Control}\p{Cs}\u2028\u2029\ufffe\uffff]/u.test(cell),
        'Keep each table cell on one line of plain text up to 2,000 characters.');
      if (cell.trim()) hasText = true;
    }
  }
  check(hasText, 'Fill in at least one table cell.');
  return {rows, heading};
}

// Text cells only. A fixed element set keeps table contents editable without
// accepting HTML from imported files, the form or the clipboard.
export function tableHTML(value, countCharacters) {
  const {rows, heading} = table(value);
  const lines = rows.map((row, i) => {
    const header = heading && i === 0;
    return '<tr>' + row.map(cell => {
      countCharacters?.(cell.length + 1);
      const text = escapeHTML(cell);
      return header ? '<th scope="col">' + text + '</th>' : '<td>' + text + '</td>';
    }).join('') + '</tr>';
  });
  const head = heading ? '<thead>' + lines.shift() + '</thead>\n' : '';
  return '<table>\n' + head + '<tbody>\n' + lines.join('\n') + '\n</tbody>\n</table>';
}

export function renderBody(ops, imageURL) {
  check(Array.isArray(ops) && ops.length <= 8000, 'Use fewer formatting changes in the article.');
  const blocks = [];
  let line = '', list = '', characters = 0, lines = 0, hasText = false;
  function countCharacters(length) {
    characters += length;
    check(characters <= articleLength, 'Keep the article under 100,000 characters.');
  }
  function setList(next) {
    if (next === list) return;
    if (list) blocks.push('</' + list + '>');
    if (next) blocks.push('<' + next + '>');
    list = next;
  }
  function finish(attrs) {
    check(++lines <= 2500, 'Use fewer paragraphs in the article.');
    setList(attrs.list === 'bullet' ? 'ul' : attrs.list === 'ordered' ? 'ol' : '');
    const tag = list ? 'li' : [2, 3, 4, 5, 6].includes(attrs.header) ? 'h' + attrs.header :
      attrs.blockquote ? 'blockquote' : 'p';
    blocks.push('<' + tag + '>' + (line || '<br>') + '</' + tag + '>');
    line = '';
  }

  for (const op of ops) {
    fields(op, ['insert', 'attributes']);
    const {insert, attributes: attrs = {}} = op;
    fields(attrs, ['bold', 'italic', 'underline', 'strike', 'code', 'script', 'link', 'header', 'blockquote', 'list']);
    if (typeof insert !== 'string') {
      fields(insert, ['photo', 'divider', 'youtube', 'table', 'emoji']);
      check(Object.keys(insert).length === 1, 'Choose one article block.');
      if ('emoji' in insert) {
        const {src, alt} = emoji(insert.emoji);
        const img = '<img class="article-emoji" src="' + imageURL(src) + '" alt="' + escapeHTML(alt) + '">';
        line += formatInline(img, attrs);
        continue;
      }
      if (line) finish({});
      setList('');
      if (insert.divider === true) blocks.push('<hr>');
      else if ('youtube' in insert) {
        const video = youtube(insert.youtube);
        countCharacters(video.title.length);
        blocks.push('<p class="article-video">' + linked(escapeHTML(video.title), youtubeLink(video)) + '</p>');
        hasText = true;
      } else if ('table' in insert) {
        blocks.push('<div class="article-table">' + tableHTML(insert.table, countCharacters) + '</div>');
        hasText = true;
      } else blocks.push(renderPhoto(insert.photo, imageURL));
      continue;
    }
    countCharacters(insert.length);
    check(!/[\x00-\x08\x0b-\x1f\p{Bidi_Control}\p{Cs}\ufffe\uffff]/u.test(insert),
      'Remove control characters from the article.');
    if (insert.trim()) hasText = true;
    const parts = insert.split('\n');
    for (const [index, part] of parts.entries()) {
      if (index) finish(attrs);
      if (part) line += formatInline(escapeHTML(part), attrs);
    }
  }
  if (line) finish({});
  setList('');
  check(hasText, 'Write some article text before submitting.');
  return blocks.join('\n');
}
