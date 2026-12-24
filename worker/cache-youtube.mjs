// Cache still images for newly linked videos when building Pages. Only a
// validated YouTube ID leaves the build. Missing thumbnails keep their links.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { youtubeID } from '../assets/js/article.mjs';

const folder = 'assets/img/youtube';
const file = id => folder + '/yt-' + id + '.jpg';
const ids = new Set();
for (const directory of ['_posts', '_documents']) for (const name of readdirSync(directory).filter(name => name.endsWith('.html'))) {
  const source = readFileSync(directory + '/' + name, 'utf8');
  for (const [, href] of source.matchAll(/<a href="(https?:\/\/[^"]+)"/g)) {
    const url = URL.parse(href.replaceAll('&amp;', '&'));
    const id = url && youtubeID(url);
    if (id && !existsSync(file(id))) ids.add(id);
  }
}

async function cache(id) {
  for (const size of ['sddefault', 'hqdefault']) {
    try {
      const response = await fetch('https://i.ytimg.com/vi/' + id + '/' + size + '.jpg', {
        redirect: 'error', signal: AbortSignal.timeout(5000)
      });
      if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 512_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) continue;
      writeFileSync(file(id), bytes, {flag: 'wx'});
      return;
    } catch {
      // Thumbnail availability must not prevent the article from publishing.
    }
  }
  console.warn('No thumbnail available for YouTube video ' + id);
}

mkdirSync(folder, {recursive: true});
const queue = [...ids];
while (queue.length) await Promise.all(queue.splice(0, 4).map(cache));
