import { fail } from '../editorial/http.mjs';

const directory = `SELECT s.user_id AS id, s.username, u.name, u.email,
  COALESCE(p.role, s.role) AS role, COALESCE(p.subscriber_access, s.subscriber_access) AS subscribers,
  COALESCE(p.revision, '') AS revision, p.suspended_at AS suspendedAt,
  EXISTS(SELECT 1 FROM account a WHERE a.userId = s.user_id AND a.providerId = 'credential') AS activated,
  m.outcome AS delivery, m.attempted_at AS lastEmailAt
  FROM staff s JOIN user u ON u.id = s.user_id
  LEFT JOIN staff_access p ON p.user_id = s.user_id
  LEFT JOIN staff_mail_status m ON m.user_id = s.user_id`;
const activeAdmin = `EXISTS (SELECT 1 FROM staff_access admin
  WHERE admin.user_id = ? AND admin.role = 'superuser' AND admin.suspended_at IS NULL)`;

function member(row) {
  if (!row) return null;
  const { suspendedAt, activated, subscribers, ...details } = row;
  return {
    ...details,
    subscribers: details.role === 'superuser' || (details.role === 'editorial-editor' && Boolean(subscribers)),
    status: suspendedAt ? 'suspended' : activated ? 'active' : 'invited',
  };
}

export function staffStorage(db) {
  const get = async id => member(await db.prepare(`${directory} WHERE s.user_id = ?`).bind(id).first());
  const audit = (id, actor, subject, action, at) => db.prepare(`INSERT INTO staff_activity
    (id, actor_id, subject_id, action, created_at)
    SELECT ?, user_id, ?, ?, ? FROM staff_access WHERE user_id = ? AND ${activeAdmin}
    AND EXISTS (SELECT 1 FROM staff_access target WHERE target.user_id = ? AND target.revision = ?)`)
    .bind(id, subject, action, at, actor, actor, subject, id);

  return {
    get,
    async list(search, after) {
      const { results } = await db.prepare(`${directory} WHERE s.username > ? AND
        (instr(lower(u.name), ?) > 0 OR instr(s.username, ?) > 0 OR instr(u.email, ?) > 0)
        ORDER BY s.username COLLATE NOCASE LIMIT 31`).bind(after, search, search, search).all();
      const members = results.slice(0, 30).map(member);
      return { members, cursor: results.length > 30 ? members.at(-1).username : null };
    },
    async activity() {
      const { results } = await db.prepare(`SELECT log.id, actor.name AS actor, subject.name AS subject,
        log.action, log.created_at AS createdAt FROM staff_activity log
        JOIN user actor ON actor.id = log.actor_id JOIN user subject ON subject.id = log.subject_id
        ORDER BY log.created_at DESC, log.id DESC LIMIT 20`).all();
      return results;
    },
    async create(input, actor, eventId, at) {
      try {
        const [created] = await db.batch([
          db.prepare(`INSERT INTO user (id, name, email, createdAt, updatedAt)
            SELECT ?, ?, ?, ?, ? WHERE ${activeAdmin}`)
            .bind(input.id, input.name, input.email, at, at, actor),
          db.prepare(`INSERT INTO staff (user_id, username, role, subscriber_access)
            SELECT id, ?, ?, ? FROM user WHERE id = ?`)
            .bind(input.username, input.role === 'superuser' ? 'editorial-editor' : input.role, Number(input.subscribers), input.id),
          db.prepare(`INSERT INTO staff_access (user_id, role, subscriber_access, revision)
            SELECT user_id, ?, ?, ? FROM staff WHERE user_id = ?`)
            .bind(input.role, Number(input.subscribers), eventId, input.id),
          audit(eventId, actor, input.id, 'invited', at),
        ]);
        if (!created.meta.changes) fail(403, 'A super user must invite staff.');
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(error.message)) fail(409, 'That email address or username is already in use.');
        throw error;
      }
      return get(input.id);
    },
    async update(input, actor, eventId, at) {
      const current = await get(input.id);
      if (!current) fail(404, 'Staff account not found.');
      if (current.id === actor) fail(409, 'Ask another super user to change your own access.');
      if (current.revision !== input.revision) fail(409, 'Access changed. Reopen this account and try again.');
      if (input.suspended === (current.status === 'suspended') && input.role === current.role && input.subscribers === current.subscribers) {
        return current;
      }
      const action = input.suspended === (current.status === 'suspended') ? 'access_changed'
        : input.suspended ? 'suspended' : 'restored';
      const changed = `EXISTS (SELECT 1 FROM staff_access changed
        WHERE changed.user_id = ? AND changed.revision = ?)`;
      const accessToggled = action === 'suspended' || action === 'restored';
      const [result] = await db.batch([
        db.prepare(`INSERT INTO staff_access (user_id, role, subscriber_access, suspended_at, revision)
          SELECT s.user_id, ?, ?, ?, ? FROM staff s LEFT JOIN staff_access prior ON prior.user_id = s.user_id
          WHERE s.user_id = ? AND s.user_id <> ? AND COALESCE(prior.revision, '') = ? AND ${activeAdmin}
          ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, subscriber_access = excluded.subscriber_access,
            suspended_at = excluded.suspended_at, revision = excluded.revision`)
          .bind(input.role, Number(input.subscribers), input.suspended ? at : null, eventId, input.id, actor, input.revision, actor),
        db.prepare(`DELETE FROM session WHERE userId = ? AND ? AND ${changed}`).bind(input.id, Number(accessToggled), input.id, eventId),
        db.prepare(`DELETE FROM verification WHERE value = ? AND ? AND ${changed}`).bind(input.id, Number(accessToggled), input.id, eventId),
        db.prepare(`DELETE FROM newsroom_agent_tokens WHERE user_id = ? AND ? AND ${changed}`)
          .bind(input.id, Number(accessToggled), input.id, eventId),
        audit(eventId, actor, input.id, action, at),
      ]);
      if (!result.meta.changes) fail(409, 'Access changed. Reopen this account and try again.');
      return get(input.id);
    },
    async resend(id, actor, eventId, at) {
      const { meta } = await db.prepare(`INSERT INTO staff_activity (id, actor_id, subject_id, action, created_at)
        SELECT ?, ?, s.user_id, 'invitation_resent', ? FROM staff s
        LEFT JOIN staff_access p ON p.user_id = s.user_id
        WHERE s.user_id = ? AND p.suspended_at IS NULL AND ${activeAdmin}
        AND NOT EXISTS (SELECT 1 FROM account a WHERE a.userId = s.user_id AND a.providerId = 'credential')`)
        .bind(eventId, actor, at, id, actor).run();
      if (!meta.changes) fail(409, 'Only an account awaiting activation can receive another invitation.');
      return get(id);
    },
  };
}
