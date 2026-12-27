import DOMPurify from 'dompurify';
import { WORD_LIMIT } from '../editorial/media-types.mjs';
import { uploadFile } from './uploads.js';

function readWord(buffer, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./word-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(() => reject(new Error('Word import timed out. Try a smaller document.'))), 25_000);
    const abort = () => finish(() => reject(signal.reason));
    function finish(callback) {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort', abort);
      callback();
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.addEventListener('error', () => finish(() => reject(new Error('Could not open the Word importer. Reload and try again.'))), { once: true });
    worker.onmessage = ({ data }) => finish(() => data.error ? reject(new Error(data.error)) : resolve(data));
    worker.postMessage(buffer, [buffer]);
  });
}

export async function importWord({ file, signal, prepareDraft, hasHeadline, status }) {
  if (!/\.docx$/i.test(file.name)) throw new Error('Choose a Word document ending in .docx.');
  if (file.size > WORD_LIMIT) throw new Error('Choose a Word document of 12 MB or less.');
  status('Reading the Word document…');
  const { html, images } = await readWord(await file.arrayBuffer(), signal);
  const article = document.createElement('div');
  article.append(DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'blockquote', 'ul', 'ol', 'li', 'hr', 'sup', 'sub', 'a', 'img', 'table', 'tbody', 'thead', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'start', 'colspan', 'rowspan'],
  }));
  const inlineImages = [...article.querySelectorAll('img')];
  const byKey = new Map(images.map(image => [image.key, image]));
  if (inlineImages.some(image => !byKey.has(image.getAttribute('src')))) {
    throw new Error('A Word image is linked externally. Embed the original image in Word, then try again.');
  }
  const title = article.firstElementChild?.matches('h1') ? article.firstElementChild : null;
  const suggested = title?.textContent.trim() || file.name.replace(/\.docx$/i, '').trim() || 'Untitled story';
  if (title && !hasHeadline()) title.remove();
  for (const heading of article.querySelectorAll('h1')) {
    const replacement = document.createElement('h2');
    replacement.append(...heading.childNodes);
    heading.replaceWith(replacement);
  }
  if (!article.textContent.trim() && !inlineImages.length) throw new Error('This Word document has no article content to import.');
  if (article.innerHTML.length > 75_000) throw new Error('This document is too long for one story. Split it in Word and try again.');

  if (inlineImages.length) {
    const story = await prepareDraft(suggested);
    for (const [index, image] of inlineImages.entries()) {
      const { type, bytes } = byKey.get(image.getAttribute('src'));
      status(`Uploading Word image ${index + 1} of ${inlineImages.length}…`);
      image.setAttribute('src', await uploadFile({ story, file: new Blob([bytes], { type }), type, signal }));
    }
  }
  signal.throwIfAborted();
  return { body: article.innerHTML, headline: suggested.slice(0, 180) };
}
