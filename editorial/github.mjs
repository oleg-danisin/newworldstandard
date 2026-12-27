import yaml from 'js-yaml';
import { mediaBytes } from './media.mjs';
import { mediaTypes, privateMediaId } from './media-types.mjs';
import renderer from './render.cjs';
import tags from './tags.cjs';
import { fail } from './http.mjs';

const { renderBody } = renderer;
const { seedTags, validateCatalog } = tags;

function githubRequest({ repo, branch, token, fetcher = fetch }) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repo ?? '') || !branch || !token) return null;

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const root = `https://api.github.com/repos/${repo}`;
  return function request(path, method = 'GET', data, timeout = 8000) {
    return fetcher(`${root}${path}`, {
      method,
      headers: data ? { ...headers, 'Content-Type': 'application/json' } : headers,
      signal: AbortSignal.timeout(timeout),
      ...(data && { body: JSON.stringify(data) }),
    });
  };
}

export function githubTagRepository(config = {}) {
  const github = githubRequest(config);
  const path = '/contents/taxonomy/tags.json';
  return {
    async read() {
      if (!github) return { tags: seedTags, version: null };
      const response = await github(`${path}?ref=${encodeURIComponent(config.branch)}`);
      if (response.status === 404) return { tags: seedTags, version: null };
      if (!response.ok) fail(503, 'The tag catalog is temporarily unavailable.');
      const file = await response.json();
      if (file.encoding !== 'base64' || typeof file.content !== 'string' || typeof file.sha !== 'string') {
        throw new Error('Invalid tag catalog response from GitHub');
      }
      return { tags: validateCatalog(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'))), version: file.sha };
    },
    async save(catalog, version, message) {
      if (!github) fail(503, 'Connect the publishing repository to manage tags.');
      const content = `${JSON.stringify(validateCatalog(catalog), null, 2)}\n`;
      const response = await github(path, 'PUT', {
        message, branch: config.branch, content: Buffer.from(content).toString('base64'),
        ...(version && { sha: version }),
      });
      if ([409, 422].includes(response.status)) return null;
      if (!response.ok) fail(503, 'The tag catalog could not be saved to the publishing repository.');
      const result = await response.json();
      if (typeof result.content?.sha !== 'string') throw new Error('Missing saved tag catalog version');
      return result.content.sha;
    },
  };
}

export function githubPublisher(config) {
  const github = githubRequest(config);
  if (!github) return async () => { throw new Error('Publishing target is not configured'); };
  const { branch, mediaStorage } = config;
  const gitRef = branch.split('/').map(encodeURIComponent).join('/');

  async function object(path, method, data, timeout) {
    const response = await github(path, method, data, timeout);
    if (!response.ok) throw new Error(`GitHub could not write publication objects (${response.status})`);
    return response.json();
  }

  return async ({ title, deck, author, category, cover, tags, tagIds, body, bodyFormat, slug, publishStartedAt, discovery }, assets = []) => {
    const directory = `articles/${slug}`;
    const paths = new Map(assets.map(asset => [asset.id, `${directory}/media/${asset.id}.${mediaTypes.get(asset.type).extension}`]));
    const publicSource = path => paths.has(privateMediaId(path)) ? `/${paths.get(privateMediaId(path))}` : path;
    const content = paths.size ? renderBody(body, bodyFormat, publicSource) : body;
    const format = paths.size ? 'html' : bodyFormat;
    const metadata = {
      title, deck, author, category, cover: publicSource(cover), tags, date: publishStartedAt,
      ...(format === 'html' && { bodyFormat: format }),
      ...(discovery && Object.keys(discovery).length && { discovery }),
      ...(tagIds?.length && { tagIds }),
    };
    const markdown = `---\n${yaml.safeDump(metadata).trim()}\n---\n${content}${content.endsWith('\n') ? '' : '\n'}`;
    const path = `/contents/${directory}/index.md`;
    const existing = async () => {
      const response = await github(`${path}?ref=${encodeURIComponent(branch)}`);
      if (response.status === 404) return false;
      if (!response.ok) throw new Error(`GitHub could not check the article (${response.status})`);
      const file = await response.json();
      if (file.encoding !== 'base64' || typeof file.content !== 'string'
          || Buffer.from(file.content, 'base64').toString('utf8') !== markdown) {
        throw new Error('GitHub article path is already in use');
      }
      return true;
    };

    if (await existing()) return;
    const message = `Publish article: ${slug}`;
    if (assets.length) {
      const store = mediaStorage();
      const tree = await Promise.all(assets.map(async asset => {
        const bytes = await mediaBytes(asset, store);
        const blob = await object('/git/blobs', 'POST', { content: bytes.toString('base64'), encoding: 'base64' }, 25_000);
        return { path: paths.get(asset.id), mode: '100644', type: 'blob', sha: blob.sha };
      }));
      tree.push({ path: `${directory}/index.md`, mode: '100644', type: 'blob', content: markdown });
      const { object: head } = await object(`/git/ref/heads/${gitRef}`, 'GET');
      if (await existing()) return;
      const parent = await object(`/git/commits/${head.sha}`, 'GET');
      const next = await object('/git/trees', 'POST', { base_tree: parent.tree.sha, tree });
      const commit = await object('/git/commits', 'POST', { message, tree: next.sha, parents: [head.sha] });
      const updated = await github(`/git/refs/heads/${gitRef}`, 'PATCH', { sha: commit.sha, force: false });
      if (updated.ok || await existing()) return;
      throw new Error(`GitHub could not move the publication branch (${updated.status})`);
    }
    const response = await github(path, 'PUT', { message, branch, content: Buffer.from(markdown).toString('base64') });
    if (response.status === 201) return;
    if ([409, 422].includes(response.status) && await existing()) return;
    throw new Error(`GitHub could not publish the article (${response.status})`);
  };
}
