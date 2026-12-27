const { SLUG, escapeHtml, slugify } = require('./article.cjs');
const seedTags = require('../taxonomy/tags.json');

const TAGS_PER_STORY = 12;
const TAG_NAME_LIMIT = 80;
const TAG_DESCRIPTION_LIMIT = 400;

function tagKey(label) {
  return label.trim().replace(/\s+/g, ' ').normalize('NFKC').toLowerCase();
}

function findTag(tags, label) {
  const key = tagKey(label);
  return tags.find(tag => [tag.name, ...tag.aliases].some(name => tagKey(name) === key));
}

function makeTagId(tags, name) {
  const base = slugify(name).slice(0, 64).replace(/-$/, '') || 'topic';
  const used = new Set(tags.map(tag => tag.id));
  let id = base;
  for (let suffix = 2; used.has(id); suffix += 1) id = `${base}-${suffix}`;
  return id;
}

function validateCatalog(tags) {
  const ids = new Set();
  const names = new Set();
  if (!Array.isArray(tags)) throw new Error('The tag catalog must be an array.');
  for (const tag of tags) {
    if (!tag || typeof tag.id !== 'string' || tag.id.length > 80 || !SLUG.test(tag.id) || ids.has(tag.id)
        || typeof tag.archived !== 'boolean' || typeof tag.description !== 'string'
        || tag.description.length > TAG_DESCRIPTION_LIMIT || !Array.isArray(tag.aliases)) {
      throw new Error('The tag catalog contains an invalid tag.');
    }
    ids.add(tag.id);
    for (const label of [tag.name, ...tag.aliases]) {
      if (typeof label !== 'string' || !label.trim() || label.length > TAG_NAME_LIMIT || names.has(tagKey(label))) {
        throw new Error('The tag catalog contains a missing or duplicate name.');
      }
      names.add(tagKey(label));
    }
  }
  return tags;
}

function resolveTopics(catalog, { tagIds = [], tags = [] }) {
  const byId = new Map(catalog.map(tag => [tag.id, tag]));
  const result = new Map();
  for (const id of tagIds) {
    if (!byId.has(id)) throw new Error(`Unknown tag ID ${id}.`);
    result.set(id, byId.get(id));
  }
  for (const label of tags) {
    if (typeof label !== 'string' || !label.trim()) continue;
    let tag = findTag(catalog, label);
    if (!tag) {
      tag = { id: makeTagId(catalog, label), name: label.trim(), description: '', archived: false, aliases: [] };
      catalog.push(tag);
    }
    result.set(tag.id, tag);
  }
  return [...result.values()];
}

function renderTagLinks(topics) {
  return topics.map(({ id, name }) => (
    `<a class="article-tag" href="/tags/${encodeURIComponent(id)}/" rel="tag">${escapeHtml(name)}</a>`
  )).join('\n');
}

module.exports = { TAGS_PER_STORY, TAG_NAME_LIMIT, TAG_DESCRIPTION_LIMIT, seedTags, tagKey, findTag, makeTagId, validateCatalog, resolveTopics, renderTagLinks };
