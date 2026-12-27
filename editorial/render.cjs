const { readFileSync } = require('node:fs');
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');
const { SITE, escapeHtml } = require('./article.cjs');
const { normalizeDiscovery } = require('./discovery.cjs');
const { renderTagLinks } = require('./tags.cjs');

const defaultAvatar = '<svg width="20" height="20" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="6" r="3" fill="#6E6860"/><path d="M2 14c0-3.314 2.686-6 6-6s6 2.686 6 6" stroke="#6E6860" stroke-width="1.4"/></svg>';
const authors = new Map([
  ['Dominic Prescott Welty', {
    bio: 'Dominic Prescott Welty writes on the intersection of emerging technology, governance, and global security.',
  }],
  ['Jacob Aldaco', {
    bio: 'Jacob Aldaco is a contributor to New World Standard, writing on technology, governance, and global security. He spent 15 years in Shanghai before relocating to Europe.',
    avatar: '<img src="/images/authors/jacob-aldaco.jpg" alt="Jacob Aldaco" width="46" height="46">',
  }],
]);

function formatDate(value) {
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long', timeZone: 'UTC',
  }).format(new Date(value));
}

function json(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function renderBody(body, format, onMedia = path => path) {
  const html = format === 'html' ? body : marked.parse(body, { breaks: true, gfm: true });
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'del', 'img', 's', 'u', 'video'],
    allowedAttributes: {
      a: ['href', 'title'], img: ['src', 'alt', 'title'], ol: ['start'],
      td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'],
      video: ['src', 'controls', 'preload', 'playsinline', 'aria-label'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['https'], video: ['https'] },
    allowProtocolRelative: false,
    transformTags: {
      img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, src: onMedia(attribs.src, 'image') ?? '' } }),
      video: (tagName, attribs) => ({ tagName, attribs: {
        src: onMedia(attribs.src, 'video') ?? '', controls: '', playsinline: '', preload: 'metadata',
        'aria-label': attribs['aria-label'] || 'Article video',
      } }),
    },
  });
}

function bodyText(html) {
  return sanitizeHtml(html.replace(/<\/(?:p|h[1-6]|li|td|th|blockquote|pre)>|<br\s*\/?>/gi, ' '), {
    allowedTags: [], allowedAttributes: {},
  }).replace(/&nbsp;|&#160;/g, ' ').trim();
}

function articleList(id, heading, items) {
  if (!items?.length) return '';
  return `<section class="article-discovery article-${id}" aria-labelledby="article-${id}-heading">
    <h2 id="article-${id}-heading">${heading}</h2><ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>
  </section>`;
}

function renderArticle({ title, deck, author, category, cover, tags, topics, body, bodyFormat, slug, date, discovery }, {
  preview = false, template = readFileSync('templates/article-template.html', 'utf8'),
} = {}) {
  const details = normalizeDiscovery(discovery);
  const byline = authors.get(author) ?? {};
  const authorType = author === 'New World Standard' ? 'Organization' : 'Person';
  const authorUrl = details.authorUrl;
  const pageUrl = `${SITE}/articles/${slug}/`;
  const coverImage = cover ? new URL(cover, SITE).href : '';
  const bodyHtml = renderBody(body, bodyFormat);
  const values = Object.fromEntries(Object.entries({
    title, deck, author, authorType, authorTitle: 'Contributor', authorBio: byline.bio ?? '',
    category, slug, pageUrl, coverImage, dateISO: date, dateFormatted: formatDate(date),
    searchTitle: details.searchTitle || title,
    searchDescription: details.searchDescription || deck,
    robots: preview ? 'noindex, nofollow' : 'index, follow, max-image-preview:large',
    coverSrc: preview ? cover : coverImage,
    coverAlt: details.coverAlt ?? '',
    twitterCard: coverImage ? 'summary_large_image' : 'summary',
    readTime: Math.max(1, Math.ceil(bodyText(bodyHtml).split(/\s+/).length / 200)),
  }).map(([key, value]) => [key, escapeHtml(value)]));
  Object.assign(values, {
    canonicalLink: preview ? '' : `<link rel="canonical" href="${values.pageUrl}">`,
    authorName: authorUrl
      ? `<a itemprop="url" href="${escapeHtml(authorUrl)}"><span itemprop="name">${values.author}</span></a>`
      : `<span itemprop="name">${values.author}</span>`,
    authorMeta: authorUrl ? `<meta property="article:author" content="${escapeHtml(authorUrl)}">` : '',
    coverAltMeta: coverImage && details.coverAlt ? `<meta property="og:image:alt" content="${values.coverAlt}">
  <meta name="twitter:image:alt" content="${values.coverAlt}">` : '',
    takeaways: articleList('takeaways', 'Key takeaways', details.takeaways?.map(escapeHtml)),
    sources: articleList('sources', 'Sources', details.sources?.map(({ title, url }) => (
      `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>`
    ))),
    authorAvatar: byline.avatar ?? defaultAvatar,
    tags: topics ? renderTagLinks(topics) : tags.map(tag => `<span class="article-tag">${escapeHtml(tag)}</span>`).join('\n'),
    body: bodyHtml.replace('<p>', '<p class="drop-cap">'),
    shareTitle: json(`${title} — New World Standard`),
    structuredData: json({
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: title,
      description: deck,
      ...(coverImage && { image: coverImage }),
      author: { '@type': authorType, name: author, ...(authorUrl && { url: authorUrl }) },
      publisher: { '@type': 'NewsMediaOrganization', name: 'New World Standard', url: SITE },
      datePublished: date,
      mainEntityOfPage: pageUrl,
      articleSection: category,
      ...(details.sources && { citation: details.sources.map(({ url }) => url) }),
      inLanguage: 'en-US',
      isAccessibleForFree: true,
    }),
  });

  return template
    .replace(/\{\{#if coverImage\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, block) => coverImage ? block : '')
    .replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
}

module.exports = { bodyText, formatDate, renderArticle, renderBody };
