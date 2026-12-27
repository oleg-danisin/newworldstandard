import { randomUUID } from 'node:crypto';
import article from './article.cjs';
import renderer from './render.cjs';
import discovery from './discovery.cjs';
import taxonomy from './tags.cjs';
import { RequestError, PRIVATE_HEADERS, fail, json, readInput } from './http.mjs';
import { articleMedia, startUpload, uploadRequest } from './media.mjs';
import { privateMediaId } from './media-types.mjs';
import { readTagIds, tagRequest, validateStoryTags } from './tag-handler.mjs';
import { staffAddress } from './staff-login.mjs';
import { manageSubscribers } from './newsletter.mjs';
import { manageStaff } from './staff-handler.mjs';

const { CATEGORIES, SITE, slugify, validCover } = article;
const { bodyText, renderArticle, renderBody } = renderer;
const { TAGS_PER_STORY, seedTags, resolveTopics } = taxonomy;
const PREFIX = '/api/editorial';
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CONFLICT = 'This story has changed. Reload it before trying again.';
const REVIEW_QUEUES = new Map([
  ['review', ['in_review']], ['ready', ['approved', 'publishing']],
  ['drafts', ['draft']], ['published', ['published']],
]);

function field(value, name, maximum, trim = true) {
  if (typeof value !== 'string' || value.length > maximum) {
    fail(422, `${name} must be text of up to ${maximum.toLocaleString('en-US')} characters.`);
  }
  return trim ? value.trim() : value;
}

export function draftFields(input) {
  const title = field(input.title, 'Headline', 180);
  if (!title) fail(422, 'Enter a headline before saving.');
  const category = field(input.category, 'Section', 40);
  if (!CATEGORIES.includes(category)) fail(422, 'Choose a section.');
  const cover = field(input.cover ?? '', 'Cover image', 240);
  if (cover && !validCover(cover) && !privateMediaId(cover)) fail(422, 'Choose an image or upload a cover.');
  const tags = input.tags ?? [];
  if (!Array.isArray(tags) || tags.length > TAGS_PER_STORY) fail(422, `Use up to ${TAGS_PER_STORY} tags per story.`);
  const bodyFormat = input.bodyFormat ?? 'markdown';
  if (!['html', 'markdown'].includes(bodyFormat)) fail(422, 'Unsupported article format.');
  const body = field(input.body, 'Article', 80_000);
  let searchDetails;
  if (Object.hasOwn(input, 'discovery')) {
    try {
      searchDetails = discovery.normalizeDiscovery(input.discovery);
    } catch (error) {
      fail(422, error.message);
    }
  }
  return {
    title, category, cover,
    deck: field(input.deck, 'Deck', 600),
    author: field(input.author, 'Byline', 120),
    body: bodyFormat === 'html' ? renderBody(body, bodyFormat) : body,
    bodyFormat,
    tags: tags.map(tag => field(tag, 'Tag', 60)).filter(Boolean),
    ...(Object.hasOwn(input, 'tagIds') && { tagIds: readTagIds(input.tagIds) }),
    ...(searchDetails && { discovery: searchDetails }),
  };
}

export function reviewSubmission(story) {
  if (story.status !== 'draft') fail(409, 'Only drafts can be submitted.');
  const html = renderBody(story.body, story.bodyFormat);
  if (!story.deck || !story.author || (!bodyText(html) && !/<(?:img|video)\b[^>]*\bsrc="[^"]+"/.test(html))) {
    fail(422, 'Add a deck, byline and article body before submitting.');
  }
  return { status: 'in_review', reviewNote: '' };
}

function articleResponse(story, status) {
  return json({ story: { ...story, editorHtml: renderBody(story.body, story.bodyFormat) } }, status);
}

function summary({ id, title, status, author, updatedAt }) {
  return { id, title, status, author, updatedAt };
}

function mayRead(story, user) {
  return story && (user.editor || story.owner === user.id);
}

