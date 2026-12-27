const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { buildSync } = require('esbuild');
const { SITE, SLUG, escapeHtml, validCover } = require('../editorial/article.cjs');
const { formatDate, renderArticle } = require('../editorial/render.cjs');
const { seedTags, validateCatalog, resolveTopics } = require('../editorial/tags.cjs');
const { collectLegacyArticles, writeTopicPages } = require('./build-topics.js');

const output = 'dist';
const articleTemplate = fs.readFileSync('templates/article-template.html', 'utf8');
const staging = fs.mkdtempSync('.site-build-');
const entries = fs.readdirSync('articles', { withFileTypes: true });
const published = [];

try {
  for (const file of ['article.html', 'index.html', 'about.html', '404.html', 'robots.txt', '_redirects', '_headers']) {
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(staging, file));
  }
  for (const directory of ['css', 'images', 'js', 'articles']) {
    fs.cpSync(directory, path.join(staging, directory), {
      recursive: true,
      filter: file => !path.basename(file).startsWith('.') && !file.endsWith('.md')
        && !(directory === 'articles' && /^articles\/[^/]+\/media$/.test(file)),
    });
  }
  if (fs.existsSync('cloudflare/routes.json')) {
    fs.copyFileSync('cloudflare/routes.json', path.join(staging, '_routes.json'));
    fs.copyFileSync('cloudflare/headers', path.join(staging, '_headers'));
  }
  buildNewsroom();

  const usedPaths = new Set(entries.filter(entry => entry.isDirectory() && fs.existsSync(`articles/${entry.name}/index.html`))
    .map(entry => entry.name));
  const catalog = [...validateCatalog(seedTags)];
  const legacy = collectLegacyArticles(staging, usedPaths, catalog);
  for (const entry of entries) {
    let slug;
    let source;
    if (entry.isDirectory()) {
      slug = entry.name;
      source = `articles/${slug}/index.md`;
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      slug = path.basename(entry.name, '.md');
      source = `articles/${entry.name}`;
    }
    if (!source || !fs.existsSync(source)) continue;

    const markdown = fs.readFileSync(source, 'utf8');
    if (!/^---\r?\n/.test(markdown)) throw new Error(`Expected YAML frontmatter in ${source}`);
    const { data, content } = matter(markdown);
    if (data.draft === true) continue;
    if (!SLUG.test(slug) || usedPaths.has(slug)) throw new Error(`Invalid or duplicate article path in ${source}`);
    usedPaths.add(slug);
    const date = new Date(data.date);
    if (!data.title || !content.trim() || Number.isNaN(date.valueOf())) {
      throw new Error(`Article requires a headline, body and valid date in ${source}`);
    }
    const details = {
      slug, title: data.title, date: date.toISOString(), body: content, bodyFormat: data.bodyFormat, deck: data.deck ?? '',
      author: data.author ?? 'New World Standard', category: data.category ?? 'Ideas',
      cover: safeCover(data.cover), tags: Array.isArray(data.tags) ? data.tags : [],
      discovery: data.discovery,
    };
    details.topics = resolveTopics(catalog, { tags: details.tags, tagIds: data.tagIds });
    const directory = path.join(staging, 'articles', slug);
    fs.mkdirSync(directory, { recursive: true });
    const media = path.join('articles', slug, 'media');
    if (fs.existsSync(media)) {
      fs.cpSync(media, path.join(directory, 'media'), {
        recursive: true,
        filter: file => file === media || /^[0-9a-f-]{36}\.(?:jpg|png|gif|webp|mp4|webm)$/.test(path.basename(file)),
      });
    }
    fs.writeFileSync(path.join(directory, 'index.html'), renderArticle(details, { template: articleTemplate }));
    published.push(details);
  }

  published.sort((first, second) => second.date.localeCompare(first.date) || first.slug.localeCompare(second.slug));
  writeHomepage(published);
  const topicPaths = writeTopicPages(staging, [...legacy, ...published]);
  writeSitemap(published, topicPaths);
  fs.rmSync(output, { recursive: true, force: true });
  fs.renameSync(staging, output);
  console.log(`Built ${published.length} editorial article(s) into ${output}/`);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}

