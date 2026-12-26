import { check, documentId, linkURL, metadata, parseVideo, photo, photoName, postId,
  renderBody, table, youtubeLink } from './article.mjs';

export function readTable(node) {
  const grid = node.querySelector(':scope > table');
  check(grid && node.children.length === 1 && !grid.caption, 'Unsupported table structure.');
  const rows = Array.from(grid.rows, row => Array.from(row.cells, cell => {
    check(!cell.childElementCount && cell.colSpan === 1 && cell.rowSpan === 1, 'Use plain text in table cells.');
    return cell.textContent;
  }));
  return table({rows, heading: Boolean(grid.tHead)});
}

function readVideo(node) {
  const a = node.querySelector(':scope > a');
  const href = a?.getAttribute('href');
  check(href && a.textContent === node.textContent, 'Unsupported video link.');
  const video = parseVideo(href, a.textContent);
  check(youtubeLink(video) === href, 'Unsupported video link.');
  return video;
}

function imageName(path, folder) {
  check(typeof path === 'string' && path.startsWith(folder) && photoName.test(path.slice(folder.length)),
    'Unsupported article image.');
  return path.slice(folder.length);
}

const unsupported = 'This page has custom formatting. Please edit the source on GitHub.';

export function readPhoto(node, folder) {
  const figure = node.tagName === 'FIGURE';
  const img = figure ? node.querySelector('img') : node;
  check(img && (!figure || node.querySelectorAll('img').length === 1), unsupported);
  const value = {src: imageName(img.getAttribute('src'), folder), alt: img.alt};
  if (figure) {
    if (img.parentElement.tagName === 'A') value.href = img.parentElement.getAttribute('href');
    const caption = node.querySelector('figcaption');
    if (caption) value.caption = caption.textContent;
    check((caption?.textContent || '').trim() === node.textContent.trim(), unsupported);
  }
  return photo(value, figure);
}

// The editor and the review page both read the same subset of article HTML.
export function readProse(prose, folder, base) {
  const ops = [];
  function readInline(node, attributes) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        ops.push({insert: child.textContent, attributes});
      } else if (child.tagName === 'IMG' && child.classList.contains('article-emoji')) {
        ops.push({insert: {emoji: readPhoto(child, folder)}, attributes});
      } else if (child.tagName === 'A') {
        let href = child.getAttribute('href');
        if (href?.startsWith(base + '/documents/')) href = '..' + href.slice(base.length);
        readInline(child, {...attributes, link: linkURL(href)});
      } else if (child.tagName === 'SUP' || child.tagName === 'SUB') {
        readInline(child, {...attributes, script: child.tagName === 'SUB' ? 'sub' : 'super'});
      } else if (child.tagName !== 'BR') {
        const format = {STRONG: 'bold', EM: 'italic', U: 'underline', S: 'strike', CODE: 'code'}[child.tagName];
        check(format, unsupported);
        readInline(child, {...attributes, [format]: true});
      }
    }
  }
  function readLine(node, attributes) {
    readInline(node, {});
    ops.push({insert: '\n', attributes});
  }
  for (const node of prose.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) continue;
    if (node.tagName === 'IMG' || node.tagName === 'FIGURE') ops.push({insert: {photo: readPhoto(node, folder)}});
    else if (node.tagName === 'HR') ops.push({insert: {divider: true}});
    else if (node.classList?.contains('article-table')) ops.push({insert: {table: readTable(node)}});
    else if (node.classList?.contains('article-video')) ops.push({insert: {youtube: readVideo(node)}});
    else if (/^H[2-6]$/.test(node.tagName)) readLine(node, {header: Number(node.tagName[1])});
    else if (node.tagName === 'UL' || node.tagName === 'OL') {
      for (const li of node.children) readLine(li, {list: node.tagName === 'UL' ? 'bullet' : 'ordered'});
    } else {
      const format = {P: {}, BLOCKQUOTE: {blockquote: true}}[node.tagName];
      check(format, unsupported);
      readLine(node, format);
    }
  }
  return ops;
}

// The Worker writes one JSON value per line. Never interpret arbitrary YAML,
// include additional fields, or let a second byline override the first.
function readFront(front, kind, folder) {
  const data = Object.create(null);
  const lines = front.split('\n');
  check(lines.shift() === '---' && lines.shift() === 'layout: ' + (kind === 'blog' ? 'post' : 'document'), unsupported);
  for (const line of lines) {
    const colon = line.indexOf(': ');
    const key = line.slice(0, colon);
    check(colon > 0 && !Object.hasOwn(data, key), unsupported);
    data[key] = JSON.parse(line.slice(colon + 2));
  }
  const {title, author, description, tags, image, image_alt} = data;
  const info = metadata({title, author, description, tags, original: null}, kind);
  for (const name of ['github', 'editor']) {
    const id = name + '_id', login = name + '_login';
    if (data[id] === undefined) continue;
    check(Number.isSafeInteger(data[id]) && data[id] > 0 &&
      typeof data[login] === 'string' && /^[\w-]+$/.test(data[login]), unsupported);
    info[id] = data[id];
    info[login] = data[login];
  }
  if (image !== undefined) {
    const cover = photo({src: imageName(image, folder), alt: image_alt});
    info.image = image;
    info.image_alt = cover.alt;
  }
  check(lines.join('\n') === Object.entries(info).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n'),
    unsupported);
  return info;
}

export function readSource(source, kind, id, rawRoot) {
  check((kind === 'blog' || kind === 'documents') && typeof id === 'string' &&
    (kind === 'blog' ? postId : documentId).test(id), 'Invalid page address.');
  check(typeof rawRoot === 'string' &&
    /^https:\/\/raw\.githubusercontent\.com\/[\w-]+\/(?!\.{1,2}\/)[\w.-]+\/[a-f0-9]{40}$/.test(rawRoot),
    'Invalid review revision.');
  const folder = '/assets/img/' + kind + '/' + id + '/';
  const split = source.indexOf('\n---\n');
  check(split > 0, unsupported);
  const info = readFront(source.slice(0, split), kind, folder);
  const body = source.slice(split + 5);

  // Parse into an inert template. No nodes from the PR enter the live page.
  // Only the two relative_url forms emitted by makePost may be resolved.
  const template = document.createElement('template');
  template.innerHTML = body.replace(/\{\{ '(\/(?:assets\/img|documents)\/[a-z0-9.\/-]+)' \| relative_url \}\}/g, '$1');
  const ops = readProse(template.content, folder, '');
  const canonical = renderBody(ops, src => "{{ '" + folder + src + "' | relative_url }}")
    .replace(/<a href="\.\.\/documents\/([a-z0-9-]+)\/"/g, `<a href="{{ '/documents/$1/' | relative_url }}"`);
  check(body === canonical + '\n', unsupported);
  if (info.image) info.image = rawRoot + info.image;
  return {...info, ops, html: renderBody(ops, src => rawRoot + folder + src)};
}