export function editorialHandler({ identity, storage, mediaStorage, newsletterStorage, staffStorage, publish, publishEnabled = true, loginAliases = new Map(), articleTemplate, tagRepository = {
  read: async () => ({ tags: seedTags, version: null }),
  save: async () => fail(503, 'Connect the publishing repository to manage tags.'),
}, now = () => new Date().toISOString() }) {
  const resolveAddress = identity.resolveAddress ?? (identifier => staffAddress(identifier, loginAliases));
  return async request => {
    try {
      const url = new URL(request.url);
      const route = url.pathname.slice(PREFIX.length);
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== url.origin) {
        fail(403, 'Use the editorial dashboard to make changes.');
      }

      if (route === '/session' && request.method === 'POST') {
        const input = await readInput(request);
        const identifier = field(input.login ?? input.email, 'Email or username', 254);
        const email = await resolveAddress(identifier);
        const password = field(input.password, 'Password', 1024, false);
        if (!email) fail(401, 'Sign-in failed. Check your credentials and invitation.');
        try {
          await identity.login(email, password);
        } catch (error) {
          if (error instanceof RequestError) throw error;
          if (error.status === 429 || error.statusCode === 429) fail(429, 'Wait before trying to sign in again.');
          fail(401, 'Sign-in failed. Check your credentials and invitation.');
        }
        return json({ ok: true });
      }
      if (route === '/session' && request.method === 'DELETE') {
        await identity.logout();
        return json({ ok: true });
      }
      if (route === '/session/recovery' && request.method === 'POST') {
        const input = await readInput(request);
        const identifier = field(input.login ?? input.email, 'Email or username', 254);
        const email = await resolveAddress(identifier);
        if (!email) return json({ ok: true });
        try {
          await identity.requestPasswordRecovery(email);
        } catch (error) {
          if (error.status === 429 || error.statusCode === 429) fail(429, 'Wait before requesting another reset.');
        }
        return json({ ok: true });
      }
      if (['/session/invite', '/session/reset'].includes(route) && request.method === 'POST') {
        const input = await readInput(request);
        const token = field(input.token, 'Token', 4096);
        const password = field(input.password, 'Password', 1024, false);
        if (!token || password.length < 12) fail(422, 'Enter a password of at least 12 characters.');
        try {
          if (route.endsWith('/invite')) await identity.acceptInvite(token, password);
          else await identity.recoverPassword(token, password);
        } catch {
          fail(400, 'The link is invalid or expired, or the password does not meet the site requirements.');
        }
        return json({ ok: true });
      }

      const account = await identity.getUser();
      if (!account?.id) fail(401, 'Sign in to the editorial dashboard.');
      const roles = Array.isArray(account.app_metadata?.roles) ? account.app_metadata.roles : [];
      const superuser = roles.includes('superuser');
      const editor = superuser || roles.includes('editorial-editor');
      if (!editor && !roles.includes('editorial-writer')) {
        fail(403, 'This account has no editorial role.');
      }
      const user = {
        id: account.id, email: account.email, editor, superuser, publishEnabled,
        manageSubscribers: superuser || (editor && roles.includes('newsletter-manager')),
      };
      if (route === '/session' && request.method === 'GET') return json({ user, categories: CATEGORIES });

      const parts = route.split('/');
      if (parts[1] === 'staff') {
        if (!superuser) fail(403, 'A super user must manage newsroom staff.');
        if (!staffStorage) fail(503, 'Staff management is temporarily unavailable.');
        return await manageStaff(request, parts, staffStorage(), identity, user, now);
      }
      if (parts[1] === 'subscribers') {
        if (!user.manageSubscribers) fail(403, 'A newsletter manager must access the subscriber list.');
        return await manageSubscribers(request, parts, newsletterStorage(), now);
      }
      if (parts[1] === 'tags') return await tagRequest(request, parts, user, tagRepository);
      const store = storage();
      if (route === '/review-queue' && request.method === 'GET') {
        if (!user.editor) fail(403, 'An editor must access the review queue.');
        const phase = url.searchParams.get('phase') ?? 'review';
        if (!REVIEW_QUEUES.has(phase)) fail(400, 'Invalid review queue.');
        const cursor = url.searchParams.get('cursor');
        const [date, id, extra] = cursor?.split('/') ?? [];
        if (cursor !== null && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(date)
          || !ID.test(id ?? '') || extra !== undefined)) fail(400, 'Invalid review queue cursor.');
        if (!store.reviewQueue) fail(503, 'The review queue is temporarily unavailable.');
        const page = await store.reviewQueue(REVIEW_QUEUES.get(phase), cursor === null ? null : { date, id });
        const counts = Object.fromEntries([...REVIEW_QUEUES].map(([key, statuses]) => [
          key, statuses.reduce((count, status) => count + (page.byStatus[status] ?? 0), 0),
        ]));
        return json({ stories: page.stories, cursor: page.cursor, counts });
      }
      if (parts[1] === 'media') return await uploadRequest(request, mediaStorage(), store, mayRead, user, parts);
      if (route === '/stories' && request.method === 'GET') {
        const after = url.searchParams.get('cursor');
        if (after && !ID.test(after)) fail(400, 'Invalid story cursor.');
        const { keys, cursor } = await store.list(after);
        const stories = await Promise.all(keys.map(async key => (await store.get(key))?.data));
        return json({ stories: stories.filter(story => mayRead(story, user)).map(summary), cursor });
      }
      if (route === '/stories' && request.method === 'POST') {
        const story = {
          ...draftFields(await readInput(request)), id: randomUUID(), owner: user.id,
          status: 'draft', version: 1, updatedAt: now(), reviewNote: '',
        };
        await validateStoryTags(story, undefined, tagRepository);
        await articleMedia(story, mediaStorage, { allowPrivate: false });
        if (!(await store.save(story, null))) fail(409, 'Could not create the draft. Try again.');
        return articleResponse(story, 201);
      }

      const [, resource, id, action, extra] = parts;
      if (resource !== 'stories' || !ID.test(id ?? '') || extra !== undefined) fail(404, 'Story not found.');
      const entry = await store.get(id);
      if (!mayRead(entry?.data, user)) fail(404, 'Story not found.');
      const story = entry.data;

      if (action === 'media' && request.method === 'POST') return await startUpload(request, story, mediaStorage());
      if (!action && request.method === 'GET') return articleResponse(story);
      if (action === 'preview' && request.method === 'GET') {
        let topics;
        if (story.tagIds?.length || story.tags?.length) {
          const { tags } = await tagRepository.read();
          topics = resolveTopics([...tags], story);
        }
        const html = renderArticle({
          ...story, topics, slug: story.slug ?? 'preview', date: story.publishStartedAt ?? story.updatedAt,
        }, { preview: true, template: articleTemplate });
        return new Response(html, { headers: {
          ...PRIVATE_HEADERS,
          'Content-Type': 'text/html; charset=utf-8',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        } });
      }
      if (request.method !== (action ? 'POST' : 'PATCH')) fail(405, 'This method is unavailable.');
      if (['return', 'approve', 'publish'].includes(action) && !editor) fail(403, 'An editor must perform this action.');
      const input = await readInput(request);
      if (action === 'publish' && story.status === 'published') return articleResponse(story);
      if (input.version !== story.version) fail(409, CONFLICT);

      const save = async (changes, previous = entry) => {
        const updated = { ...previous.data, ...changes, version: previous.data.version + 1, updatedAt: now() };
        const etag = await store.save(updated, previous.etag);
        if (!etag) fail(409, CONFLICT);
        return { data: updated, etag };
      };

      let result;
      switch (action) {
        case undefined: {
          if (story.status !== 'draft') fail(409, 'Only drafts can be edited.');
          const changes = draftFields(input);
          await validateStoryTags(changes, story, tagRepository);
          await articleMedia({ ...changes, id: story.id }, mediaStorage);
          result = await save(changes);
          break;
        }
        case 'submit': {
          result = await save(reviewSubmission(story));
          break;
        }
        case 'return': {
          if (!['in_review', 'approved'].includes(story.status)) fail(409, 'This story cannot be returned to draft.');
          const reviewNote = field(input.note, 'Review note', 2000);
          if (!reviewNote) fail(422, 'Explain what needs to change.');
          result = await save({ status: 'draft', reviewNote });
          break;
        }
        case 'approve':
          if (story.status !== 'in_review') fail(409, 'Submit the story for review before approving it.');
          result = await save({ status: 'approved', approvedBy: user.id });
          break;
        case 'publish': {
          if (!['approved', 'publishing'].includes(story.status)) fail(409, 'Approve the story before publishing it.');
          if (!publishEnabled) fail(503, 'Connect the GitHub publishing repository before publishing.');
          const slugBase = slugify(story.title).slice(0, 64).replace(/-$/, '') || 'story';
          const snapshot = story.status === 'approved' ? await save({
            status: 'publishing', slug: `${slugBase}-${story.id.slice(0, 8)}`, publishStartedAt: now(), publishedBy: user.id,
          }) : entry;
          try {
            const assets = await articleMedia(snapshot.data, mediaStorage);
            await publish(snapshot.data, assets);
          } catch (error) {
            console.error('Editorial publication failed:', error.message);
            fail(502, 'Publication could not be confirmed. Reload the story to retry.');
          }
          result = await save({ status: 'published', publicUrl: `${SITE}/articles/${snapshot.data.slug}/` }, snapshot);
          break;
        }
        default:
          fail(404, 'Unknown editorial action.');
      }
      return articleResponse(result.data);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: { message: error.message } }, error.status);
      console.error('Editorial request failed:', error.name);
      return json({ error: { message: 'The editorial service is temporarily unavailable.' } }, 500);
    }
  };
}
