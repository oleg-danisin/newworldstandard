import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { editorialHandler } from '../editorial/handler.mjs';
import { githubPublisher } from '../editorial/github.mjs';
import { CHUNK_SIZE, privateMediaPath } from '../editorial/media-types.mjs';

const origin = 'https://newsroom.test';
const articleTemplate = readFileSync(new URL('../templates/article-template.html', import.meta.url), 'utf8');
const storyId = '77777777-7777-4777-8777-777777777777';
const videoType = 'video/mp4';
const draft = {
  id: storyId, owner: 'writer', version: 1, status: 'draft', author: 'Staff writer', category: 'Ideas',
  title: 'A story with media', deck: 'Draft deck', body: '<p>Article text.</p>', bodyFormat: 'html', tags: [], cover: '',
};

function fixture() {
  const stories = new Map([[storyId, { data: draft, etag: '1' }]]);
  const assets = new Map();
  const chunks = new Map();
  const store = {
    get: async id => assets.get(id),
    async create(asset) {
      if (assets.has(asset.id)) return false;
      assets.set(asset.id, { data: asset, etag: '1' });
      return true;
    },
    async complete(asset, etag) {
      if (assets.get(asset.id)?.etag !== etag) return false;
      assets.set(asset.id, { data: { ...asset, complete: true }, etag: '2' });
      return true;
    },
    async putChunk(id, part, bytes) {
      const key = `${id}/${part}`;
      if (chunks.has(key)) return false;
      chunks.set(key, bytes);
      return true;
    },
    getChunk: async (id, part) => chunks.get(`${id}/${part}`),
    hasChunk: async (id, part) => chunks.has(`${id}/${part}`),
  };

  async function request(user, path, method = 'GET', body, headers = {}) {
    const handler = editorialHandler({
      articleTemplate,
      identity: { getUser: async () => user && { id: user, app_metadata: { roles: [user === 'editor' ? 'editorial-editor' : 'editorial-writer'] } } },
      storage: () => ({
        get: async id => stories.get(id),
        save: async (entry, etag) => {
          if ((stories.get(entry.id)?.etag ?? null) !== etag) return null;
          stories.set(entry.id, { data: entry, etag: String(entry.version) });
          return String(entry.version);
        },
      }), mediaStorage: () => store,
    });
    const binary = Buffer.isBuffer(body);
    return handler(new Request(`${origin}/api/editorial${path}`, {
      method, headers: { Origin: origin, 'Content-Type': binary ? 'application/octet-stream' : 'application/json', ...headers },
      ...(body && { body: binary ? body : JSON.stringify(body) }),
    }));
  }

  return { request, store };
}

