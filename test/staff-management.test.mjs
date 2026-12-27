import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { staffStorage } from '../cloudflare/staff-storage.mjs';
import { editorialHandler } from '../editorial/handler.mjs';

const admin = '00000000-0000-4000-8000-000000000001';
const editor = '00000000-0000-4000-8000-000000000002';
const secondAdmin = '00000000-0000-4000-8000-000000000003';
const at = '2026-12-27T12:00:00.000Z';
const origin = 'https://newsroom.test';

test('super users manage staff with atomic access changes, account protection, and a recorded history', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec('PRAGMA foreign_keys = ON');
    sqlite.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
    for (const [id, username] of [[admin, 'owner'], [editor, 'copy-editor'], [secondAdmin, 'co-owner']]) {
      sqlite.prepare('INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
        .run(id, username, `${username}@example.test`, at, at);
      sqlite.prepare('INSERT INTO staff (user_id, username, role, subscriber_access) VALUES (?, ?, ?, 0)')
        .run(id, username, 'editorial-editor');
      sqlite.prepare('INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, id, 'credential', id, at, at);
      if (id !== editor) sqlite.prepare('INSERT INTO staff_access (user_id, role, subscriber_access, revision) VALUES (?, ?, 0, ?)')
        .run(id, 'superuser', id);
    }
    const db = {
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        function binding(...values) {
          return {
            first: async () => statement.get(...values),
            all: async () => ({ results: statement.all(...values) }),
            run: async () => ({ meta: statement.run(...values) }),
          };
        }
        return { ...binding(), bind: binding };
      },
      async batch(statements) {
        sqlite.exec('BEGIN');
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    };
    const store = staffStorage(db);
    const invitations = [];
    async function request(actor, path, method = 'GET', body) {
      const person = actor && await store.get(actor);
      const api = editorialHandler({
        staffStorage: () => store,
        identity: {
          getUser: async () => person && person.status !== 'suspended'
            ? { id: person.id, email: person.email, app_metadata: { roles: [person.role] } } : null,
          requestPasswordRecovery: async email => { invitations.push(email); },
        },
        now: () => at,
      });
      return api(new Request(`${origin}/api/editorial${path}`, {
        method, headers: { Origin: origin, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      }));
    }

    const session = await (await request(admin, '/session')).json();
    assert.equal(session.user.superuser, true);
    assert.equal(session.user.editor, true);
    assert.equal(session.user.manageSubscribers, true);
    assert.equal((await request(null, '/staff')).status, 401);
    assert.equal((await request(editor, '/staff')).status, 403);
    assert.equal((await request(editor, `/staff/${admin}`, 'PATCH', {})).status, 403);

    const invite = { name: 'Maya Chen', username: 'Maya.CHEN', email: 'Maya@example.test', role: 'editorial-writer', subscribers: false };
    const response = await request(admin, '/staff', 'POST', invite);
    assert.equal(response.status, 201);
    const created = (await response.json()).member;
    assert.equal(created.status, 'invited');
    assert.equal(created.username, 'maya.chen');
    assert.deepEqual(invitations, ['maya@example.test']);
    assert.equal((await request(admin, '/staff', 'POST', invite)).status, 409);
    assert.equal((await request(admin, `/staff/${created.id}/resend`, 'POST')).status, 200);
    assert.equal((await request(admin, `/staff/${editor}/resend`, 'POST')).status, 409);
    const search = await (await request(admin, '/staff?q=maya')).json();
    assert.equal(search.members.length, 1);
    assert.equal(search.members[0].username, 'maya.chen');

    sqlite.prepare('INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run('fixture-session', 'fixture-session-token', editor, at, at, at);
    sqlite.prepare('INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run('fixture-verification', 'fixture-identifier', editor, at, at, at);
    const suspended = await request(admin, `/staff/${editor}`, 'PATCH', {
      role: 'editorial-editor', subscribers: true, suspended: true, revision: '',
    });
    assert.equal(suspended.status, 200);
    const edited = (await suspended.json()).member;
    assert.equal(edited.status, 'suspended');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').get(editor).n, 0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM verification WHERE value = ?').get(editor).n, 0);
    assert.equal((await request(editor, '/session')).status, 401);
    assert.equal((await request(admin, `/staff/${editor}`, 'PATCH', {
      role: 'editorial-editor', subscribers: true, suspended: false, revision: '',
    })).status, 409);
    assert.equal((await request(admin, `/staff/${editor}`, 'PATCH', {
      role: 'editorial-editor', subscribers: true, suspended: false, revision: edited.revision,
    })).status, 200);
    assert.equal((await request(admin, `/staff/${admin}`, 'PATCH', {
      role: 'editorial-writer', subscribers: false, suspended: false, revision: admin,
    })).status, 409);
    assert.equal((await request(admin, `/staff/${secondAdmin}`, 'PATCH', {
      role: 'editorial-writer', subscribers: false, suspended: false, revision: secondAdmin,
    })).status, 200);
    await assert.rejects(store.update({
      id: admin, role: 'editorial-writer', subscribers: false, suspended: false, revision: admin,
    }, secondAdmin, 'stale-admin-operation', at), { status: 409 });

    const activity = await (await request(admin, '/staff/activity')).json();
    assert.deepEqual(new Set(activity.events.map(event => event.action)),
      new Set(['invited', 'invitation_resent', 'suspended', 'restored', 'access_changed']));
    assert.equal((await request(editor, '/staff/activity')).status, 403);
  } finally {
    sqlite.close();
  }
});
