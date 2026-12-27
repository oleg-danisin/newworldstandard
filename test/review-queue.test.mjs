import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { storyStorage } from '../cloudflare/storage.mjs';
import { editorialHandler } from '../editorial/handler.mjs';

test('editor queue counts and pages matching stories across the full newsroom', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
    const insert = sqlite.prepare('INSERT INTO stories (id, data, version) VALUES (?, ?, 1)');
    const updatedAt = '2026-12-27T12:00:00.000Z';
    const statuses = [...Array(26).fill('in_review'), 'draft', 'approved', 'publishing', 'published'];
    for (const [index, status] of statuses.entries()) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      insert.run(id, JSON.stringify({ id, author: 'Fixture writer', title: `Story ${index}`, owner: 'writer', status, updatedAt }));
    }
    const d1 = {
      prepare(sql) {
        const all = (...values) => ({ results: sqlite.prepare(sql).all(...values) });
        return { all, bind: (...values) => ({ all: () => all(...values) }) };
      },
      batch: statements => statements.map(statement => statement.all()),
    };
    const request = (role, query = '') => editorialHandler({
      identity: { getUser: async () => ({ id: 'staff', app_metadata: { roles: [role] } }) },
      storage: () => storyStorage(d1),
    })(new Request(`https://newsroom.test/api/editorial/review-queue${query}`));

    assert.equal((await request('editorial-writer')).status, 403);
    assert.equal((await request('editorial-editor', '?phase=unknown')).status, 400);
    assert.equal((await request('editorial-editor', '?cursor=invalid')).status, 400);
    const recent = await (await request('editorial-editor')).json();
    assert.deepEqual(recent.counts, { review: 26, ready: 2, drafts: 1, published: 1 });
    assert.equal(recent.stories.length, 24);
    assert.equal(recent.stories[0].title, 'Story 25');
    assert.equal(recent.stories.at(-1).title, 'Story 2');
    assert.equal(recent.stories[0].owner, undefined);

    const remaining = await (await request('editorial-editor', `?cursor=${encodeURIComponent(recent.cursor)}`)).json();
    assert.deepEqual(remaining.stories.map(story => story.title), ['Story 1', 'Story 0']);
    assert.equal(remaining.cursor, null);
    const ready = await (await request('editorial-editor', '?phase=ready')).json();
    assert.deepEqual(ready.stories.map(story => story.status), ['publishing', 'approved']);
  } finally {
    sqlite.close();
  }
});
