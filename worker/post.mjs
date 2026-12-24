import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { check, checkImageCount, metadata, photo, photoName, imagePrefix, renderBody } from '../assets/js/article.mjs';
import { validateWebP } from './image.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

export function makePost(article, today = new Date().toISOString().slice(0, 10), {kind = 'blog', user, credit} = {}) {
  const docs = kind === 'documents';
  const info = metadata(user ? {...article, author: credit?.author || user.login} : article, kind);
  if (user) {
    // Credit the first writer on edits, even for imported WordPress articles.
    // These fields come exclusively from GitHub and the original base blob.
    if (!credit || credit.github_id) {
      info.github_id = credit?.github_id || user.id;
      info.github_login = credit?.github_login || user.login;
    }
    if (credit && info.github_id !== user.id) {
      info.editor_id = user.id;
      info.editor_login = user.login;
    }
  }
  const {original, cover} = article;
  const slug = info.title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-|-$/g, '');
  const id = original?.id || (docs ? '' : today + '-') + (slug || 'article-' + digest(info.title).slice(0, 10));
  const directory = 'assets/img/' + kind + '/' + id + '/';
  const files = new Map();
  let uploads = 0, existingInline = 0;
  function imagePath(src, inline = true) {
    let bytes, name;
    if (photoName.test(src)) {
      check(original, 'Choose a new image for this article.');
      if (inline) checkImageCount(uploads, ++existingInline);
      name = src;
    } else {
      checkImageCount(++uploads, existingInline);
      const data = Buffer.from(src.slice(imagePrefix.length), 'base64');
      check(data.length <= 768 * 1024, 'Choose a smaller image.');
      bytes = validateWebP(data);
      name = digest(bytes).slice(0, 24) + '.webp';
    }
    const path = directory + name;
    if (!files.has(path) || bytes) files.set(path, bytes);
    return '/' + path;
  }
  if (cover !== null) {
    const {src, alt} = photo(cover);
    info.image = imagePath(src, false);
    info.image_alt = alt;
  }
  const html = renderBody(article.ops, src => "{{ '" + imagePath(src) + "' | relative_url }}")
    .replace(/<a href="\.\.\/documents\/([a-z0-9-]+)\/"/g, `<a href="{{ '/documents/$1/' | relative_url }}"`);
  // JSON strings and arrays are valid YAML scalars and sequences. Never accept
  // a source filename, arbitrary front matter, Liquid or HTML from the request.
  const front = Object.entries(info).map(([key, value]) => key + ': ' + JSON.stringify(value));
  const content = ['---', docs ? 'layout: document' : 'layout: post', ...front, '---', html, ''].join('\n');
  const key = digest(JSON.stringify([original?.id, original?.sha, info.title, info.author, info.description,
    info.tags, info.image_alt, info.image?.split('/').pop(), html.replaceAll('/' + directory, '/'), user?.id]));
  return {kind, id, original, title: info.title, files, content, branch: kind + '/' + key.slice(0, 24)};
}
