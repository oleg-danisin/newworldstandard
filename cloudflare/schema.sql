CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media_chunks (
  id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (id, part)
);

CREATE TABLE IF NOT EXISTS subscribers (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS request_limits (
  key TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS request_limits_expires ON request_limits (expires);

CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL
);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt DATE,
  refreshTokenExpiresAt DATE,
  scope TEXT,
  password TEXT,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL,
  UNIQUE (providerId, accountId)
);

CREATE INDEX IF NOT EXISTS account_user ON account (userId);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  expiresAt DATE NOT NULL,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS session_user ON session (userId);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expiresAt DATE NOT NULL,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_identifier ON verification (identifier);

CREATE TABLE IF NOT EXISTS staff (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('editorial-editor', 'editorial-writer')),
  subscriber_access INTEGER NOT NULL DEFAULT 0 CHECK (subscriber_access IN (0, 1))
);

CREATE TABLE IF NOT EXISTS staff_mail_status (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  attempted_at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  provider_status INTEGER,
  provider_code INTEGER
);

CREATE TABLE IF NOT EXISTS staff_access (
  user_id TEXT PRIMARY KEY REFERENCES staff(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('superuser', 'editorial-editor', 'editorial-writer')),
  subscriber_access INTEGER NOT NULL CHECK (subscriber_access IN (0, 1)),
  suspended_at TEXT,
  revision TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS staff_activity (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES user(id),
  subject_id TEXT NOT NULL REFERENCES user(id),
  action TEXT NOT NULL CHECK (action IN ('invited', 'invitation_resent', 'access_changed', 'suspended', 'restored')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS staff_activity_recent ON staff_activity (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS newsroom_agent_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES staff(user_id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS newsroom_agent_tokens_owner ON newsroom_agent_tokens (user_id, expires_at);

CREATE TABLE IF NOT EXISTS newsroom_import_images (
  asset_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
  story_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS newsroom_import_images_story ON newsroom_import_images (story_id);
CREATE INDEX IF NOT EXISTS newsroom_import_images_expiry ON newsroom_import_images (expires_at);
