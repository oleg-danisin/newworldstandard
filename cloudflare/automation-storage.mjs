import { CHUNK_SIZE, STORY_MEDIA_LIMIT } from '../editorial/media-types.mjs';

const activeStaff = `SELECT s.user_id, COALESCE(a.role, s.role) AS role
  FROM staff s LEFT JOIN staff_access a ON a.user_id = s.user_id
  WHERE a.suspended_at IS NULL`;
const activeTokens = `SELECT t.id, t.user_id, t.digest, s.role
  FROM newsroom_agent_tokens t JOIN (${activeStaff}) s ON s.user_id = t.user_id
  WHERE t.expires_at > unixepoch()`;
const grant = `EXISTS (SELECT 1 FROM (${activeTokens}) g WHERE g.id = ? AND g.user_id = ?)`;

export function automationStorage(db) {
  return {
    authenticate(digest) {
      return db.prepare(`SELECT id AS credentialId, user_id AS userId, role
        FROM (${activeTokens}) WHERE digest = ?`).bind(digest).first();
    },
    async listCredentials(userId) {
      const { results } = await db.prepare(`SELECT id, label, created_at AS createdAt, expires_at AS expiresAt
        FROM newsroom_agent_tokens WHERE user_id = ? AND expires_at > unixepoch()
        ORDER BY created_at DESC, id`).bind(userId).all();
      return results;
    },
    async issue({ id, userId, digest, label, createdAt, expiresAt }) {
      const [result] = await db.batch([
        db.prepare(`INSERT INTO newsroom_agent_tokens (id, user_id, digest, label, created_at, expires_at)
          SELECT ?, user_id, ?, ?, ?, ? FROM (${activeStaff}) WHERE user_id = ?
          AND (SELECT count(*) FROM newsroom_agent_tokens WHERE user_id = ? AND expires_at > unixepoch()) < 10`)
          .bind(id, digest, label, createdAt, expiresAt, userId, userId),
        db.prepare('DELETE FROM newsroom_agent_tokens WHERE user_id = ? AND expires_at <= unixepoch()').bind(userId),
      ]);
      return Boolean(result.meta.changes);
    },
    async revoke(userId, id) {
      const { meta } = await db.prepare('DELETE FROM newsroom_agent_tokens WHERE user_id = ? AND id = ?')
        .bind(userId, id).run();
      return Boolean(meta.changes);
    },
    pruneImages(storyId) {
      return db.prepare(`DELETE FROM media WHERE id IN (
        SELECT asset_id FROM newsroom_import_images WHERE expires_at <= unixepoch()
        ORDER BY (story_id = ?) DESC, expires_at LIMIT 20
      )`).bind(storyId).run();
    },
    async stageImage(asset, bytes, user) {
      const { id, storyId, size } = asset;
      const staged = 'EXISTS (SELECT 1 FROM newsroom_import_images WHERE asset_id = ? AND story_id = ?)';
      const chunks = [];
      for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
        const data = bytes.subarray(offset, offset + CHUNK_SIZE);
        chunks.push(db.prepare(`INSERT OR IGNORE INTO media_chunks (id, part, data)
          SELECT ?, ?, ? WHERE ${staged}
          AND EXISTS (SELECT 1 FROM media WHERE id = ? AND data = ?)`)
          .bind(id, offset / CHUNK_SIZE, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
            id, storyId, id, JSON.stringify(asset)));
      }
      const [insert] = await db.batch([
        db.prepare(`INSERT OR IGNORE INTO media (id, data, version)
          SELECT ?, ?, 1 WHERE ${grant} AND NOT EXISTS (SELECT 1 FROM stories WHERE id = ?)
          AND (SELECT COALESCE(sum(size), 0) FROM newsroom_import_images WHERE story_id = ?) + ? <= ?`)
          .bind(id, JSON.stringify(asset), user.credentialId, user.userId, storyId, storyId, size, STORY_MEDIA_LIMIT),
        db.prepare(`INSERT OR IGNORE INTO newsroom_import_images (asset_id, story_id, size, expires_at)
          SELECT id, ?, ?, unixepoch() + 86400 FROM media WHERE id = ? AND data = ?
          AND changes() = 1`).bind(storyId, size, id, JSON.stringify(asset)),
        ...chunks,
      ]);
      return Boolean(insert.meta.changes);
    },
    async createImport(story, images, user) {
      const [insert] = await db.batch([
        db.prepare(`INSERT OR IGNORE INTO stories (id, data, version)
          SELECT ?, ?, 1 WHERE ${grant} AND NOT EXISTS (
            SELECT 1 FROM json_each(?) expected LEFT JOIN newsroom_import_images i
              ON i.asset_id = expected.value AND i.story_id = ? AND i.expires_at > unixepoch()
            WHERE i.asset_id IS NULL
          )`).bind(story.id, JSON.stringify(story), user.credentialId, user.userId, JSON.stringify(images), story.id),
        db.prepare(`DELETE FROM newsroom_import_images WHERE story_id = ?
          AND asset_id IN (SELECT value FROM json_each(?))
          AND EXISTS (SELECT 1 FROM stories WHERE id = ? AND data = ?)`)
          .bind(story.id, JSON.stringify(images), story.id, JSON.stringify(story)),
      ]);
      return Boolean(insert.meta.changes);
    },
    async submit(story, previousVersion, user) {
      const { meta } = await db.prepare(`UPDATE stories SET data = ?, version = ?
        WHERE id = ? AND version = ? AND EXISTS (
          SELECT 1 FROM (${activeTokens}) g WHERE g.id = ? AND g.user_id = ?
          AND (g.role IN ('editorial-editor', 'superuser') OR g.user_id = json_extract(stories.data, '$.owner'))
        )`).bind(JSON.stringify(story), story.version, story.id, previousVersion, user.credentialId, user.userId).run();
      return Boolean(meta.changes);
    },
  };
}
