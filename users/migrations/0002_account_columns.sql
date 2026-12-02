-- Account, ownership and board values the Users module keeps (core migration 0234 moved them out of the core tables).
-- Core parked each non-default value in module_parking under 'users'. This migration adopts each parked value whose
-- rows still exist, records in the audit log how many it could not adopt, and removes the module's parked rows.

CREATE TABLE IF NOT EXISTS user_accounts (
  user_id    TEXT PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','member')),
  external   INTEGER NOT NULL DEFAULT 0 CHECK (external IN (0,1)),
  org        TEXT,
  expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS user_agent_owners (
  agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  user_id  TEXT NOT NULL REFERENCES admin_users(id)
);
CREATE INDEX IF NOT EXISTS user_agent_owners_user ON user_agent_owners(user_id);

CREATE TABLE IF NOT EXISTS user_checkout_delegates (
  checkout_id TEXT PRIMARY KEY REFERENCES checkouts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES admin_users(id)
);
CREATE INDEX IF NOT EXISTS user_checkout_delegates_user ON user_checkout_delegates(user_id);

CREATE TABLE IF NOT EXISTS user_shared_boards (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_member_events (
  event_id INTEGER PRIMARY KEY REFERENCES audit_events(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_folder_owners (
  path    TEXT PRIMARY KEY REFERENCES vault_folder_flags(path) ON DELETE CASCADE,
  user_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_reader_owners (
  reader_id TEXT PRIMARY KEY REFERENCES vault_readers(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL
);

-- Adopt what was parked, where the row it belongs to (and the person it names) still exists.
INSERT INTO user_accounts(user_id, role, external, org, expires_at)
SELECT u.id,
  COALESCE((SELECT value FROM module_parking WHERE table_name='admin_users' AND row_key=u.id AND column_name='role'), 'admin'),
  COALESCE((SELECT value FROM module_parking WHERE table_name='admin_users' AND row_key=u.id AND column_name='external'), 0),
  (SELECT value FROM module_parking WHERE table_name='admin_users' AND row_key=u.id AND column_name='org'),
  (SELECT value FROM module_parking WHERE table_name='admin_users' AND row_key=u.id AND column_name='expires_at')
FROM admin_users u
WHERE EXISTS (SELECT 1 FROM module_parking p WHERE p.module='users' AND p.table_name='admin_users' AND p.row_key=u.id);

INSERT INTO user_agent_owners(agent_id, user_id)
SELECT p.row_key, p.value FROM module_parking p JOIN agents a ON a.id=p.row_key JOIN admin_users u ON u.id=p.value
WHERE p.module='users' AND p.table_name='agents' AND p.column_name='owner_user_id';

INSERT INTO user_checkout_delegates(checkout_id, user_id)
SELECT p.row_key, p.value FROM module_parking p JOIN checkouts c ON c.id=p.row_key JOIN admin_users u ON u.id=p.value
WHERE p.module='users' AND p.table_name='checkouts' AND p.column_name='delegate_user_id';

INSERT INTO user_shared_boards(project_id)
SELECT p.row_key FROM module_parking p JOIN projects r ON r.id=p.row_key
WHERE p.module='users' AND p.table_name='projects' AND p.column_name='member_board' AND p.value=1;

INSERT INTO user_member_events(event_id)
SELECT e.id FROM module_parking p JOIN audit_events e ON e.id=CAST(p.row_key AS INTEGER)
WHERE p.module='users' AND p.table_name='audit_events' AND p.column_name='actor_role' AND p.value='member';

INSERT INTO user_folder_owners(path, user_id)
SELECT p.row_key, p.value FROM module_parking p JOIN vault_folder_flags f ON f.path=p.row_key
WHERE p.module='users' AND p.table_name='vault_folder_flags' AND p.column_name='owner_user_id';

INSERT INTO user_reader_owners(reader_id, user_id)
SELECT p.row_key, p.value FROM module_parking p JOIN vault_readers v ON v.id=p.row_key
WHERE p.module='users' AND p.table_name='vault_readers' AND p.column_name='owner_user_id';

-- Remove what was adopted; what remains belonged to rows that are gone, and its count goes into the audit log.
DELETE FROM module_parking WHERE module='users' AND (
     (table_name='admin_users' AND row_key IN (SELECT user_id FROM user_accounts))
  OR (table_name='agents' AND EXISTS (SELECT 1 FROM user_agent_owners o WHERE o.agent_id=row_key AND o.user_id=value))
  OR (table_name='checkouts' AND EXISTS (SELECT 1 FROM user_checkout_delegates d WHERE d.checkout_id=row_key AND d.user_id=value))
  OR (table_name='projects' AND row_key IN (SELECT project_id FROM user_shared_boards))
  OR (table_name='audit_events' AND CAST(row_key AS INTEGER) IN (SELECT event_id FROM user_member_events))
  OR (table_name='vault_folder_flags' AND EXISTS (SELECT 1 FROM user_folder_owners o WHERE o.path=row_key AND o.user_id=value))
  OR (table_name='vault_readers' AND EXISTS (SELECT 1 FROM user_reader_owners o WHERE o.reader_id=row_key AND o.user_id=value)));

INSERT INTO audit_events(actor_kind, actor_id, action, target_kind, target_id, details, created_at)
SELECT 'system', NULL, 'module.parked_dropped', 'module', 'users', json_object('rows', COUNT(*)),
  CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM module_parking WHERE module='users' HAVING COUNT(*) > 0;

DELETE FROM module_parking WHERE module='users';