function safeCover(value) {
  if (!value) return '';
  const cover = URL.parse(value, SITE);
  return cover && ['http:', 'https:'].includes(cover.protocol) ? cover.href : '';
}

function buildNewsroom() {
  const admin = path.join(staging, 'admin');
  fs.mkdirSync(admin);
  for (const file of ['index.html', 'editorial.css']) {
    fs.copyFileSync(path.join('admin', file), path.join(admin, file));
  }
  buildSync({
    entryPoints: ['admin/editorial.js', 'admin/word-worker.js'],
    outdir: admin,
    bundle: true,
    format: 'esm',
    minify: true,
    legalComments: 'eof',
  });
  const images = fs.readdirSync('images/articles', { withFileTypes: true, recursive: true })
    .filter(file => file.isFile())
    .map(file => ({
      path: `/${path.join(file.parentPath, file.name).split(path.sep).join('/')}`,
      name: path.parse(file.name).name.replace(/[-_]+/g, ' '),
    }))
    .filter(file => validCover(file.path))
    .sort((first, second) => first.name.localeCompare(second.name));
  fs.writeFileSync(path.join(admin, 'media.json'), JSON.stringify(images));
}

function writeHomepage(stories) {
  let home = fs.readFileSync('index.html', 'utf8');
  if (process.env.NEWSLETTER_SIGNUP_URL) {
    const endpoint = URL.parse(process.env.NEWSLETTER_SIGNUP_URL);
    if (!endpoint || endpoint.protocol !== 'https:' || endpoint.pathname !== '/api/newsletter/signup'
        || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('NEWSLETTER_SIGNUP_URL must be an HTTPS URL ending in /api/newsletter/signup.');
    }
    home = home.replace('action="/api/newsletter/signup"', () => `action="${escapeHtml(endpoint.href)}"`);
  }
  if (!stories.length) {
    fs.writeFileSync(path.join(staging, 'index.html'), home);
    return;
  }
  const cards = stories.map(story => `
      <li><article>
        <p class="latest-section">${escapeHtml(story.category)}</p>
        <h3><a href="/articles/${story.slug}/">${escapeHtml(story.title)}</a></h3>
        <p>${escapeHtml(story.deck)}</p>
        <p>${escapeHtml(story.author)} · <time datetime="${story.date}">${formatDate(story.date)}</time></p>
      </article></li>`).join('');
  const latest = `
  <section class="latest-stories" aria-labelledby="latest-heading">
    <h2 id="latest-heading">Latest articles</h2>
    <ul>${cards}
    </ul>
  </section>`;
  fs.writeFileSync(path.join(staging, 'index.html'), home
    .replace('<!-- LATEST ARTICLES -->', () => latest)
    .replace('</head>', '  <link rel="stylesheet" href="/css/latest.css">\n</head>')
    .replace('<a href="/article.html">Latest Article</a>', '<a href="/#latest-heading">Latest articles</a>'));
}

function writeSitemap(stories, topicPaths) {
  const sitemap = fs.readFileSync('sitemap.xml', 'utf8').trimEnd();
  const urls = stories.map(({ slug, date }) => `  <url>
    <loc>${SITE}/articles/${slug}/</loc>
    <lastmod>${date.slice(0, 10)}</lastmod>
  </url>`).join('\n');
  const topics = topicPaths.map(pathname => `  <url><loc>${SITE}${pathname}</loc></url>`).join('\n');
  const additions = [urls, topics].filter(Boolean).join('\n');
  fs.writeFileSync(path.join(staging, 'sitemap.xml'), sitemap.replace('</urlset>', `${additions ? `${additions}\n` : ''}</urlset>`) + '\n');
}
