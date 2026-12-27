import { createHash } from 'node:crypto';
import article from './article.cjs';
import { PRIVATE_HEADERS, RequestError, fail, json, readBytes, readInput } from './http.mjs';

const { escapeHtml } = article;
const contactId = /^[0-9a-f]{64}$/;
const pageSize = 32;
const consentVersion = 'newsletter-v1';
const received = 'Thanks. We received your newsletter signup.';

function newsletterAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)) {
    fail(422, 'Enter a valid email address.');
  }
  return email;
}

function keyFor(email) {
  return createHash('sha256').update(email).digest('hex');
}

function formReply(message, status, homepage) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Newsletter · New World Standard</title>
<link rel="stylesheet" href="/css/tokens.css"><link rel="stylesheet" href="/css/newsletter.css"></head>
<body class="newsletter-receipt"><main><h1>${escapeHtml(message)}</h1><a href="${escapeHtml(homepage)}">Back to New World Standard</a></main></body></html>`, {
    status, headers: { ...PRIVATE_HEADERS, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export function newsletterSignup({ storage, publicOrigin, now = () => new Date().toISOString() }) {
  return async request => {
    const contentType = request.headers.get('content-type')?.split(';')[0];
    const fallback = contentType === 'application/x-www-form-urlencoded';
    const origin = request.headers.get('origin');
    const ownOrigin = new URL(request.url).origin;
    const remote = Boolean(origin && publicOrigin && origin === publicOrigin && origin !== ownOrigin);
    const headers = remote ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    const homepage = remote ? `${origin}/#newsletter` : '/#newsletter';
    const respond = (message, status) => {
      if (fallback) return formReply(message, status, homepage);
      return Response.json(status < 400 ? { message } : { error: { message } }, {
        status, headers: { ...PRIVATE_HEADERS, ...headers },
      });
    };
    try {
      if (request.method === 'OPTIONS' && remote) {
        return new Response(null, { status: 204, headers: {
          ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
        } });
      }
      if (request.method !== 'POST') fail(405, 'Use the newsletter signup form.');
      if (origin !== ownOrigin && !remote) fail(403, 'Open the newsletter signup on our site.');
      if (!fallback && contentType !== 'application/json') fail(415, 'Use the newsletter signup form.');
      const body = (await readBytes(request, 4096)).toString('utf8');
      let input;
      try {
        input = fallback ? Object.fromEntries(new URLSearchParams(body)) : JSON.parse(body);
      } catch {
        fail(400, 'The signup could not be read.');
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'The signup could not be read.');
      if (!input.website) {
        const email = newsletterAddress(input.email);
        const consent = fallback ? input.consent === 'yes' : input.consent === true;
        if (!consent) fail(422, 'Confirm that you want to receive the newsletter.');
        const id = keyFor(email);
        // A repeated signup preserves the original consent and any later opt-out.
        await storage().create({ id, email, status: 'subscribed', consentAt: now(), consentVersion });
      }
      return respond(received, 200);
    } catch (error) {
      if (!(error instanceof RequestError)) console.error('Newsletter signup failed:', error.name);
      const status = error instanceof RequestError ? error.status : 503;
      const message = error instanceof RequestError ? error.message : 'Newsletter signup is temporarily unavailable. Please try again.';
      return respond(message, status);
    }
  };
}

function csvCell(value) {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

async function exportSubscribers(storage) {
  const keys = await storage.keys();
  const encoder = new TextEncoder();
  let offset = 0;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode('Email,Consent date (UTC),Consent version\r\n')); },
    async pull(controller) {
      if (offset >= keys.length) {
        controller.close();
        return;
      }
      const page = keys.slice(offset, offset + pageSize);
      offset += page.length;
      const entries = await Promise.all(page.map(id => storage.get(id)));
      const rows = entries.filter(entry => entry?.data.status === 'subscribed')
        .map(({ data }) => `${[data.email, data.consentAt, data.consentVersion].map(csvCell).join(',')}\r\n`);
      controller.enqueue(encoder.encode(rows.join('')));
    },
  });
  return new Response(stream, { headers: {
    ...PRIVATE_HEADERS,
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="new-world-standard-subscribers.csv"',
    'X-Content-Type-Options': 'nosniff',
  } });
}

export async function manageSubscribers(request, parts, storage, now) {
  const [, , id, action, extra] = parts;
  if (extra !== undefined) fail(404, 'Subscriber action not found.');
  if (request.method === 'GET' && !id) {
    const cursor = new URL(request.url).searchParams.get('cursor');
    if (cursor && !contactId.test(cursor)) fail(400, 'Invalid subscriber cursor.');
    const keys = await storage.keys();
    const remaining = cursor ? keys.filter(key => key > cursor) : keys;
    const page = remaining.slice(0, pageSize);
    const records = await Promise.all(page.map(key => storage.get(key)));
    const subscribers = records.filter(Boolean).map(entry => entry.data)
      .sort((first, second) => second.consentAt.localeCompare(first.consentAt));
    return json({ subscribers, cursor: remaining.length > page.length ? page.at(-1) : null, total: keys.length });
  }
  if (request.method === 'POST' && id === 'search' && !action) {
    const { email } = await readInput(request);
    const entry = await storage.get(keyFor(newsletterAddress(email)));
    return json({ subscribers: entry ? [entry.data] : [] });
  }
  if (request.method === 'GET' && id === 'export' && !action) return exportSubscribers(storage);
  if (request.method === 'POST' && id && contactId.test(id) && action === 'unsubscribe') {
    const entry = await storage.get(id);
    if (!entry) fail(404, 'Subscriber not found.');
    if (entry.data.status === 'unsubscribed') return json({ subscriber: entry.data });
    const subscriber = { ...entry.data, status: 'unsubscribed', unsubscribedAt: now() };
    if (await storage.update(subscriber, entry.etag)) return json({ subscriber });
    const latest = await storage.get(id);
    if (latest?.data.status === 'unsubscribed') return json({ subscriber: latest.data });
    fail(409, 'The subscriber changed. Refresh the list and try again.');
  }
  fail(404, 'Subscriber action not found.');
}
