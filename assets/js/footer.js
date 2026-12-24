import { loadLatestXPost } from './api.js?v=7';

async function setupXPost() {
  const card = document.querySelector('#x-feed .x-post');
  if (!card) return;
  try {
    const post = await loadLatestXPost();
    if (!post) return;

    const description = card.querySelector('.x-post-text');
    const time = card.querySelector('time');
    const link = card.querySelector('.x-post-footer a');
    const date = new Date(post.timestamp);
    const template = document.createElement('template');
    template.innerHTML = post.title.replaceAll('<', '&lt;');
    const headline = template.content.textContent.split('\n').find(line => /\p{L}/u.test(line))?.trim();
    if (!headline) return;

    description.textContent = headline;
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    link.href = post.href;
    link.firstChild.textContent = 'View post';
    description.hidden = false;
    time.hidden = false;
  } catch { /* Keep the direct profile link when the feed is unavailable. */ }
}

// Avoid contacting the feed service until the footer is close to view.
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      setupXPost();
    }
  }, { rootMargin: '500px' });
  observer.observe(document.getElementById('community'));
} else setupXPost();
