-- Install account collaboration tables. Existing hubs already have these tables and indexes.

CREATE TABLE IF NOT EXISTS user_setup_links (
  token_hash   TEXT PRIMARY KEY,                       -- sha256 hex of the token
  user_id      TEXT NOT NULL REFERENCES admin_users(id),
  created_by   TEXT REFERENCES admin_users(id),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,                       -- created_at + 72 h
  used_at      INTEGER,
  revoked_at   INTEGER,                                -- a newer link replaced it
  totp_secret  TEXT                                    -- pending secret shown on the setup page when TOTP is required
);

CREATE INDEX IF NOT EXISTS user_setup_links_user ON user_setup_links(user_id);

CREATE TABLE IF NOT EXISTS user_project_grants (
  user_id       TEXT NOT NULL REFERENCES admin_users(id),
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  components    TEXT NOT NULL DEFAULT '["blueprint"]' CHECK (json_valid(components)),
  vault_folders TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(vault_folders)),
  may_export    INTEGER NOT NULL DEFAULT 0 CHECK (may_export IN (0,1)),
  granted_by    TEXT REFERENCES admin_users(id),
  granted_at    INTEGER NOT NULL, delegation TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(delegation)), collab TEXT NOT NULL DEFAULT 'viewer' CHECK (collab IN ('viewer','teammate','independent')), collab_role TEXT CHECK (collab_role IN ('contributor','decider')), collab_tuned INTEGER NOT NULL DEFAULT 0, contribute TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(contribute)),
  PRIMARY KEY (user_id, project_id)
);

CREATE TABLE IF NOT EXISTS user_folder_grants (
  user_id     TEXT NOT NULL REFERENCES admin_users(id),
  path        TEXT NOT NULL,
  mode        TEXT NOT NULL DEFAULT 'read' CHECK (mode IN ('read','contribute')),
  may_export  INTEGER NOT NULL DEFAULT 0 CHECK (may_export IN (0,1)),
  delegation  TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(delegation)),
  granted_by  TEXT REFERENCES admin_users(id),
  granted_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, path)
);

CREATE TABLE IF NOT EXISTS team_deciders (
  team_id   TEXT NOT NULL REFERENCES teams(id),
  user_id   TEXT NOT NULL REFERENCES admin_users(id),
  added_by  TEXT REFERENCES admin_users(id),
  added_at  INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS onboarding_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  role TEXT NOT NULL,
  team_role TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES admin_users(id),
  folders TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(folders)),
  template_id TEXT,
  bound INTEGER NOT NULL DEFAULT 1 CHECK (bound IN (0,1)),
  relay_id TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','redeemed','revoked','expired')),
  machine_id TEXT REFERENCES machines(id),
  code_opened_at INTEGER,
  request_id TEXT,
  agent_id TEXT,
  redeemed_at INTEGER,
  ended_at INTEGER,
  ended_by TEXT
);

CREATE INDEX IF NOT EXISTS onboarding_invites_machine ON onboarding_invites(machine_id);

CREATE INDEX IF NOT EXISTS onboarding_invites_owner ON onboarding_invites(owner_user_id, status);

CREATE TABLE IF NOT EXISTS user_team_text (
  user_id   TEXT NOT NULL,
  team_id   TEXT NOT NULL,
  set_by    TEXT,
  set_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, team_id)
);

CREATE TABLE IF NOT EXISTS bp_member_writes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  project_id  TEXT NOT NULL,
  at          INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS bp_member_writes_user ON bp_member_writes(user_id, at);
