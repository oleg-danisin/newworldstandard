import { randomUUID } from 'node:crypto';
import { fail, json, readInput } from './http.mjs';

const usernamePattern = /^[a-z][a-z0-9._-]{2,31}$/;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const emailPattern = /^[a-z0-9_+'-]+(?:\.[a-z0-9_+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;
const roles = new Set(['superuser', 'editorial-editor', 'editorial-writer']);

function access(input) {
  if (!roles.has(input.role) || typeof input.subscribers !== 'boolean') fail(422, 'Choose a staff role and subscriber access.');
  return {
    role: input.role,
    subscribers: input.role === 'superuser' || (input.role === 'editorial-editor' && input.subscribers),
  };
}

async function requestInvite(identity, email) {
  try {
    await identity.requestPasswordRecovery(email);
    return true;
  } catch (error) {
    console.error('Could not request a staff invitation:', error.name);
    return false;
  }
}

export async function manageStaff(request, parts, store, identity, user, now) {
  const [, , id, action, extra] = parts;
  if (extra !== undefined) fail(404, 'Staff action not found.');
  if (request.method === 'GET' && !id) {
    const query = new URL(request.url).searchParams;
    const search = (query.get('q') ?? '').trim().toLowerCase();
    const cursor = query.get('cursor') ?? '';
    if (search.length > 254 || (cursor && !usernamePattern.test(cursor))) fail(400, 'Invalid staff search.');
    return json(await store.list(search, cursor));
  }
  if (request.method === 'GET' && id === 'activity' && !action) return json({ events: await store.activity() });
  if (request.method === 'POST' && !id) {
    const input = await readInput(request);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    if (!name || name.length > 100) fail(422, 'Enter a name of up to 100 characters.');
    if (email.length > 254 || !emailPattern.test(email)) fail(422, 'Enter a valid email address.');
    if (!usernamePattern.test(username)) fail(422, 'Use a 3–32 character username starting with a letter.');
    const member = await store.create({ id: randomUUID(), name, email, username, ...access(input) }, user.id, randomUUID(), now());
    return json({ member, mailRequested: await requestInvite(identity, member.email) }, 201);
  }
  if (request.method === 'PATCH' && idPattern.test(id ?? '') && !action) {
    const input = await readInput(request);
    if ((typeof input.revision !== 'string' || input.revision.length > 64) || typeof input.suspended !== 'boolean') {
      fail(422, 'Reopen this staff account before saving access.');
    }
    return json({ member: await store.update({
      id, revision: input.revision, suspended: input.suspended, ...access(input),
    }, user.id, randomUUID(), now()) });
  }
  if (request.method === 'POST' && idPattern.test(id ?? '') && action === 'resend') {
    const member = await store.resend(id, user.id, randomUUID(), now());
    return json({ member, mailRequested: await requestInvite(identity, member.email) });
  }
  fail(404, 'Staff action not found.');
}
