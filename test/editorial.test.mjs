import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import matter from 'gray-matter';
import { githubPublisher } from '../editorial/github.mjs';
import { editorialHandler } from '../editorial/handler.mjs';

const origin = 'https://newworldstandard.test';
const articleTemplate = readFileSync(new URL('../templates/article-template.html', import.meta.url), 'utf8');
const date = '2026-12-27T09:00:00.000Z';
const draft = {
  title: `Reporting "after dark" & <before dawn>`,
  category: 'Ideas', cover: '/images/articles/nws-robots-cover.webp',
  deck: 'An editorial workflow fixture.', author: 'Jacob Aldaco',
  body: 'Opening **paragraph**.\n\n## Section\n\n<script>privateScript()</script>\n\n[Invalid link](javascript:alert%281%29)',
  tags: ['Newsroom'],
};
const discovery = {
  searchTitle: 'A concise title & its evidence',
  searchDescription: 'A summary of what the reporting found.',
  authorUrl: 'https://example.test/author',
  coverAlt: 'A row of robots on a training ground.',
  takeaways: ['Readers can check the original evidence.'],
  sources: [{ title: 'Original findings & data', url: 'https://example.test/report?a=1&b=2' }],
};

function fixture() {
  const entries = new Map();
  const storage = () => ({
    get: async id => entries.get(id),
    save: async (story, expected) => {
      if ((entries.get(story.id)?.etag ?? null) !== expected) return null;
      const etag = String(story.version);
      entries.set(story.id, { data: story, etag });
      return etag;
    },
    list: async () => ({ keys: Array.from(entries.keys()), cursor: null }),
  });
  let commit;
  let attempts = 0;
  const publish = githubPublisher({ repo: 'newsroom/site', branch: 'main', token: 'fixture', fetcher: async (url, options) => {
    if (options.method === 'PUT') {
      attempts++;
      assert.equal(url, `https://api.github.com/repos/newsroom/site/contents/articles/${entries.values().next().value.data.slug}/index.md`);
      commit = JSON.parse(options.body);
      throw new Error('Response lost after commit');
    }
    assert.ok(url.endsWith('?ref=main'));
    return commit ? Response.json({ content: commit.content, encoding: 'base64' }) : new Response(null, { status: 404 });
  } });

  async function request(actor, route, method = 'GET', input, requestOrigin = origin) {
    const role = actor === 'editor' ? 'editorial-editor' : actor === 'visitor' ? 'subscriber' : 'editorial-writer';
    const handler = editorialHandler({
      identity: { getUser: async () => actor && { id: actor, app_metadata: { roles: [role] } } },
      storage, publish, articleTemplate, now: () => date,
    });
    return handler(new Request(`${origin}/api/editorial${route}`, {
      method,
      headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
      ...(input && { body: JSON.stringify(input) }),
    }));
  }

  return { request, publication: () => ({ commit, attempts }) };
}

