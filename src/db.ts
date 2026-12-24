import { DatabaseSync } from 'node:sqlite';

// Append-only: PRAGMA user_version counts how many steps have run. Never edit a shipped step, add a new one.
export const MIGRATIONS: string[] = [
  `
CREATE TABLE users (
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
CREATE TABLE invites (token TEXT PRIMARY KEY, used_by INTEGER);
CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
-- original_id and pulled_version_id have no foreign key: deleting an Original must not touch its Forks
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, category_id INTEGER,
  original_id INTEGER, original_deleted INTEGER NOT NULL DEFAULT 0, pulled_version_id INTEGER,
  cover TEXT, cover_at INTEGER, source TEXT);
CREATE TABLE branches (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name TEXT NOT NULL, base_version_id INTEGER NOT NULL, merged INTEGER NOT NULL DEFAULT 0);
-- branch_id NULL means the Main line; parent2 is set on Merge and Pull Versions
CREATE TABLE versions (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  parent1 INTEGER, parent2 INTEGER, author_id INTEGER NOT NULL, note TEXT NOT NULL,
  created_at TEXT NOT NULL, content TEXT NOT NULL);
CREATE TABLE contributors (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, user_id));
CREATE TABLE tags (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE, tag TEXT NOT NULL,
  PRIMARY KEY (recipe_id, tag));
CREATE TABLE favourites (
  user_id INTEGER NOT NULL, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, recipe_id));
-- Cook log entries sit outside history: adding one saves no Version
CREATE TABLE cook_log (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  version_id INTEGER NOT NULL REFERENCES versions(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  date TEXT NOT NULL, note TEXT NOT NULL);
-- Shopping list: an addition remembers what it put on each line, so removing a Recipe takes exactly that back
CREATE TABLE shop_adds (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  version_id INTEGER NOT NULL REFERENCES versions(id) ON DELETE CASCADE, servings REAL NOT NULL);
CREATE TABLE shop_lines (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, key TEXT NOT NULL, item TEXT NOT NULL, unit TEXT, text TEXT,
  extra INTEGER NOT NULL DEFAULT 0, ticked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE shop_contribs (
  add_id INTEGER NOT NULL REFERENCES shop_adds(id) ON DELETE CASCADE,
  line_id INTEGER NOT NULL REFERENCES shop_lines(id) ON DELETE CASCADE, qty REAL NOT NULL);
`,
  // Settings: per-Cook theme and optional unique email
  `
ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'system';
ALTER TABLE users ADD COLUMN email TEXT;
CREATE UNIQUE INDEX users_email ON users(email) WHERE email IS NOT NULL;
`,
  // Server-wide settings (key/value)
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // OIDC: password becomes optional (SQLite can't drop NOT NULL, so rebuild users; nothing references it by foreign key).
  // One linked provider account per Cook. Account details only: no provider tokens are ever stored.
  `
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT, role TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
  theme TEXT NOT NULL DEFAULT 'system', email TEXT);
INSERT INTO users_new SELECT id, name, password, role, removed, theme, email FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE UNIQUE INDEX users_email ON users(email) WHERE email IS NOT NULL;
CREATE TABLE oidc_identities (
  user_id INTEGER PRIMARY KEY REFERENCES users(id), issuer TEXT NOT NULL, subject TEXT NOT NULL, match_value TEXT NOT NULL,
  email TEXT, name TEXT, groups TEXT NOT NULL, last_login TEXT NOT NULL, UNIQUE (issuer, match_value));
`,
  // Account recovery: one reset link per Cook (a new one replaces the old); only the sha256 of the token is stored
  `CREATE TABLE reset_tokens (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);`,
  // v3 hardening: sessions become signed cookies (everyone signs in again once), names are trimmed and unique ignoring case,
  // invites are stored hashed and expire (unused old ones can't be hashed in SQL, so they are dropped), and the activity log.
  `
DROP TABLE sessions;
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
UPDATE users SET name = trim(name);
CREATE UNIQUE INDEX users_name_ci ON users(lower(name));
DROP TABLE invites;
CREATE TABLE invites (token_hash TEXT PRIMARY KEY, used_by INTEGER, expires_at INTEGER NOT NULL);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id INTEGER, kind TEXT NOT NULL, target_id INTEGER, ip TEXT, detail TEXT);
`,
  // v3 API tokens: only the sha256 is stored; session_version at creation lets "sign out everywhere" and a new password end them
  `CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, session_version INTEGER NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_used_at TEXT, uses INTEGER NOT NULL DEFAULT 0);`,
  // v3 passkeys: id is the credential id (base64url). One device code per Cook (a newer one replaces it); only its sha256 is stored.
  `
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, public_key BLOB NOT NULL,
  counter INTEGER NOT NULL, transports TEXT, name TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
CREATE INDEX passkeys_user ON passkeys(user_id);
CREATE TABLE device_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);
`,
  // Share links: null means the Recipe has none
  `
ALTER TABLE recipes ADD COLUMN share_token TEXT;
CREATE UNIQUE INDEX recipes_share ON recipes(share_token) WHERE share_token IS NOT NULL;
`,
];
const CI_NAMES = 5; // index of the step that makes names unique ignoring case

// Runs `fn` as one all-or-nothing write. Keep it synchronous: another request must never run inside the transaction.
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function openDb(path: string) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec('PRAGMA foreign_keys = ON'); // per connection, and a no-op inside a transaction
  const done = (db.prepare('PRAGMA user_version').get() as any).user_version as number;
  if (done === 0 && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get())
    throw new Error(`${path} was made before migrations existed and cannot be upgraded: move the old data folder aside and start fresh`);
  if (done > MIGRATIONS.length) throw new Error(`${path} is from a newer version of the app (schema ${done}, this app knows ${MIGRATIONS.length})`);
  if (done > 0 && done <= CI_NAMES) {
    const clash = db.prepare('SELECT lower(trim(name)) n FROM users GROUP BY n HAVING COUNT(*) > 1').all() as any[];
    if (clash.length) throw new Error(`these Cook names clash when capitals and spaces are ignored: ${clash.map((c) => c.n).join(', ')}. Rename one of each pair, then start again`);
  }
  if (done < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      for (let i = done; i < MIGRATIONS.length; i++) db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}
