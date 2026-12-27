import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { draftFields, reviewSubmission } from './handler.mjs';
import { fail, json, readBytes, readInput, RequestError } from './http.mjs';
import { articleMedia, validSignature } from './media.mjs';
import { MEDIA_COUNT_LIMIT, MEDIA_ID, mediaTypes, privateMediaId, privateMediaPath } from './media-types.mjs';
import renderer from './render.cjs';

const PREFIX = '/api/editorial/automation/';
const tokenPattern = /^nws_agent_[A-Za-z0-9_-]{43}$/;
const importKeyPattern = /^[a-f0-9]{64}$/;
const tokenLifetime = 7 * 86400;
const editorialRoles = new Set(['editorial-writer', 'editorial-editor', 'superuser']);
const { bodyText, renderBody } = renderer;

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function scopedId(namespace, owner, key) {
  const hash = digest(`${namespace}:${owner}:${key}`);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function receipt(story) {
  return {
    id: story.id, title: story.title, status: story.status, version: story.version,
    path: `/admin/?story=${story.id}`, images: story.agentImport?.images ?? 0,
  };
}

async function manageCredentials(request, identity, store, id) {
  const { origin } = new URL(request.url);
  if (request.method !== 'GET' && request.headers.get('origin') !== origin) fail(403, 'Use a newsroom staff session to manage agent credentials.');
  const staff = await identity.getUser();
  if (!staff?.id || !staff.app_metadata?.roles?.some(role => editorialRoles.has(role))) {
    fail(401, 'Sign in with a newsroom staff account to manage agent credentials.');
  }
  if (!id && request.method === 'GET') return json({ credentials: await store.listCredentials(staff.id) });
  if (!id && request.method === 'POST') {
    const input = await readInput(request);
    const label = typeof input.label === 'string' ? input.label.trim() : '';
    if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) fail(422, 'Enter a credential label of up to 80 characters.');
    const token = `nws_agent_${randomBytes(32).toString('base64url')}`;
    const createdAt = Math.floor(Date.now() / 1000);
    const credential = { id: randomUUID(), label, createdAt, expiresAt: createdAt + tokenLifetime };
    if (!(await store.issue({ ...credential, userId: staff.id, digest: digest(token) }))) {
      fail(409, 'Revoke an existing agent credential before issuing another.');
    }
    return json({ credential, token }, 201);
  }
  if (MEDIA_ID.test(id ?? '') && request.method === 'DELETE') {
    if (!(await store.revoke(staff.id, id))) fail(404, 'Agent credential not found.');
    return json({ ok: true });
  }
  fail(404, 'Agent credential action not found.');
}

async function uploadImage(request, storyId, slot, user, operations, media) {
  if (!/^(0|[1-9]\d?)$/.test(slot) || Number(slot) >= MEDIA_COUNT_LIMIT) fail(422, 'Use up to 20 Word images in a draft.');
  const type = request.headers.get('content-type');
  const format = mediaTypes.get(type);
  if (format?.kind !== 'image') fail(415, 'Choose a JPEG, PNG, WebP, or GIF image.');
  const bytes = await readBytes(request, format.limit);
  if (bytes.length < 12 || !validSignature(type, bytes)) fail(415, 'The image contents do not match its format.');
  const id = scopedId('newsroom-import-image', storyId, slot);
  const asset = { id, storyId, type, size: bytes.length, complete: true, sha256: digest(bytes) };
  await operations.pruneImages(storyId);
  const existing = (await media.get(id))?.data;
  if (existing?.complete && existing.storyId === storyId && existing.sha256 === asset.sha256 && existing.type === type) {
    return json({ url: privateMediaPath(id) });
  }
  if (!(await operations.stageImage(asset, bytes, user))) {
    const saved = (await media.get(id))?.data;
    if (saved?.storyId !== storyId || saved.sha256 !== asset.sha256 || saved.type !== type) {
      fail(409, 'This image slot is already used, the upload budget was exceeded, or the import is no longer writable.');
    }
  }
  return json({ url: privateMediaPath(id) }, 201);
}

