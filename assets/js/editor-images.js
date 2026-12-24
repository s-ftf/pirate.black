import { emoji, photo, photoName } from './article.mjs';

async function resize(file) {
  if (file.size > 10_000_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image up to 10 MB.');
  }
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.86, 0.72, 0.56]) {
    const src = canvas.toDataURL('image/webp', quality);
    if (!src.startsWith('data:image/webp;')) throw new Error('This browser cannot create WebP images.');
    if (src.length <= 1048599) return src;
  }
  throw new Error('This image is too large after compression. Choose a smaller file.');
}

export function registerEmbeds(imageURL) {
  const BlockEmbed = Quill.import('blots/block/embed');
  const { EmbedBlot } = Quill.import('parchment');
  class Emoji extends EmbedBlot {
    static blotName = 'emoji';
    static tagName = 'img';
    static className = 'article-emoji';
    static create(value) {
      const {src, alt} = emoji(value);
      const img = super.create();
      img.dataset.name = src;
      img.src = imageURL(src);
      img.alt = alt;
      return img;
    }
    static value(img) {
      if (!photoName.test(img.dataset.name)) return null;
      return {src: img.dataset.name, alt: img.alt};
    }
  }
  class Divider extends BlockEmbed {
    static blotName = 'divider';
    static tagName = 'hr';
    static value() { return true; }
  }
  class Photo extends BlockEmbed {
    static blotName = 'photo';
    static tagName = 'figure';
    static create(value) {
      const node = super.create();
      const img = document.createElement('img');
      img.src = imageURL(value.src);
      if (photoName.test(value.src)) img.dataset.name = value.src;
      img.alt = value.alt;
      img.title = 'Edit image';
      node.contentEditable = 'false';
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      node.setAttribute('aria-label', 'Edit image, ' + value.alt);
      node.append(img);
      // While composing, clicking a linked image opens the editor.
      if (value.href) node.dataset.href = value.href;
      if (value.caption) {
        const label = document.createElement('figcaption');
        label.textContent = value.caption;
        node.append(label);
      }
      return node;
    }
    static value(node) {
      const img = node.firstElementChild;
      const value = {src: img.dataset.name || img.src, alt: img.alt};
      if (node.dataset.href) value.href = node.dataset.href;
      const label = node.querySelector('figcaption');
      if (label) value.caption = label.textContent;
      return value;
    }
  }
  Quill.register(Emoji);
  Quill.register(Divider);
  Quill.register(Photo);
}

const dialog = document.querySelector('#photo-dialog');
const form = dialog.querySelector('form');
const preview = dialog.querySelector('img');
const file = form.querySelector('#file');
const alt = form.querySelector('#alt');
const caption = form.querySelector('#caption');
const href = form.querySelector('#photo-link');
const error = form.querySelector('[role="alert"]');
const remove = form.querySelector('#remove-photo');
const save = form.querySelector('[type="submit"]');
let selected, update, request = 0;

export function choosePhoto(existing, callback, {droppedFile, cover = false} = {}) {
  form.reset();
  error.textContent = '';
  update = callback;
  selected = existing?.src;
  alt.value = existing?.alt || '';
  caption.closest('label').hidden = href.closest('label').hidden = cover;
  caption.value = existing?.caption || '';
  href.value = existing?.href || '';
  remove.hidden = !existing;
  save.disabled = false;
  preview.hidden = !existing;
  if (existing) preview.src = existing.url;
  dialog.querySelector('h2').textContent = existing ? 'Edit image' : 'Add image';
  dialog.showModal();
  if (droppedFile) loadFile(droppedFile);
}

async function loadFile(input) {
  const next = ++request;
  save.disabled = true;
  error.textContent = '';
  try {
    const src = await resize(input);
    if (next !== request) return;
    selected = src;
    preview.src = src;
    preview.hidden = false;
    alt.focus();
  } catch (err) {
    if (next !== request) return;
    error.textContent = err.name === 'InvalidStateError' ? 'This image could not be opened.' : err.message;
    file.value = '';
  } finally {
    if (next === request) save.disabled = false;
  }
}

file.onchange = () => { if (file.files[0]) loadFile(file.files[0]); };
dialog.onclose = () => { request++; preview.removeAttribute('src'); selected = null; };
form.querySelector('#cancel-photo').onclick = () => dialog.close();
remove.onclick = () => { dialog.close(); update(null); };
form.onsubmit = event => {
  event.preventDefault();
  try {
    if (!selected) throw new Error('Choose an image first.');
    const input = {src: selected, alt: alt.value};
    if (caption.value.trim()) input.caption = caption.value.trim();
    if (href.value.trim()) input.href = href.value.trim();
    const value = photo(input, true);
    dialog.close();
    update(value);
  } catch (err) {
    error.textContent = err.message;
  }
};
