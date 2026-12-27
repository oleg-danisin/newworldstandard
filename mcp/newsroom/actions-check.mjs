import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import yazl from 'yazl';
import { automationStorage } from '../../cloudflare/automation-storage.mjs';
import { staffStorage } from '../../cloudflare/staff-storage.mjs';
import { mediaStorage, storyStorage } from '../../cloudflare/storage.mjs';
import { automationHandler } from '../../editorial/automation.mjs';
import { editorialHandler } from '../../editorial/handler.mjs';

const prefix = '/api/editorial';
const at = new Date().toISOString();
const ids = {
  writer: '00000000-0000-4000-8000-000000000021',
  other: '00000000-0000-4000-8000-000000000022',
  editor: '00000000-0000-4000-8000-000000000023',
  admin: '00000000-0000-4000-8000-000000000024',
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jc3sAAAAASUVORK5CYII=', 'base64');
const headline = 'A test Word headline';
const deck = 'A test summary for reviewers.';

function d1From(sqlite) {
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bound = (...values) => {
        const params = values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value);
        return {
          async first(column) {
            const row = statement.get(...params);
            return column ? row?.[column] ?? null : row ?? null;
          },
          all: async () => ({ results: statement.all(...params) }),
          run: async () => ({ meta: statement.run(...params) }),
          execute: () => statement.columns().length
            ? { results: statement.all(...params) } : { meta: statement.run(...params) },
        };
      };
      return { ...bound(), bind: bound };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.execute());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function makeDocx(path) {
  const zip = new yazl.ZipFile();
  const add = (name, text) => zip.addBuffer(Buffer.from(text), name);
  add('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`);
  add('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="main" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  add('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pixel.png"/>
    </Relationships>`);
  add('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
    xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
    <w:body><w:p><w:r><w:t>${headline}</w:t></w:r></w:p><w:p><w:r><w:t>${deck}</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold editorial copy</w:t></w:r></w:p>
    <w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Fixture" descr="A test image"/>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
    <pic:pic><pic:blipFill><a:blip r:embed="image"/></pic:blipFill></pic:pic>
    </a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`);
  zip.addBuffer(png, 'word/media/pixel.png');
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
}

test('authenticated MCP imports a DOCX and submits a private draft through the newsroom workflow', { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'newsroom-mcp-test-'));
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(await readFile(new URL('../../cloudflare/schema.sql', import.meta.url), 'utf8'));
  for (const [username, id] of Object.entries(ids)) {
    sqlite.prepare('INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)')
      .run(id, username, `${username}@example.test`, at, at);
    sqlite.prepare('INSERT INTO staff (user_id, username, role) VALUES (?, ?, ?)')
      .run(id, username, ['admin', 'editor'].includes(username) ? 'editorial-editor' : 'editorial-writer');
  }
  sqlite.prepare("INSERT INTO staff_access (user_id, role, subscriber_access, revision) VALUES (?, 'superuser', 1, ?)").run(ids.admin, ids.admin);
  const db = d1From(sqlite);
  const operations = automationStorage(db);
  const stories = storyStorage(db);
  const media = mediaStorage(db);

  let origin;
  const http = createServer(async (incoming, outgoing) => {
    const request = new Request(origin + incoming.url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(!['GET', 'HEAD'].includes(incoming.method) && { body: Readable.toWeb(incoming), duplex: 'half' }),
    });
    const name = incoming.headers.cookie?.split('=')[1];
    const userId = Object.hasOwn(ids, name ?? '') ? ids[name] : null;
    const identity = { getUser: async () => userId && {
      id: userId, app_metadata: { roles: [name === 'admin' ? 'superuser' : name === 'editor' ? 'editorial-editor' : 'editorial-writer'] },
    } };
    const handler = incoming.url.startsWith(prefix + '/automation/')
      ? automationHandler({ identity, operations, stories, media })
      : editorialHandler({ identity, storage: () => stories, mediaStorage: () => media });
    const response = await handler(request);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  });
  await new Promise((resolve, reject) => http.listen(0, '127.0.0.1', resolve).once('error', reject));
  origin = `http://127.0.0.1:${http.address().port}`;
  const fetchApi = (path, { token, actor, method = 'GET', body, requestOrigin = origin } = {}) => fetch(origin + prefix + path, {
    method, headers: { Origin: requestOrigin,
      ...(token && { Authorization: `Bearer ${token}` }), ...(actor && { Cookie: `fixture=${actor}` }),
      ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const issue = async actor => {
    const response = await fetchApi('/automation/credentials', { actor, method: 'POST', body: { label: 'Fixture agent' } });
    assert.equal(response.status, 201);
    return response.json();
  };
  const client = new Client({ name: 'newsroom-action-test', version: '1.0.0' });
  try {
    const writer = await issue('writer');
    const other = await issue('other');
    const editor = await issue('editor');
    const writerAccess = { token: writer.token, method: 'POST' };
    assert.notEqual(sqlite.prepare('SELECT digest FROM newsroom_agent_tokens WHERE id = ?').get(writer.credential.id).digest, writer.token);
    const credentialList = await (await fetchApi('/automation/credentials', { actor: 'writer' })).json();
    assert.deepEqual(credentialList.credentials.map(value => value.id), [writer.credential.id]);
    assert.equal(JSON.stringify(credentialList).includes(writer.token), false);
    assert.equal((await fetchApi('/automation/credentials')).status, 401);
    assert.equal((await fetchApi('/automation/credentials', { ...writerAccess, body: { label: 'Unauthorized' } })).status, 401);
    assert.equal((await fetchApi('/automation/credentials', { actor: 'writer', method: 'POST',
      body: { label: 'Foreign origin' }, requestOrigin: 'https://example.test' })).status, 403);

    const path = join(directory, 'fixture.docx');
    await makeDocx(path);
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./server.mjs', import.meta.url))],
      env: { NEWSROOM_MCP_ORIGIN: origin, NEWSROOM_MCP_TOKEN: writer.token },
    }));
    const call = (name, args) => client.callTool({ name, arguments: args });
    const importArguments = { path, title: headline, deck, byline: 'Fixture Writer', section: 'Science & Health' };
    const imported = await call('import_document', importArguments);
    assert.ok(!imported.isError, imported.content[0].text);
    const draft = imported.structuredContent.story;
    assert.equal(draft.status, 'draft');
    assert.equal(draft.version, 1);
    assert.equal(draft.images, 1);
    const { data: saved } = await stories.get(draft.id);
    assert.equal(saved.owner, ids.writer);
    assert.match(saved.body, /<strong>Bold editorial copy<\/strong>/);
    assert.doesNotMatch(saved.body, /A test Word headline|A test summary/);
    const imagePath = saved.body.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
    assert.ok(imagePath, 'The saved story contains its private image URL.');
    const privateImage = await fetch(origin + imagePath, { headers: { Cookie: 'fixture=writer' } });
    assert.deepEqual(Buffer.from(await privateImage.arrayBuffer()), png);
    assert.equal((await fetch(origin + imagePath)).status, 401);
    assert.equal(sqlite.prepare('SELECT count(*) AS total FROM newsroom_import_images').get().total, 0);
    const retry = await call('import_document', importArguments);
    assert.equal(retry.structuredContent.story.id, draft.id);
    assert.equal(sqlite.prepare('SELECT count(*) AS total FROM stories').get().total, 1);

    const submitPath = `/automation/stories/${draft.id}/submit`;
    assert.equal((await fetchApi(submitPath, { method: 'POST', actor: 'writer', body: { version: 1 } })).status, 401);
    assert.equal((await fetchApi(submitPath, { method: 'POST', token: other.token, body: { version: 1 } })).status, 404);
    assert.equal((await fetchApi(`/automation/stories/${draft.id}/publish`, { ...writerAccess, body: { version: 1 } })).status, 404);
    assert.equal((await fetchApi(`/stories/${draft.id}/publish`, { ...writerAccess, body: { version: 1 } })).status, 401);
    assert.equal((await fetchApi(submitPath, { ...writerAccess, body: { version: 2 } })).status, 409);
    const submission = await call('submit_for_review', { story_id: draft.id, version: draft.version });
    assert.ok(!submission.isError, submission.content[0].text);
    assert.equal(submission.structuredContent.story.status, 'in_review');
    const queue = await (await fetchApi('/review-queue?phase=review', { actor: 'editor' })).json();
    assert.deepEqual(queue.stories.map(story => story.id), [draft.id]);
    const resubmission = await call('submit_for_review', { story_id: draft.id, version: draft.version });
    assert.equal(resubmission.structuredContent.story.version, 2);

    const copy = await call('import_document', { ...importArguments, copy_label: 'editor permission test' });
    const copyId = copy.structuredContent.story.id;
    const copyPath = `/automation/stories/${copyId}/submit`;
    sqlite.prepare("INSERT INTO staff_access (user_id, role, subscriber_access, revision) VALUES (?, 'editorial-writer', 0, ?)")
      .run(ids.editor, ids.editor);
    assert.equal((await fetchApi(copyPath, { token: editor.token, method: 'POST', body: { version: 1 } })).status, 404);
    sqlite.prepare("UPDATE staff_access SET role = 'editorial-editor' WHERE user_id = ?").run(ids.editor);
    assert.equal((await fetchApi(copyPath, { token: editor.token, method: 'POST', body: { version: 1 } })).status, 200);
    assert.equal((await fetchApi(`/automation/credentials/${editor.credential.id}`, {
      method: 'DELETE', actor: 'writer',
    })).status, 404);
    assert.equal((await fetchApi(`/automation/credentials/${editor.credential.id}`, {
      method: 'DELETE', actor: 'editor',
    })).status, 200);
    assert.equal((await fetchApi(copyPath, { token: editor.token, method: 'POST', body: { version: 1 } })).status, 401);
    const access = staffStorage(db);
    const suspended = await access.update({ id: ids.writer, role: 'editorial-writer', subscribers: false, suspended: true, revision: '' },
      ids.admin, '00000000-0000-4000-8000-000000000025', at);
    await access.update({ id: ids.writer, role: 'editorial-writer', subscribers: false, suspended: false, revision: suspended.revision },
      ids.admin, '00000000-0000-4000-8000-000000000026', at);
    assert.equal((await fetchApi(submitPath, { ...writerAccess, body: { version: 1 } })).status, 401);
    sqlite.prepare('UPDATE newsroom_agent_tokens SET expires_at = ? WHERE id = ?').run(1, other.credential.id);
    assert.equal((await fetchApi(submitPath, { token: other.token, method: 'POST', body: { version: 1 } })).status, 401);
  } finally {
    await client.close();
    await new Promise(resolve => http.close(resolve));
    sqlite.close();
    await rm(directory, { recursive: true, force: true });
  }
});
