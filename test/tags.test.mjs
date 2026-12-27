import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { editorialHandler } from '../editorial/handler.mjs';
import { githubTagRepository } from '../editorial/github.mjs';

const origin = 'https://newsroom.test';
const articleTemplate = readFileSync(new URL('../templates/article-template.html', import.meta.url), 'utf8');
const draft = { title: 'A tagged article', deck: 'Deck', author: 'Staff', category: 'Ideas', body: 'Reporting.', tags: [] };

function fixture() {
  const stories = new Map();
  let tags = [];
  let version = null;
  let updates = 0;
  const tagRepository = {
    read: async () => ({ tags, version }),
    async save(next, expected) {
      if (expected !== version) return null;
      updates++;
      tags = next;
      version = `version-${updates}`;
      return version;
    },
  };
  async function request(actor, path, method = 'GET', input) {
    const handler = editorialHandler({
      articleTemplate, tagRepository,
      identity: { getUser: async () => actor && { id: actor, app_metadata: { roles: [actor === 'editor' ? 'editorial-editor' : 'editorial-writer'] } } },
      storage: () => ({
        get: async id => stories.get(id),
        save: async (story, expected) => {
          if ((stories.get(story.id)?.etag ?? null) !== expected) return null;
          const etag = String(story.version);
          stories.set(story.id, { data: story, etag });
          return etag;
        },
      }),
    });
    return handler(new Request(`${origin}/api/editorial${path}`, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      ...(input && { body: JSON.stringify(input) }),
    }));
  }
  return request;
}

test('editors manage shared tags, writers assign active tags, and archived assignments survive', async () => {
  const request = fixture();
  const create = { name: 'Public Records', description: 'Reporting from original records.', version: null };
  assert.equal((await request(null, '/tags')).status, 401);
  assert.equal((await request('writer', '/tags', 'POST', create)).status, 403);
  const response = await request('editor', '/tags', 'POST', create);
  assert.equal(response.status, 201);
  const { tag, version } = await response.json();
  assert.equal(tag.id, 'public-records');
  assert.equal((await request('editor', '/tags', 'POST', { ...create, version, name: ' PUBLIC  records ' })).status, 409);
  assert.deepEqual((await (await request('writer', '/tags')).json()).tags, [tag]);

  const missing = await request('writer', '/stories', 'POST', { ...draft, tagIds: ['unknown-tag'] });
  assert.equal(missing.status, 422);
  const created = await request('writer', '/stories', 'POST', { ...draft, tagIds: [tag.id] });
  assert.equal(created.status, 201);
  const { story } = await created.json();
  const edit = { version, name: 'Open Records', archived: true };
  assert.equal((await request('writer', `/tags/${tag.id}`, 'PATCH', edit)).status, 403);
  assert.equal((await request('editor', `/tags/${tag.id}`, 'PATCH', { ...edit, version: null })).status, 409);
  const changed = await request('editor', `/tags/${tag.id}`, 'PATCH', edit);
  assert.equal(changed.status, 200);
  const { tag: updated } = await changed.json();
  assert.equal(updated.id, tag.id);
  assert.equal(updated.description, create.description);
  assert.deepEqual(updated.aliases, ['Public Records']);
  assert.equal(updated.archived, true);
  assert.equal((await request('writer', '/stories', 'POST', { ...draft, tagIds: [tag.id] })).status, 422);

  const save = await request('writer', `/stories/${story.id}`, 'PATCH', { ...draft, tagIds: [tag.id], version: 1 });
  assert.equal(save.status, 200);
  const preview = await request('writer', `/stories/${story.id}/preview`);
  assert.match(await preview.text(), /href="\/tags\/public-records\/" rel="tag">Open Records<\/a>/);
});

test('catalog changes use the publishing branch and compare the previous Git file version', async () => {
  const tag = { id: 'public-records', name: 'Public Records', description: '', archived: false, aliases: [] };
  let puts = 0;
  const catalog = githubTagRepository({
    repo: 'newsroom/site', branch: 'release', token: 'fixture',
    fetcher: async (url, options) => {
      assert.equal(new URL(url).pathname, '/repos/newsroom/site/contents/taxonomy/tags.json');
      if (options.method === 'GET') {
        assert.equal(new URL(url).searchParams.get('ref'), 'release');
        return Response.json({ encoding: 'base64', content: Buffer.from(JSON.stringify([tag])).toString('base64'), sha: 'prior-sha' });
      }
      puts++;
      const body = JSON.parse(options.body);
      assert.equal(body.branch, 'release');
      assert.equal(body.sha, 'prior-sha');
      assert.deepEqual(JSON.parse(Buffer.from(body.content, 'base64')), [{ ...tag, archived: true }]);
      return puts === 1 ? Response.json({ content: { sha: 'next-sha' } }) : new Response(null, { status: 409 });
    },
  });
  assert.deepEqual(await catalog.read(), { tags: [tag], version: 'prior-sha' });
  const changed = [{ ...tag, archived: true }];
  assert.equal(await catalog.save(changed, 'prior-sha', 'Update topic'), 'next-sha');
  assert.equal(await catalog.save(changed, 'prior-sha', 'Update topic'), null);
});