async function createImport(request, id, user, operations, stories, media, now) {
  const input = await readInput(request);
  const fields = draftFields({ title: input.title, deck: input.deck, author: input.author,
    category: input.category, body: input.body, bodyFormat: 'html' });
  const fingerprint = digest(JSON.stringify(fields));
  const found = async () => {
    const story = (await stories.get(id))?.data;
    if (!story) return null;
    if (story.owner !== user.userId || story.agentImport?.fingerprint !== fingerprint) {
      fail(409, 'This import key is already used. Use a new key for different content.');
    }
    return json({ story: receipt(story) });
  };
  const existing = await found();
  if (existing) return existing;
  renderBody(fields.body, 'html', (src, kind) => {
    if (kind !== 'image' || !privateMediaId(src)) fail(422, 'Word images must be uploaded with this import.');
    return src;
  });
  const assets = await articleMedia({ id, ...fields }, () => media);
  if (!bodyText(fields.body) && !assets.length) fail(422, 'The Word document has no article content.');
  const story = {
    ...fields, id, owner: user.userId, status: 'draft', version: 1, updatedAt: now(), reviewNote: '',
    agentImport: { fingerprint, images: assets.length, credentialId: user.credentialId },
  };
  if (!(await operations.createImport(story, assets.map(asset => asset.id), user))) {
    const current = await found();
    if (current) return current;
    fail(409, 'The import changed or an image expired. Retry the import with the same document and metadata.');
  }
  return json({ story: receipt(story) }, 201);
}

async function submitStory(request, id, user, operations, stories, now) {
  const input = await readInput(request);
  if (!Number.isSafeInteger(input.version) || input.version < 1) fail(422, 'Enter the saved draft version.');
  const entry = await stories.get(id);
  const story = entry?.data;
  if (!story || user.role === 'editorial-writer' && story.owner !== user.userId) fail(404, 'Story not found.');
  const alreadySubmitted = current => current?.status === 'in_review' && current.version === input.version + 1
    && current.agentSubmission?.userId === user.userId;
  if (alreadySubmitted(story)) return json({ story: receipt(story) });
  if (entry.etag !== input.version) fail(409, 'This story has changed. Check the current draft before submitting it.');
  const updated = {
    ...story, ...reviewSubmission(story), version: story.version + 1, updatedAt: now(),
    agentSubmission: { userId: user.userId, credentialId: user.credentialId },
  };
  if (!(await operations.submit(updated, entry.etag, user))) {
    const current = (await stories.get(id))?.data;
    if (alreadySubmitted(current)) return json({ story: receipt(current) });
    fail(409, 'This story or your access changed. Check the current draft before submitting it.');
  }
  return json({ story: receipt(updated) });
}

export function automationHandler({ identity, operations, stories, media, rateLimit = async () => true, now = () => new Date().toISOString() }) {
  return async request => {
    try {
      const pathname = new URL(request.url).pathname;
      if (!pathname.startsWith(PREFIX)) fail(404, 'Newsroom automation action not found.');
      const [area, key, action, slot, extra] = pathname.slice(PREFIX.length).split('/');
      if (area === 'credentials' && action === undefined) {
        if (!(await rateLimit('credentials', 25))) fail(429, 'Wait before changing agent credentials again.');
        return await manageCredentials(request, identity, operations, key);
      }
      const authorization = request.headers.get('authorization');
      const token = /^Bearer ([^ ]+)$/i.exec(authorization ?? '')?.[1];
      const user = tokenPattern.test(token ?? '') ? await operations.authenticate(digest(token)) : null;
      if (!user || !editorialRoles.has(user.role)) fail(401, 'A valid newsroom agent credential is required.');
      if (!(await rateLimit(`agent:${user.credentialId}`, 60))) fail(429, 'Wait before making another newsroom request.');
      if (area === 'imports' && importKeyPattern.test(key ?? '')) {
        const id = scopedId('newsroom-word-import', user.userId, key);
        if (action === 'images' && extra === undefined && request.method === 'PUT') {
          return await uploadImage(request, id, slot, user, operations, media);
        }
        if (action === undefined && request.method === 'POST') return await createImport(request, id, user, operations, stories, media, now);
      }
      if (area === 'stories' && MEDIA_ID.test(key ?? '') && action === 'submit' && slot === undefined && request.method === 'POST') {
        return await submitStory(request, key, user, operations, stories, now);
      }
      fail(404, 'Newsroom automation action not found.');
    } catch (error) {
      if (error instanceof RequestError) return json({ error: { message: error.message } }, error.status);
      console.error('Newsroom automation request failed:', error.name);
      return json({ error: { message: 'Newsroom automation is temporarily unavailable.' } }, 503);
    }
  };
}
