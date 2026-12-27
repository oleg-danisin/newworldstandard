const fs = require('node:fs');
const path = require('node:path');
const { SITE, SLUG, escapeHtml } = require('../editorial/article.cjs');
const { formatDate } = require('../editorial/render.cjs');
const { renderTagLinks, resolveTopics } = require('../editorial/tags.cjs');

const tagBlock = /(<div class="article-tags"[^>]*>)([\s\S]*?)(<\/div>)/;
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function legacyTags(html) {
  return [...(html.match(tagBlock)?.[2] ?? '').matchAll(/<(?:span|a) class="article-tag"[^>]*>([^<]*)<\/(?:span|a)>/g)]
    .map(([, label]) => label.replace(/&([a-z]+|#\d+|#x[0-9a-f]+);/gi, (value, entity) => {
      if (!entity.startsWith('#')) return entities[entity] ?? value;
      const code = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : value;
    }));
}

function linkLegacyTags(file, html, topics) {
  if (!topics.length) return;
  fs.writeFileSync(file, html.replace(tagBlock, (_, start, _content, end) => (
    `${start}\n          ${renderTagLinks(topics)}\n        ${end}`
  )).replace('</head>', '  <link rel="stylesheet" href="/css/topics.css">\n</head>'));
}

function legacyMetadata(html) {
  const scripts = html.matchAll(/<script\b[^>]*\btype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, json] of scripts) {
    let article;
    try { article = JSON.parse(json); } catch { continue; }
    if (article?.['@type'] === 'NewsArticle' && typeof article.headline === 'string') return article;
  }
}

function collectLegacyArticles(staging, slugs, catalog) {
  const articles = [];
  for (const slug of slugs) {
    if (!SLUG.test(slug)) continue;
    const file = path.join(staging, 'articles', slug, 'index.html');
    const html = fs.readFileSync(file, 'utf8');
    const legacy = legacyTags(html);
    if (!legacy.length) continue;
    const article = legacyMetadata(html);
    if (!article?.headline.trim()) continue;
    const date = new Date(article.datePublished);
    const topics = resolveTopics(catalog, { tags: legacy });
    const source = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    const image = source && URL.parse(source, SITE);
    const cover = image && ['www.newworldstandard.com', 'newworldstandard.com'].includes(image.host)
      && fs.statSync(path.join(staging, image.pathname), { throwIfNoEntry: false })?.isFile() ? image.pathname : '';
    articles.push({
      slug, topics, title: article.headline.trim(), deck: article.description ?? '', cover,
      author: article.author?.name ?? 'New World Standard',
      date: Number.isNaN(date.valueOf()) ? '' : date.toISOString(),
    });
    linkLegacyTags(file, html, topics);
  }

  const alias = path.join(staging, 'article.html');
  if (fs.existsSync(alias)) {
    const html = fs.readFileSync(alias, 'utf8');
    const slug = html.match(/rel="canonical" href="[^"<>]*\/articles\/([a-z0-9-]+)\/?"/)?.[1];
    const title = legacyMetadata(html)?.headline.trim();
    const matches = articles.filter(entry => slug ? entry.slug === slug : entry.title === title);
    const story = matches.length === 1 ? matches[0] : null;
    if (story) linkLegacyTags(alias, html, story.topics);
  }
  return articles;
}

function articleRow(story) {
  const url = `/articles/${story.slug}/`;
  const when = story.date ? ` <span aria-hidden="true">·</span> <time datetime="${story.date}">${formatDate(story.date)}</time>` : '';
  const cover = story.cover?.startsWith(`${SITE}/`) ? story.cover.slice(SITE.length) : story.cover;
  return `<li><article class="topic-story">
    ${cover ? `<img src="${escapeHtml(cover)}" alt="" width="260" height="156" loading="lazy">` : ''}
    <div><h2><a href="${url}">${escapeHtml(story.title)}</a></h2>
    ${story.deck ? `<p>${escapeHtml(story.deck)}</p>` : ''}
    <p class="topic-byline">${escapeHtml(story.author)}${when}</p></div>
  </article></li>`;
}

function writeTopicPages(staging, stories) {
  const byTopic = new Map();
  for (const story of stories) {
    for (const tag of story.topics) {
      if (!byTopic.has(tag.id)) byTopic.set(tag.id, { tag, stories: [] });
      byTopic.get(tag.id).stories.push(story);
    }
  }
  const template = fs.readFileSync('templates/topic-archive.html', 'utf8');
  function write(slug, title, description, content, breadcrumb) {
    const pathname = `/tags/${slug ? `${slug}/` : ''}`;
    const values = { title: escapeHtml(title), description: escapeHtml(description), canonical: `${SITE}${pathname}`, content, breadcrumb };
    const directory = path.join(staging, pathname);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'index.html'), template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]));
    return pathname;
  }
  const entries = [...byTopic.values()].sort((a, b) => a.tag.name.localeCompare(b.tag.name, 'en'));
  const indexes = entries.map(({ tag, stories }) => `<li><a href="/tags/${tag.id}/">
    <strong>${escapeHtml(tag.name)}</strong><span>${stories.length} ${stories.length === 1 ? 'article' : 'articles'}</span>
  </a></li>`).join('');
  const index = write('', 'Topics', 'Browse New World Standard articles by topic.', indexes
    ? `<ul class="topic-directory">${indexes}</ul>` : '<p>Topics will appear here as tagged articles are published.</p>', '');
  const paths = entries.map(({ tag, stories }) => {
    const description = tag.description || `Articles about ${tag.name} from New World Standard.`;
    const sorted = stories.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
    return write(tag.id, tag.name, description, `<ul class="topic-stories">${sorted.map(articleRow).join('')}</ul>`,
      '<nav class="topic-breadcrumb" aria-label="Breadcrumb"><a href="/tags/">All topics</a></nav>');
  });
  return entries.length ? [index, ...paths] : [];
}

module.exports = { collectLegacyArticles, writeTopicPages };
