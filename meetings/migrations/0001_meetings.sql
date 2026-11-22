CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL UNIQUE,
  meeting_at INTEGER NOT NULL,
  lookback_days INTEGER NOT NULL CHECK(lookback_days BETWEEN 1 AND 365),
  coordinator_id TEXT NOT NULL REFERENCES agents(id),
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','held')),
  created_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS meetings_project_date ON meetings(project_id, meeting_at DESC, id);
CREATE TABLE IF NOT EXISTS meeting_people (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  PRIMARY KEY(meeting_id,user_id)
);
CREATE TABLE IF NOT EXISTS meeting_connections (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  item_a TEXT NOT NULL,
  item_b TEXT NOT NULL,
  relation TEXT NOT NULL CHECK(relation IN ('overlap','complement','tension')),
  direction TEXT CHECK(direction IN ('a_to_b','b_to_a')),
  sentence TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'suggested' CHECK(state IN ('suggested','confirmed','dismissed')),
  reviewed_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  reviewed_at INTEGER,
  UNIQUE(meeting_id,item_a,item_b),
  CHECK(item_a < item_b),
  CHECK((relation='complement')=(direction IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS meeting_steps (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  target_at INTEGER,
  state TEXT NOT NULL DEFAULT 'suggested' CHECK(state IN ('suggested','confirmed','dismissed')),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  milestone_key TEXT,
  reviewed_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  reviewed_at INTEGER
);
CREATE TABLE IF NOT EXISTS meeting_shared_items (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('item','task')),
  item_id TEXT NOT NULL,
  shared_by TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  PRIMARY KEY(meeting_id,kind,item_id)
);
CREATE TABLE IF NOT EXISTS meeting_messages (
  seq INTEGER PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  client_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS meeting_message_clients ON meeting_messages(meeting_id, COALESCE(user_id,agent_id),client_id);
CREATE INDEX IF NOT EXISTS meeting_chat_history ON meeting_messages(meeting_id,seq);
