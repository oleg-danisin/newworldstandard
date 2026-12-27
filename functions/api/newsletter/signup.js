import { newsletterSignup } from '../../../editorial/newsletter.mjs';
import { json } from '../../../editorial/http.mjs';
import { requestAllowed, subscriberStorage } from '../../../cloudflare/storage.mjs';

export async function onRequest({ request, env }) {
  try {
    if (!env.NEWSROOM_DB) throw new Error('Missing newsletter database');
    if (request.method === 'POST' && !(await requestAllowed(env.NEWSROOM_DB, request, 'newsletter', 10))) {
      return json({ error: { message: 'Wait a minute and try again.' } }, 429);
    }
    return newsletterSignup({ storage: () => subscriberStorage(env.NEWSROOM_DB) })(request);
  } catch (error) {
    console.error('Cloudflare newsletter request failed:', error.name);
    return json({ error: { message: 'Newsletter signup is temporarily unavailable.' } }, 503);
  }
}
