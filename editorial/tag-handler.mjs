import { fail, json, readInput } from './http.mjs';
import article from './article.cjs';
import tags from './tags.cjs';

const { SLUG } = article;
const { TAGS_PER_STORY, TAG_NAME_LIMIT, TAG_DESCRIPTION_LIMIT, tagKey, findTag, makeTagId } = tags;

function tagText(value, label, limit) {
  if (typeof value !== 'string' || value.length > limit) fail(422, `${label} must be text up to ${limit} characters.`);
  return value.trim();
}

export async function tagRequest(request, parts, user, repository) {
  const [, , id, extra] = parts;
  if (extra !== undefined || (id && !SLUG.test(id))) fail(404, 'Tag not found.');

  if (request.method === 'GET' && !id) {
    const { tags, version } = await repository.read();
    return json({ tags, version });
  }
  if (!(request.method === 'POST' && !id) && !(request.method === 'PATCH' && id)) {
    fail(405, 'This tag method is unavailable.');
  }
  if (!user.editor) fail(403, 'An editor must manage tags.');
  const input = await readInput(request);
  const { tags: catalog, version } = await repository.read();
  if (input.version !== version) fail(409, 'The tag catalog changed. Reload it before saving.');
  const existing = id && catalog.find(tag => tag.id === id);
  if (id && !existing) fail(404, 'Tag not found.');
  const name = tagText(input.name ?? existing?.name, 'Tag name', TAG_NAME_LIMIT).replace(/\s+/g, ' ');
  const description = tagText(input.description ?? existing?.description ?? '', 'Tag description', TAG_DESCRIPTION_LIMIT);
  if (!name) fail(422, 'Enter a tag name.');
  const duplicate = findTag(catalog, name);
  if (duplicate && duplicate.id !== existing?.id) fail(409, 'That tag name is already in use.');
  const archived = input.archived ?? existing?.archived ?? false;
  if (typeof archived !== 'boolean') fail(422, 'Tag status must be active or archived.');
  const aliases = existing ? [existing.name, ...existing.aliases].filter(label => tagKey(label) !== tagKey(name)) : [];
  const tag = { id: existing?.id ?? makeTagId(catalog, name), name, description, archived, aliases };
  if (existing && tag.name === existing.name && tag.description === existing.description && tag.archived === existing.archived) {
    return json({ tag, tags: catalog, version });
  }
  const updated = existing ? catalog.map(entry => entry.id === tag.id ? tag : entry) : [...catalog, tag];
  const newVersion = await repository.save(updated, version, `${existing ? 'Update' : 'Create'} topic: ${tag.id}`);
  if (!newVersion) fail(409, 'The tag catalog changed. Reload it before saving.');
  return json({ tag, tags: updated, version: newVersion }, existing ? 200 : 201);
}

export function readTagIds(input) {
  if (!Array.isArray(input) || input.length > TAGS_PER_STORY || input.some(id => typeof id !== 'string' || id.length > 80 || !SLUG.test(id))) {
    fail(422, `Choose up to ${TAGS_PER_STORY} tags from the catalog.`);
  }
  return [...new Set(input)];
}

export async function validateStoryTags(draft, previous, repository) {
  const ids = draft.tagIds ?? previous?.tagIds ?? [];
  if (draft.tags.length + ids.length > TAGS_PER_STORY) fail(422, `Use up to ${TAGS_PER_STORY} tags per story.`);
  const added = ids.filter(id => !previous?.tagIds?.includes(id));
  if (!added.length) return;
  const { tags } = await repository.read();
  for (const id of added) {
    const tag = tags.find(tag => tag.id === id);
    if (!tag || tag.archived) fail(422, 'Choose an active tag from the catalog.');
  }
}
