import articleTemplate from '../../../templates/article-template.html';
import { editorialHandler } from '../../../editorial/handler.mjs';
import { automationHandler } from '../../../editorial/automation.mjs';
import { githubPublisher, githubTagRepository } from '../../../editorial/github.mjs';
import { json } from '../../../editorial/http.mjs';
import { staffIdentity } from '../../../cloudflare/staff.mjs';
import { staffStorage } from '../../../cloudflare/staff-storage.mjs';
import { automationStorage } from '../../../cloudflare/automation-storage.mjs';
import { mediaStorage, requestAllowed, storyStorage, subscriberStorage } from '../../../cloudflare/storage.mjs';

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.NEWSROOM_DB || !env.NEWSROOM_AUTH_SECRET) {
    return json({ error: { message: 'The newsroom is temporarily unavailable.' } }, 503);
  }
  try {
    const path = new URL(request.url).pathname;
    if (request.method === 'POST' && (path === '/api/editorial/session' || path.startsWith('/api/editorial/session/'))) {
      const isActivation = path === '/api/editorial/session/invite' || path === '/api/editorial/session/reset';
      const category = isActivation ? 'staff-activation' : path === '/api/editorial/session/recovery' ? 'staff-recovery' : 'staff-login';
      const limit = isActivation ? 10 : category === 'staff-recovery' ? 4 : 10;
      if (!(await requestAllowed(env.NEWSROOM_DB, request, category, limit, 5))) {
        return json({ error: { message: 'Wait a few minutes before trying again.' } }, 429);
      }
    }

    const identity = staffIdentity(env, request, task => context.waitUntil(task));
    const github = {
      repo: env.EDITORIAL_GITHUB_REPO,
      branch: env.EDITORIAL_GITHUB_BRANCH,
      token: env.EDITORIAL_GITHUB_TOKEN,
    };
    const media = () => mediaStorage(env.NEWSROOM_DB);
    const handler = path.startsWith('/api/editorial/automation/') ? automationHandler({
      identity, operations: automationStorage(env.NEWSROOM_DB),
      stories: storyStorage(env.NEWSROOM_DB), media: media(),
      rateLimit: (category, limit) => requestAllowed(env.NEWSROOM_DB, request, category, limit),
    }) : editorialHandler({
      identity, articleTemplate, mediaStorage: media,
      storage: () => storyStorage(env.NEWSROOM_DB),
      newsletterStorage: () => subscriberStorage(env.NEWSROOM_DB),
      staffStorage: () => staffStorage(env.NEWSROOM_DB),
      publishEnabled: Boolean(github.repo && github.branch && github.token),
      tagRepository: githubTagRepository(github),
      publish: githubPublisher({ ...github, mediaStorage: media }),
    });
    const response = await handler(request);
    for (const cookie of identity.responseHeaders.getSetCookie()) response.headers.append('set-cookie', cookie);
    return response;
  } catch (error) {
    console.error('Cloudflare newsroom request failed:', error.name);
    return json({ error: { message: 'The newsroom is temporarily unavailable.' } }, 503);
  }
}
