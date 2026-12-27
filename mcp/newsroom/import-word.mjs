import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname, isAbsolute } from 'node:path';
import yauzl from 'yauzl';
import { WORD_LIMIT } from '../../editorial/media-types.mjs';
import { convertWord } from '../../editorial/word-conversion.mjs';
import article from '../../editorial/article.cjs';
import renderer from '../../editorial/render.cjs';
import { agentCredential, newsroomOrigin, newsroomRequest } from './client.mjs';

const expandedLimit = 64 * 1024 * 1024;
const { bodyText, renderBody } = renderer;
const { escapeHtml } = article;

async function readDocument(path) {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== '.docx') {
    throw new Error('Provide the absolute path to a Word .docx document.');
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > WORD_LIMIT) throw new Error('Choose a Word file of 12 MB or less.');
    const buffer = Buffer.alloc(info.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const { bytesRead } = await file.read(buffer, used, buffer.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used !== info.size) throw new Error('The Word file changed while it was being read. Try again.');
    return buffer.subarray(0, used);
  } finally {
    await file.close();
  }
}

async function verifyArchive(buffer, signal) {
  const zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true, strictFileNames: true });
  let expanded = 0;
  const files = new Set();
  try {
    if (zip.entryCount > 1024) throw new Error('The Word document contains too many packaged files.');
    for await (const entry of zip.eachEntry()) {
      signal?.throwIfAborted();
      if (files.has(entry.fileName)) throw new Error('The Word document contains duplicate packaged files.');
      files.add(entry.fileName);
      if (entry.fileName.endsWith('/')) continue;
      if (expanded + entry.uncompressedSize > expandedLimit) throw new Error('The expanded Word document is too large.');
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        signal?.throwIfAborted();
        expanded += chunk.length;
        if (expanded > expandedLimit) throw new Error('The expanded Word document is too large.');
      }
    }
    if (!files.has('[Content_Types].xml') || !files.has('word/document.xml')) {
      throw new Error('Choose a valid Word .docx document.');
    }
  } finally {
    zip.close();
  }
}

function removeLeadingDuplicate(html, value) {
  const first = /^\s*<(p|h[1-6])\b[^>]*>[\s\S]*?<\/\1>/i.exec(html);
  if (!first || /<(?:img|video)\b/i.test(first[0])) return html;
  const normalize = text => bodyText(text).replace(/\s+/g, ' ').trim();
  return normalize(first[0]) === normalize(escapeHtml(value)) ? html.slice(first[0].length) : html;
}

export async function importDocument({ path, title, deck, byline, section, copy_label = '' }, signal) {
  const token = await agentCredential();
  const buffer = await readDocument(path);
  await verifyArchive(buffer, signal);
  const { html, images } = await convertWord({ buffer });
  signal?.throwIfAborted();
  const metadata = { title, deck, author: byline, category: section };
  const frontMatterRemoved = removeLeadingDuplicate(removeLeadingDuplicate(html, title), deck)
    .replace(/<(\/?)[hH]1(?=[\s>])/g, '<$1h2');
  const imageSlots = new Map(images.map((image, index) => [image.key, index]));
  const referenced = new Set();
  const prepared = renderBody(frontMatterRemoved, 'html', (src, kind) => {
    const slot = imageSlots.get(src);
    if (slot === undefined || kind !== 'image') throw new Error('Use embedded images for Word imports.');
    referenced.add(slot);
    return src;
  });
  if (prepared.length > 75_000) throw new Error('The Word document is too long for one story.');
  if (!bodyText(prepared) && !referenced.size) throw new Error('The Word document has no article content.');
  const key = createHash('sha256').update(buffer).update(JSON.stringify([metadata, copy_label])).digest('hex');
  const endpoint = `/automation/imports/${key}`;
  const urls = new Map();
  for (const slot of referenced) {
    const { type, bytes } = images[slot];
    const { data } = await newsroomRequest(`${endpoint}/images/${slot}`, {
      method: 'PUT', token, type, body: bytes, signal,
    });
    if (!/^\/api\/editorial\/media\/[\da-f-]{36}$/.test(data.url ?? '')) throw new Error('The newsroom returned an invalid image URL.');
    urls.set(images[slot].key, data.url);
  }
  const body = renderBody(prepared, 'html', src => urls.get(src));
  const { data } = await newsroomRequest(endpoint, {
    method: 'POST', token, body: { ...metadata, body }, signal,
  });
  return { ...data.story, url: newsroomOrigin() + data.story.path };
}

export async function submitForReview({ story_id, version }, signal) {
  const { data } = await newsroomRequest(`/automation/stories/${story_id}/submit`, {
    method: 'POST', token: await agentCredential(), body: { version }, signal,
  });
  return { ...data.story, url: newsroomOrigin() + data.story.path };
}
