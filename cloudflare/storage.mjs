import { createHash } from 'node:crypto';

export function storyStorage(db) {
  return {
    async get(id) {
      const row = await db.prepare('SELECT data, version FROM stories WHERE id = ?').bind(id).first();
      return row ? { data: JSON.parse(row.data), etag: row.version } : null;
    },
    async save(story, version) {
      const data = JSON.stringify(story);
      const result = version === null
        ? await db.prepare('INSERT OR IGNORE INTO stories (id, data, version) VALUES (?, ?, ?)')
          .bind(story.id, data, story.version).run()
        : await db.prepare('UPDATE stories SET data = ?, version = ? WHERE id = ? AND version = ?')
          .bind(data, story.version, story.id, version).run();
      return result.meta.changes ? story.version : null;
    },
    async list(after) {
      const { results } = await db.prepare('SELECT id FROM stories WHERE id > ? ORDER BY id LIMIT 25')
        .bind(after ?? '').all();
      const keys = results.slice(0, 24).map(row => row.id);
      return { keys, cursor: results.length > 24 ? keys.at(-1) : null };
    },
    async reviewQueue(statuses, after) {
      const placeholders = statuses.map(() => '?').join(', ');
      const before = after ? 'AND (updatedAt, id) < (?, ?)' : '';
      const bindings = after ? [...statuses, after.date, after.id] : statuses;
      const [page, totals] = await db.batch([
        db.prepare(`SELECT id, title, author, deck, updatedAt, status FROM (
          SELECT id, json_extract(data, '$.title') AS title, json_extract(data, '$.author') AS author,
            json_extract(data, '$.deck') AS deck, json_extract(data, '$.updatedAt') AS updatedAt,
            json_extract(data, '$.status') AS status FROM stories
        ) WHERE status IN (${placeholders}) ${before}
        ORDER BY updatedAt DESC, id DESC LIMIT 25`).bind(...bindings),
        db.prepare(`SELECT json_extract(data, '$.status') AS status, COUNT(*) AS total
          FROM stories GROUP BY status`),
      ]);
      const stories = page.results.slice(0, 24);
      const last = stories.at(-1);
      return {
        stories,
        cursor: page.results.length > 24 ? `${last.updatedAt}/${last.id}` : null,
        byStatus: Object.fromEntries(totals.results.map(row => [row.status, row.total])),
      };
    },
  };
}

export function mediaStorage(db) {
  return {
    async get(id) {
      const row = await db.prepare('SELECT data, version FROM media WHERE id = ?').bind(id).first();
      return row ? { data: JSON.parse(row.data), etag: row.version } : null;
    },
    async create(asset) {
      const { meta } = await db.prepare('INSERT OR IGNORE INTO media (id, data, version) VALUES (?, ?, 1)')
        .bind(asset.id, JSON.stringify(asset)).run();
      return Boolean(meta.changes);
    },
    async complete(asset, version) {
      const { meta } = await db.prepare('UPDATE media SET data = ?, version = version + 1 WHERE id = ? AND version = ?')
        .bind(JSON.stringify({ ...asset, complete: true }), asset.id, version).run();
      return Boolean(meta.changes);
    },
    async putChunk(id, index, bytes) {
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const { meta } = await db.prepare('INSERT OR IGNORE INTO media_chunks (id, part, data) VALUES (?, ?, ?)')
        .bind(id, index, data).run();
      return Boolean(meta.changes);
    },
    async getChunk(id, index) {
      const hex = await db.prepare('SELECT hex(data) FROM media_chunks WHERE id = ? AND part = ?')
        .bind(id, index).first('hex(data)');
      return hex === null ? null : Buffer.from(hex, 'hex');
    },
    async hasChunk(id, index) {
      return Boolean(await db.prepare('SELECT 1 FROM media_chunks WHERE id = ? AND part = ?')
        .bind(id, index).first());
    },
  };
}

export function subscriberStorage(db) {
  return {
    async get(id) {
      const row = await db.prepare('SELECT data, version FROM subscribers WHERE id = ?').bind(id).first();
      return row ? { data: JSON.parse(row.data), etag: row.version } : null;
    },
    async create(contact) {
      const { meta } = await db.prepare('INSERT OR IGNORE INTO subscribers (id, data, version) VALUES (?, ?, 1)')
        .bind(contact.id, JSON.stringify(contact)).run();
      return Boolean(meta.changes);
    },
    async update(contact, version) {
      const { meta } = await db.prepare('UPDATE subscribers SET data = ?, version = version + 1 WHERE id = ? AND version = ?')
        .bind(JSON.stringify(contact), contact.id, version).run();
      return Boolean(meta.changes);
    },
    async keys() {
      const keys = [];
      let after = '';
      for (;;) {
        const { results } = await db.prepare('SELECT id FROM subscribers WHERE id > ? ORDER BY id LIMIT 500')
          .bind(after).all();
        keys.push(...results.map(row => row.id));
        if (results.length < 500) return keys;
        after = results.at(-1).id;
      }
    },
  };
}

export async function requestAllowed(db, request, category, limit, minutes = 1) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const windowSize = minutes * 60;
  const window = Math.floor(Date.now() / 1000 / windowSize) * windowSize;
  const key = createHash('sha256').update(`${category}:${window}:${ip}`).digest('hex');
  const [result] = await db.batch([
    db.prepare(`INSERT INTO request_limits (key, expires, count) VALUES (?, ?, 1)
      ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count`)
      .bind(key, window + windowSize, limit),
    db.prepare('DELETE FROM request_limits WHERE expires <= ?').bind(window),
  ]);
  return result.results.length > 0;
}
