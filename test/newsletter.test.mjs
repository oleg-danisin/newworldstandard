import assert from 'node:assert/strict';
import test from 'node:test';
import { editorialHandler } from '../editorial/handler.mjs';
import { newsletterSignup } from '../editorial/newsletter.mjs';
import { loadStaffAliases } from '../editorial/staff-login.mjs';

const origin = 'https://newsroom.test';
const date = '2026-12-27T09:30:00Z';

function request(path, { method = 'GET', source = origin, body, headers = {} } = {}) {
  return new Request(`${origin}${path}`, {
    method, headers: { Origin: source, ...headers },
    ...(body && {
      headers: { Origin: source, 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  });
}

function fixture() {
  const entries = new Map();
  const store = {
    get: async id => entries.get(id),
    keys: async () => [...entries.keys()].sort(),
    async create(data) {
      if (entries.has(data.id)) return false;
      entries.set(data.id, { data, etag: '1' });
      return true;
    },
    async update(data, version) {
      if (entries.get(data.id)?.etag !== version) return false;
      entries.set(data.id, { data, etag: '2' });
      return true;
    },
  };
  return { entries, storage: () => store };
}

test('signup requires consent, keeps a single contact, and avoids storing honeypot or foreign requests', async () => {
  const { entries, storage } = fixture();
  const signup = newsletterSignup({ storage, now: () => date });
  const post = (body, source) => signup(request('/api/newsletter/signup', { method: 'POST', source, body }));
  assert.equal((await post({ email: 'reader@example.test' })).status, 422);
  assert.equal((await post({ email: 'reader@invalid/path.test', consent: true })).status, 422);
  assert.equal((await post({ email: 'reader@example.test', consent: true }, 'https://foreign.test')).status, 403);
  assert.equal((await post({ website: 'bot' })).status, 200);
  assert.equal(entries.size, 0);

  const valid = await post({ email: ' Reader@Example.Test ', consent: true });
  assert.equal(valid.headers.get('cache-control'), 'private, no-store');
  const response = await valid.json();
  assert.deepEqual(await (await post({ email: 'reader@example.test', consent: true })).json(), response);
  assert.equal(entries.size, 1);
  const { data } = entries.values().next().value;
  assert.match(data.id, /^[0-9a-f]{64}$/);
  assert.equal(data.email, 'reader@example.test');
  assert.equal(data.consentAt, date);
  assert.equal(data.consentVersion, 'newsletter-v1');
  assert.equal(data.status, 'subscribed');
  assert.doesNotMatch(JSON.stringify(response), /reader@example/);
});

test('a separate public origin supports browser preflight and non-JavaScript signup', async () => {
  const { entries, storage } = fixture();
  const publicOrigin = 'https://publication.test';
  const signup = newsletterSignup({ storage, publicOrigin, now: () => date });
  const preflight = await signup(request('/api/newsletter/signup', { method: 'OPTIONS', source: publicOrigin }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), publicOrigin);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), null);

  const httpForm = await signup(request('/api/newsletter/signup', {
    method: 'POST', source: publicOrigin,
    body: 'email=reader%40example.test&consent=yes',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  }));
  assert.equal(httpForm.status, 200);
  assert.match(await httpForm.text(), /href="https:\/\/publication\.test\/#newsletter"/);
  assert.equal(entries.size, 1);
  const bad = await signup(request('/api/newsletter/signup', { method: 'OPTIONS', source: 'https://foreign.test' }));
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('only authorized editors can look up, unsubscribe, and export newsletter contacts', async () => {
  const { entries, storage } = fixture();
  const signup = newsletterSignup({ storage, now: () => date });
  for (const email of ['reader@example.test', '+spreadsheet@example.test']) {
    await signup(request('/api/newsletter/signup', { method: 'POST', body: { email, consent: true } }));
  }
  function newsroom(roles) {
    return editorialHandler({
      identity: { getUser: async () => ({ id: 'staff-fixture', app_metadata: { roles } }) },
      newsletterStorage: storage,
      now: () => date,
    });
  }
  const path = '/api/editorial/subscribers';
  for (const roles of [['editorial-writer'], ['editorial-editor'], ['editorial-writer', 'newsletter-manager']]) {
    assert.equal((await newsroom(roles)(request(path))).status, 403);
    assert.equal((await newsroom(roles)(request(`${path}/export`))).status, 403);
  }
  const admin = newsroom(['editorial-editor', 'newsletter-manager']);
  const list = await (await admin(request(path))).json();
  assert.equal(list.total, 2);
  const search = await admin(request(`${path}/search`, { method: 'POST', body: { email: 'READER@example.test' } }));
  const { subscribers: [contact] } = await search.json();
  assert.equal(contact.email, 'reader@example.test');

  const foreign = request(`${path}/${contact.id}/unsubscribe`, { method: 'POST', source: 'https://foreign.test' });
  assert.equal((await admin(foreign)).status, 403);
  const unsubscribe = () => admin(request(`${path}/${contact.id}/unsubscribe`, { method: 'POST' }));
  assert.equal((await (await unsubscribe()).json()).subscriber.status, 'unsubscribed');
  assert.equal((await (await unsubscribe()).json()).subscriber.unsubscribedAt, date);
  await signup(request('/api/newsletter/signup', { method: 'POST', body: { email: contact.email, consent: true } }));
  assert.equal(entries.get(contact.id).data.status, 'unsubscribed');

  const exportFile = await admin(request(`${path}/export`));
  assert.match(exportFile.headers.get('content-disposition'), /subscribers\.csv/);
  const csv = await exportFile.text();
  assert.doesNotMatch(csv, /reader@example/);
  assert.match(csv, /"'\+spreadsheet@example\.test"/);
});

test('staff usernames resolve privately for login and reset while email sign-in stays available', async () => {
  const loginAliases = loadStaffAliases('{"jacob":"jacob@example.test"}');
  const login = [];
  const recovery = [];
  const handler = editorialHandler({
    loginAliases,
    identity: {
      login: async (email, password) => login.push({ email, password }),
      requestPasswordRecovery: async email => recovery.push(email),
    },
  });
  const signIn = body => handler(request('/api/editorial/session', { method: 'POST', body }));
  assert.equal((await signIn({ login: ' Jacob ', password: 'test only' })).status, 200);
  assert.equal((await signIn({ email: 'writer@example.test', password: 'test only' })).status, 200);
  assert.equal((await signIn({ login: 'unknown', password: 'test only' })).status, 401);
  assert.deepEqual(login.map(record => record.email), ['jacob@example.test', 'writer@example.test']);
  const reset = login => handler(request('/api/editorial/session/recovery', { method: 'POST', body: { login } }));
  assert.deepEqual(await (await reset('jacob')).json(), await (await reset('unknown')).json());
  assert.deepEqual(recovery, ['jacob@example.test']);
});