test('private upload validates the file and serves video byte ranges across chunks', async () => {
  const { request } = fixture();
  const id = randomUUID();
  const path = `/media/${id}`;
  const start = `/stories/${storyId}/media`;
  const first = Buffer.alloc(CHUNK_SIZE, 0x41);
  first.write('ftyp', 4);
  const last = Buffer.from('next part');
  const size = first.length + last.length;

  assert.equal((await request('writer', start, 'POST', { id, type: 'image/svg+xml', size })).status, 415);
  assert.equal((await request('writer', start, 'POST', { id, type: videoType, size })).status, 201);
  assert.equal((await request('other', `${path}/chunks/0`, 'PUT', first)).status, 404);
  assert.equal((await request('writer', `${path}/chunks/0`, 'PUT', Buffer.alloc(CHUNK_SIZE))).status, 415);
  assert.equal((await request('writer', `${path}/complete`, 'POST')).status, 409);
  assert.equal((await request('writer', `${path}/chunks/0`, 'PUT', first)).status, 200);
  assert.equal((await request('writer', `${path}/chunks/0`, 'PUT', first)).status, 200);
  assert.equal((await request('writer', `${path}/chunks/1`, 'PUT', last)).status, 200);
  assert.equal((await request('writer', `${path}/complete`, 'POST')).status, 200);
  assert.equal((await request(null, path)).status, 401);
  assert.equal((await request('other', path)).status, 404);
  const suffix = await request('editor', path, 'GET', undefined, { Range: 'bytes=-4' });
  assert.equal(await suffix.text(), 'part');
  const range = await request('editor', path, 'GET', undefined, { Range: `bytes=${CHUNK_SIZE - 1}-${CHUNK_SIZE + 1}` });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes ${CHUNK_SIZE - 1}-${CHUNK_SIZE + 1}/${size}`);
  assert.equal(range.headers.get('cache-control'), 'private, no-store');
  assert.equal(await range.text(), 'Ane');
  assert.equal((await request('writer', path, 'HEAD', undefined, { Origin: '' })).headers.get('content-length'), String(size));
  assert.equal((await request('writer', path, 'GET', undefined, { Range: 'bytes=90000000-' })).status, 416);

  const copy = { ...draft, body: `<p>Photo</p><img src="${privateMediaPath(id)}" alt="incorrect">` };
  assert.equal((await request('writer', `/stories/${storyId}`, 'PATCH', copy)).status, 422);
  copy.body = `<video src="${privateMediaPath(id)}" aria-label="Short clip"></video>`;
  const saved = await request('writer', `/stories/${storyId}`, 'PATCH', copy);
  assert.equal(saved.status, 200);
  assert.match((await saved.json()).story.editorHtml, /controls playsinline preload="metadata"/);
  const preview = await request('editor', `/stories/${storyId}/preview`);
  assert.match(preview.headers.get('content-security-policy'), /media-src 'self'/);
  assert.match(await preview.text(), /aria-label="Short clip"/);
});

test('publication commits article and media together and recognizes a successful retry', async () => {
  const id = randomUUID();
  const bytes = Buffer.from('video fixture');
  let committed;
  let publicSource;
  const asset = { id, storyId, type: videoType, size: bytes.length, complete: true };
  const story = { ...draft, slug: 'media-story', publishStartedAt: '2026-12-27T00:00:00Z',
    body: `<video src="${privateMediaPath(id)}" aria-label="Clip"></video>` };
  const writes = [];
  const publish = githubPublisher({
    repo: 'newsroom/website', branch: 'main', token: 'fixture',
    mediaStorage: () => ({ getChunk: async () => bytes }),
    fetcher: async (url, { method, body }) => {
      const path = new URL(url).pathname.replace('/repos/newsroom/website', '');
      const payload = body && JSON.parse(body);
      if (method !== 'GET') writes.push(path);
      if (path.startsWith('/contents/')) {
        return committed ? Response.json({ encoding: 'base64', content: Buffer.from(publicSource).toString('base64') }) : new Response(null, { status: 404 });
      }
      if (path === '/git/blobs') {
        assert.deepEqual(Buffer.from(payload.content, 'base64'), bytes);
        return Response.json({ sha: 'media-object' });
      }
      if (path === '/git/ref/heads/main') return Response.json({ object: { sha: 'parent' } });
      if (path === '/git/commits/parent') return Response.json({ tree: { sha: 'previous-tree' } });
      if (path === '/git/trees') {
        assert.equal(payload.base_tree, 'previous-tree');
        assert.deepEqual(payload.tree[0], { path: `articles/${story.slug}/media/${id}.mp4`, sha: 'media-object', mode: '100644', type: 'blob' });
        assert.equal(payload.tree[1].path, `articles/${story.slug}/index.md`);
        publicSource = payload.tree[1].content;
        assert.ok(publicSource.includes(`src="/articles/${story.slug}/media/${id}.mp4"`));
        assert.doesNotMatch(publicSource, /\/api\/editorial\/media/);
        return Response.json({ sha: 'draft-tree' });
      }
      if (path === '/git/commits') {
        assert.deepEqual(payload.parents, ['parent']);
        assert.equal(payload.tree, 'draft-tree');
        return Response.json({ sha: 'publication-commit' });
      }
      assert.equal(path, '/git/refs/heads/main');
      assert.deepEqual(payload, { sha: 'publication-commit', force: false });
      committed = true;
      throw new Error('Response lost after the branch updated');
    },
  });

  await assert.rejects(publish(story, [asset]), /Response lost/);
  await publish(story, [asset]);
  assert.deepEqual(writes, ['/git/blobs', '/git/trees', '/git/commits', '/git/refs/heads/main']);
});
