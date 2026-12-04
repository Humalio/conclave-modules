-- Current schema. Existing tables, indexes and triggers are adopted in place.
CREATE TABLE IF NOT EXISTS skills (
  id                TEXT PRIMARY KEY,                 -- skl_…
  project_id        TEXT NOT NULL REFERENCES projects(id),
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  current_version   INTEGER,
  source_skill_id   TEXT,
  source_version    INTEGER,
  source_project_id TEXT,
  assign_version    INTEGER NOT NULL DEFAULT 0,
  created_by_kind   TEXT NOT NULL,
  created_by_id     TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS skills_project_name ON skills(project_id, name) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS skill_versions (
  skill_id        TEXT NOT NULL REFERENCES skills(id),
  version         INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','discarded')),
  origin          TEXT NOT NULL CHECK (origin IN ('upload','console','copy','suggestion')),
  package_hash    TEXT NOT NULL,
  file_count      INTEGER NOT NULL,
  total_bytes     INTEGER NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  note            TEXT,
  suggestion_id   TEXT,
  created_by_kind TEXT NOT NULL,
  created_by_id   TEXT,
  created_at      INTEGER NOT NULL,
  approved_by_id  TEXT,
  approved_at     INTEGER,
  PRIMARY KEY (skill_id, version)
);

CREATE TABLE IF NOT EXISTS skill_files (
  skill_id  TEXT NOT NULL,
  version   INTEGER NOT NULL,
  path      TEXT NOT NULL,
  blob_hash TEXT NOT NULL,
  size      INTEGER NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('markdown','text','image')),
  PRIMARY KEY (skill_id, version, path),
  FOREIGN KEY (skill_id, version) REFERENCES skill_versions(skill_id, version)
);

CREATE INDEX IF NOT EXISTS skill_files_blob ON skill_files(blob_hash);

CREATE TABLE IF NOT EXISTS skill_assignments (
  skill_id      TEXT NOT NULL REFERENCES skills(id),
  scope         TEXT NOT NULL CHECK (scope IN ('all','team','agent')),
  target_id     TEXT NOT NULL DEFAULT '',
  created_by_id TEXT,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (skill_id, scope, target_id)
);

CREATE TABLE IF NOT EXISTS skill_installs (
  machine_id  TEXT NOT NULL,
  agent_id    TEXT NOT NULL,
  skill_id    TEXT NOT NULL,
  version     INTEGER NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('installed','quarantined','removed','refused')),
  reason      TEXT,
  files       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  reported_at INTEGER NOT NULL,
  restore_at  INTEGER,
  PRIMARY KEY (machine_id, agent_id, skill_id)
);

CREATE TABLE IF NOT EXISTS skill_suggestions (
  id             TEXT PRIMARY KEY,                    -- sks_…
  project_id     TEXT NOT NULL REFERENCES projects(id),
  skill_id       TEXT,
  base_version   INTEGER,
  name           TEXT,
  agent_id       TEXT NOT NULL,
  task_id        TEXT,
  note           TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','declined','withdrawn')),
  package_hash   TEXT NOT NULL,
  decided_by_id  TEXT,
  decided_at     INTEGER,
  decision_note  TEXT,
  result_version INTEGER,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS skill_suggestions_open ON skill_suggestions(project_id, status);

CREATE TABLE IF NOT EXISTS skill_suggestion_files (
  suggestion_id TEXT NOT NULL REFERENCES skill_suggestions(id),
  path          TEXT NOT NULL,
  blob_hash     TEXT NOT NULL,
  size          INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('markdown','text','image')),
  PRIMARY KEY (suggestion_id, path)
);

CREATE INDEX IF NOT EXISTS skill_suggestion_files_blob ON skill_suggestion_files(blob_hash);
