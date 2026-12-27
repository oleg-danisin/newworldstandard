import { fail, json, PRIVATE_HEADERS, readBytes, readInput } from './http.mjs';
import { CHUNK_SIZE, MEDIA_ID, MEDIA_COUNT_LIMIT, STORY_MEDIA_LIMIT, mediaTypes, privateMediaId, privateMediaPath } from './media-types.mjs';
import renderer from './render.cjs';

const { renderBody } = renderer;

function chunkBytes(asset, index) {
  return Math.min(CHUNK_SIZE, asset.size - index * CHUNK_SIZE);
}

export function validSignature(type, bytes) {
  const header = bytes.subarray(0, 12);
  const hex = header.toString('hex');
  const text = header.toString('ascii');
  const signatures = {
    'image/jpeg': () => hex.startsWith('ffd8ff'),
    'image/png': () => hex.startsWith('89504e470d0a1a0a'),
    'image/webp': () => text.startsWith('RIFF') && text.slice(8) === 'WEBP',
    'image/gif': () => /^(GIF87a|GIF89a)/.test(text),
    'video/mp4': () => text.slice(4, 8) === 'ftyp',
    'video/webm': () => hex.startsWith('1a45dfa3'),
  };
  return Boolean(signatures[type]?.());
}

export async function startUpload(request, story, storage) {
  if (story.status !== 'draft') fail(409, 'Media can only be added to a draft.');
  const { id, type, size } = await readInput(request);
  if (!MEDIA_ID.test(id ?? '')) fail(422, 'Invalid upload identifier.');
  const format = mediaTypes.get(type);
  if (!format) fail(415, 'Choose a JPEG, PNG, WebP, GIF, MP4, or WebM file.');
  if (!Number.isSafeInteger(size) || size < 12 || size > format.limit) {
    fail(413, `${format.kind === 'image' ? 'Images' : 'Videos'} must be at most ${format.limit / (1024 * 1024)} MB.`);
  }
  const data = { id, storyId: story.id, type, size, complete: false };
  if (!(await storage.create(data))) {
    const existing = (await storage.get(id))?.data;
    if (existing?.storyId !== story.id || existing?.type !== type || existing?.size !== size) {
      fail(409, 'This upload identifier is already in use.');
    }
  }
  return json({ id, url: privateMediaPath(id), chunkSize: CHUNK_SIZE }, 201);
}

export async function uploadRequest(request, storage, storyStore, mayRead, user, [, , id, action, index, extra]) {
  if (!MEDIA_ID.test(id ?? '') || extra !== undefined) fail(404, 'Media not found.');
  const entry = await storage.get(id);
  if (!entry) fail(404, 'Media not found.');
  const asset = entry.data;
  const story = (await storyStore.get(asset.storyId))?.data;
  if (!mayRead(story, user)) fail(404, 'Media not found.');

  if (!action && ['GET', 'HEAD'].includes(request.method)) {
    if (!asset.complete) fail(404, 'Media not found.');
    return serveMedia(request, storage, asset);
  }
  if (story.status !== 'draft') fail(409, 'Media can only be added to a draft.');
  if (action === 'chunks' && request.method === 'PUT' && /^\d{1,2}$/.test(index ?? '')) {
    const part = Number(index);
    const size = chunkBytes(asset, part);
    if (size <= 0) fail(404, 'Upload part not found.');
    if (request.headers.get('content-type') !== 'application/octet-stream') fail(415, 'Send a binary upload part.');
    const bytes = await readBytes(request, size);
    if (bytes.length !== size) fail(422, 'This upload part is shorter than expected.');
    if (part === 0 && !validSignature(asset.type, bytes)) fail(415, 'The file contents do not match its format.');
    if (asset.complete || !(await storage.putChunk(id, part, bytes))) {
      const existing = await storage.getChunk(id, part);
      if (!existing || !Buffer.from(existing).equals(bytes)) fail(409, 'This upload part has already been stored.');
    }
    return json({ ok: true });
  }
  if (action === 'complete' && index === undefined && request.method === 'POST') {
    if (!asset.complete) {
      const available = await Promise.all(Array.from({ length: Math.ceil(asset.size / CHUNK_SIZE) }, (_, part) => (
        storage.hasChunk(id, part)
      )));
      if (available.includes(false)) fail(409, 'The upload is incomplete.');
      if (!(await storage.complete(asset, entry.etag)) && !(await storage.get(id))?.data.complete) {
        fail(409, 'The upload could not be finalized. Try again.');
      }
    }
    return json({ url: privateMediaPath(id) });
  }
  fail(404, 'Media not found.');
}

function serveMedia(request, storage, asset) {
  const range = request.headers.get('range');
  const headers = {
    ...PRIVATE_HEADERS, 'Content-Type': asset.type, 'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  let start = 0;
  let end = asset.size - 1;
  if (range) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (parts && (parts[1] || parts[2])) {
      if (parts[1]) {
        start = Number(parts[1]);
        if (parts[2]) end = Math.min(Number(parts[2]), end);
      } else {
        start = Math.max(0, asset.size - Number(parts[2]));
      }
    } else {
      start = asset.size;
    }
    if (start >= asset.size || end < start) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${asset.size}` } });
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${asset.size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  let part = Math.floor(start / CHUNK_SIZE);
  const stream = request.method === 'HEAD' ? null : new ReadableStream({
    async pull(controller) {
      const offset = part * CHUNK_SIZE;
      const bytes = await storage.getChunk(asset.id, part);
      if (!bytes) throw new Error('Stored media part is missing');
      const data = new Uint8Array(bytes);
      controller.enqueue(data.subarray(Math.max(0, start - offset), Math.min(data.length, end - offset + 1)));
      part += 1;
      if (part * CHUNK_SIZE > end) controller.close();
    },
  });
  return new Response(stream, { status: range ? 206 : 200, headers });
}

export async function articleMedia(story, storage, { allowPrivate = true } = {}) {
  const sources = new Map();
  const collect = (path, kind) => {
    const id = privateMediaId(path);
    if (id) {
      if (!allowPrivate) fail(422, 'Upload files after saving the draft.');
      if (sources.has(id) && sources.get(id) !== kind) fail(422, 'An uploaded file is used as the wrong media type.');
      sources.set(id, kind);
    }
    return path;
  };
  collect(story.cover, 'image');
  renderBody(story.body, story.bodyFormat, collect);
  if (sources.size > MEDIA_COUNT_LIMIT) fail(422, `Use up to ${MEDIA_COUNT_LIMIT} uploaded files in one story.`);
  if (!sources.size) return [];
  const store = storage();
  const assets = await Promise.all([...sources].map(async ([id, kind]) => {
    const asset = (await store.get(id))?.data;
    if (!asset?.complete || asset.storyId !== story.id || mediaTypes.get(asset.type)?.kind !== kind) {
      fail(422, 'An uploaded file is missing or belongs to a different story.');
    }
    return asset;
  }));
  if (assets.reduce((size, asset) => size + asset.size, 0) > STORY_MEDIA_LIMIT) {
    fail(422, 'Use up to 36 MB of uploaded media in one story.');
  }
  return assets;
}

export async function mediaBytes(asset, storage) {
  const parts = await Promise.all(Array.from({ length: Math.ceil(asset.size / CHUNK_SIZE) }, async (_, index) => {
    const part = await storage.getChunk(asset.id, index);
    if (!part) throw new Error('A publication media file is incomplete');
    return Buffer.from(part);
  }));
  return Buffer.concat(parts, asset.size);
}
