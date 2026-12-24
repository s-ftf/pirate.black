import { youtubeID } from './article.mjs';

const available = new Set(JSON.parse(document.querySelector('#video-images')?.textContent || '[]'));

// Decorate the displayed article only. The editor reads the original HTML
// and keeps the exact link, including start times and playlist parameters.
export function addVideoPreviews(prose) {
  const links = [];
  const shown = new Set();
  for (const link of prose.querySelectorAll('a[href]')) {
    const id = youtubeID(new URL(link.href));
    if (!id) continue;
    // Keep any thumbnail the author explicitly supplied as a linked image.
    if (link.querySelector('img')) {
      shown.add(id);
      continue;
    }
    const block = link.closest('p, li, blockquote, h2, h3, h4, h5, h6');
    if (block) links.push({link, id, block});
  }

  function thumbnail(link, id) {
    const file = 'yt-' + id + '.jpg';
    if (!available.has(file)) return;
    const frame = document.createElement('span');
    frame.className = 'video-thumbnail';
    const image = new Image();
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.onerror = () => {
      frame.remove();
      link.classList.remove('video-link');
      if (!link.textContent.trim()) link.remove();
    };
    image.src = new URL('../img/youtube/' + file, import.meta.url);
    frame.append(image);
    link.prepend(frame);
    link.classList.add('video-link');
    shown.add(id);
  }

  // A video block or a standalone URL takes precedence over mentions in prose.
  for (const {link, id, block} of links) {
    if (block.tagName === 'P' && block.textContent.trim() === link.textContent.trim()) {
      block.classList.add('article-video');
      thumbnail(link, id);
    }
  }
  const lastPreview = new Map();
  for (const {link, id, block} of links) {
    if (shown.has(id) || !available.has('yt-' + id + '.jpg')) continue;
    const preview = document.createElement('a');
    preview.href = link.href;
    preview.rel = 'noopener noreferrer';
    preview.setAttribute('aria-label', 'Watch on YouTube — ' + link.textContent.trim());
    thumbnail(preview, id);
    if (block.tagName === 'LI') block.append(preview);
    else (lastPreview.get(block) || block).after(preview);
    lastPreview.set(block, preview);
  }
}

const article = document.querySelector('.story[data-post] .prose');
if (article) addVideoPreviews(article);
