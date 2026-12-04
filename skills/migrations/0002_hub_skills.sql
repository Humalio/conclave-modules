-- Keep all versions, files and assignments while making project ownership optional.

CREATE TABLE skills_next (
  id                TEXT PRIMARY KEY,                 -- skl_…
  project_id        TEXT REFERENCES projects(id),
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

CREATE TABLE skill_versions_next (
  skill_id        TEXT NOT NULL REFERENCES skills_next(id),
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

CREATE TABLE skill_files_next (
  skill_id  TEXT NOT NULL,
  version   INTEGER NOT NULL,
  path      TEXT NOT NULL,
  blob_hash TEXT NOT NULL,
  size      INTEGER NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('markdown','text','image')),
  PRIMARY KEY (skill_id, version, path),
  FOREIGN KEY (skill_id, version) REFERENCES skill_versions_next(skill_id, version)
);

CREATE TABLE skill_assignments_next (
  skill_id      TEXT NOT NULL REFERENCES skills_next(id),
  scope         TEXT NOT NULL CHECK (scope IN ('all','team','agent')),
  target_id     TEXT NOT NULL DEFAULT '',
  created_by_id TEXT,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (skill_id, scope, target_id)
);

INSERT INTO skills_next SELECT * FROM skills;

INSERT INTO skill_versions_next SELECT * FROM skill_versions;

INSERT INTO skill_files_next SELECT * FROM skill_files;

INSERT INTO skill_assignments_next SELECT * FROM skill_assignments;

DROP TABLE skill_assignments;

DROP TABLE skill_files;

DROP TABLE skill_versions;

DROP TABLE skills;

ALTER TABLE skills_next RENAME TO skills;

ALTER TABLE skill_versions_next RENAME TO skill_versions;

ALTER TABLE skill_files_next RENAME TO skill_files;

ALTER TABLE skill_assignments_next RENAME TO skill_assignments;

CREATE UNIQUE INDEX skills_project_name ON skills(project_id, name) WHERE status = 'active';

CREATE UNIQUE INDEX skills_hub_name ON skills(name) WHERE status = 'active' AND project_id IS NULL;

CREATE INDEX skill_files_blob ON skill_files(blob_hash);