test('staff permissions, private preview, review transitions, and retry after a lost publication response', async () => {
  const { request, publication } = fixture();
  assert.equal((await request(null, '/stories')).status, 401);
  assert.equal((await request('visitor', '/stories')).status, 403);
  assert.equal((await request('writer', '/stories', 'POST', draft, 'https://outside.test')).status, 403);
  const created = await request('writer', '/stories', 'POST', { ...draft, discovery, tagIds: ['ai-safety'] });
  assert.equal(created.status, 201);
  const { story } = await created.json();
  const route = `/stories/${story.id}`;
  assert.deepEqual((await (await request('other-writer', '/stories')).json()).stories, []);
  assert.equal((await request('other-writer', `${route}/preview`)).status, 404);
  assert.equal((await request('writer', `${route}/approve`, 'POST', { version: 1 })).status, 403);
  assert.equal((await request('editor', `${route}/publish`, 'POST', { version: 1 })).status, 409);

  const preview = await request('writer', `${route}/preview`);
  assert.match(preview.headers.get('cache-control'), /no-store/);
  assert.match(preview.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await preview.text();
  assert.match(html, /Opening <strong>paragraph<\/strong>/);
  assert.match(html, /&quot;after dark&quot; &amp; &lt;before dawn&gt;/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.match(html, /<title>A concise title &amp; its evidence — New World Standard<\/title>/);
  assert.match(html, /href="https:\/\/example\.test\/report\?a=1&amp;b=2">Original findings &amp; data<\/a>/);
  assert.doesNotMatch(html, /privateScript|href="javascript:|undefined/);

  const edits = await Promise.all(['First edit', 'Second edit'].map(deck => (
    request('writer', route, 'PATCH', { ...draft, deck, version: 1 })
  )));
  assert.deepEqual(edits.map(response => response.status).sort(), [200, 409]);
  assert.equal((await request('writer', `${route}/submit`, 'POST', { version: 2 })).status, 200);
  assert.equal((await request('writer', route, 'PATCH', { ...draft, version: 3 })).status, 409);
  assert.equal((await request('editor', `${route}/return`, 'POST', { version: 3, note: 'Verify the date.' })).status, 200);
  const returned = await (await request('writer', route)).json();
  assert.equal(returned.story.reviewNote, 'Verify the date.');
  assert.equal((await request('writer', `${route}/submit`, 'POST', { version: 4 })).status, 200);
  assert.equal((await request('editor', `${route}/approve`, 'POST', { version: 5 })).status, 200);

  const firstPublish = await request('editor', `${route}/publish`, 'POST', { version: 6 });
  assert.equal(firstPublish.status, 502);
  const pending = (await (await request('editor', route)).json()).story;
  assert.equal(pending.status, 'publishing');
  const retry = await request('editor', `${route}/publish`, 'POST', { version: pending.version });
  assert.equal(retry.status, 200);
  const published = (await retry.json()).story;
  assert.equal(published.status, 'published');
  assert.equal((await request('editor', `${route}/publish`, 'POST', { version: pending.version })).status, 200);
  assert.equal(publication().attempts, 1);
  assert.match(published.publicUrl, /\/articles\/reporting-after-dark-before-dawn-[a-f0-9]{8}\/$/);
  const publicationSource = Buffer.from(publication().commit.content, 'base64').toString();
  assert.doesNotMatch(publicationSource, /reviewNote|Verify the date|approvedBy/);
  assert.deepEqual(matter(publicationSource).data.discovery, discovery);
  assert.deepEqual(matter(publicationSource).data.tagIds, ['ai-safety']);
});

test('production build lists published Markdown and excludes drafts, source and private tooling', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'nws-editorial-'));
  try {
    for (const source of ['article.html', 'index.html', 'sitemap.xml', 'admin', 'articles', 'css', 'editorial', 'images', 'js', 'scripts', 'taxonomy', 'templates']) {
      cpSync(source, join(workspace, source), { recursive: true });
    }
    const catalogFile = join(workspace, 'taxonomy', 'tags.json');
    const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
    const topic = catalog.find(tag => tag.id === 'artificial-intelligence');
    Object.assign(topic, { name: 'AI & Automation', description: 'Stories about automated systems.', archived: true, aliases: [topic.name] });
    catalog.push({ id: 'empty-topic', name: 'Empty Topic', description: '', archived: false, aliases: [] });
    writeFileSync(catalogFile, JSON.stringify(catalog));
    symlinkSync(resolve('node_modules'), join(workspace, 'node_modules'), 'dir');
    mkdirSync(join(workspace, 'articles', 'issue-one'));
    const media = '480686da-9806-4f64-8919-9d0357e0e21a.mp4';
    mkdirSync(join(workspace, 'articles', 'issue-one', 'media'));
    writeFileSync(join(workspace, 'articles', 'issue-one', 'media', media), 'published video');
    mkdirSync(join(workspace, 'articles', 'private-issue', 'media'), { recursive: true });
    writeFileSync(join(workspace, 'articles', 'private-issue', 'media', media), 'draft video');
    writeFileSync(join(workspace, 'articles', 'private-issue', 'index.md'), '---\ndraft: true\ntitle: Private issue\ntagIds: [empty-topic, artificial-intelligence]\n---\nDraft story.');
    writeFileSync(join(workspace, 'articles', 'issue-one', 'index.md'), matter.stringify({
      content: '<p>Opening <u>paragraph</u>.</p><table><tr><th>One</th></tr><tr><td>Two</td></tr></table>',
    }, { title: 'Issue one', date, bodyFormat: 'html', cover: draft.cover, discovery, tagIds: [topic.id] }));
    writeFileSync(join(workspace, 'articles', 'legacy-flat.md'), `---\ntitle: Previously released\ndate: ${date}\ntags: [Artificial Intelligence]\n---\nExisting copy.`);
    execFileSync(process.execPath, ['scripts/build-articles.js'], { cwd: workspace });
    const dist = join(workspace, 'dist');
    const home = readFileSync(join(dist, 'index.html'), 'utf8');
    assert.match(home, /<a href="\/articles\/issue-one\/">Issue one<\/a>/);
    assert.match(home, /<a href="\/articles\/legacy-flat\/">Previously released<\/a>/);
    assert.match(readFileSync(join(dist, 'sitemap.xml'), 'utf8'), /\/articles\/issue-one\/<\/loc>/);
    assert.ok(existsSync(join(dist, 'articles', 'issue-one', 'index.html')));
    const article = readFileSync(join(dist, 'articles', 'issue-one', 'index.html'), 'utf8');
    assert.match(article, /Opening <u>paragraph<\/u>\./);
    assert.match(article, /<table><tr><th>One<\/th><\/tr><tr><td>Two<\/td><\/tr><\/table>/);
    assert.match(article, /<title>A concise title &amp; its evidence — New World Standard<\/title>/);
    assert.match(article, /<h1[^>]*>Issue one<\/h1>/);
    assert.match(article, /name="description" content="A summary of what the reporting found\."/);
    assert.match(article, /rel="canonical" href="https:\/\/newworldstandard\.com\/articles\/issue-one\/"/);
    assert.match(article, /alt="A row of robots on a training ground\."/);
    assert.match(article, /Readers can check the original evidence\./);
    assert.match(article, /href="\/tags\/artificial-intelligence\/" rel="tag">AI &amp; Automation<\/a>/);
    const structured = JSON.parse(article.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    assert.equal(structured.headline, 'Issue one');
    assert.equal(structured.author.url, discovery.authorUrl);
    assert.deepEqual(structured.citation, [discovery.sources[0].url]);
    assert.ok(existsSync(join(dist, 'admin', 'editorial.js')));
    assert.ok(existsSync(join(dist, 'admin', 'word-worker.js')));
    assert.equal(readFileSync(join(dist, 'articles', 'issue-one', 'media', media), 'utf8'), 'published video');
    assert.ok(!existsSync(join(dist, 'articles', 'private-issue', 'media', media)));
    assert.ok(existsSync(join(dist, 'articles', 'who-governs-the-kill-chain', 'index.html')));
    assert.match(readFileSync(join(dist, 'article.html'), 'utf8'), /href="\/tags\/artificial-intelligence\/" rel="tag">AI &amp; Automation<\/a>/);
    const topics = readFileSync(join(dist, 'tags', 'artificial-intelligence', 'index.html'), 'utf8');
    assert.match(topics, /<h1>AI &amp; Automation<\/h1>/);
    assert.match(topics, /Stories about automated systems\./);
    assert.match(topics, /\/articles\/issue-one\/[\s\S]+\/articles\/legacy-flat\/[\s\S]+\/articles\/who-governs-the-kill-chain\//);
    assert.doesNotMatch(topics, /Private issue/);
    assert.match(readFileSync(join(dist, 'tags', 'index.html'), 'utf8'), /<strong>AI &amp; Automation<\/strong><span>3 articles<\/span>/);
    assert.match(readFileSync(join(dist, 'sitemap.xml'), 'utf8'), /\/tags\/artificial-intelligence\/<\/loc>/);
    assert.ok(!existsSync(join(dist, 'tags', 'empty-topic')));
    for (const privatePath of ['articles/testy-article', 'articles/testy-article.md', 'articles/issue-one/index.md', 'editorial', 'scripts', 'templates']) {
      assert.ok(!existsSync(join(dist, privatePath)), `${privatePath} must be excluded`);
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('rich drafts round-trip with formatting and sanitize active content on save', async () => {
  const { request } = fixture();
  const rich = {
    ...draft, bodyFormat: 'html',
    body: '<h2>Reporting notes</h2><p><u>First</u> <a href="https://example.test">source</a>.</p>' +
      '<img src="/images/articles/cover.webp" alt="Cover" onerror="unexpected()"><script>unexpected()</script>',
  };
  const created = await request('writer', '/stories', 'POST', rich);
  assert.equal(created.status, 201);
  const { story } = await created.json();
  assert.equal(story.bodyFormat, 'html');
  assert.match(story.body, /<h2>Reporting notes<\/h2><p><u>First<\/u> <a href="https:\/\/example.test">source<\/a>/);
  assert.match(story.body, /alt="Cover"/);
  assert.doesNotMatch(story.body, /unexpected|onerror|<script/);
  assert.equal(story.editorHtml, story.body);
});

test('discovery details reject unsafe URLs and enforce source and takeaway limits', async () => {
  const { request } = fixture();
  for (const invalid of [
    { authorUrl: 'javascript:alert(1)' },
    { authorUrl: 'https://person:password@example.test/' },
    { sources: [{ title: '', url: 'https://example.test' }] },
    { sources: [{ title: 'A source', url: 'data:text/html,example' }] },
    { takeaways: Array(5).fill('A fact') },
  ]) {
    assert.equal((await request('writer', '/stories', 'POST', { ...draft, discovery: invalid })).status, 422);
  }
});
