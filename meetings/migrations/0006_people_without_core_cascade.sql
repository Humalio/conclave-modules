-- Meetings keeps its rows when core removes an account: the tables that named an account rebuild without a
-- foreign key to admin_users, so no core cascade deletes or blanks them. Every row is copied. These tables are
-- children only (nothing references them), so a rebuild inside the module's transaction fires no other cascade.
-- Accounts are read through the People interface; a missing one shows as a former participant.
-- meetings.created_by keeps its key: meetings is the parent of these tables, and it only blanks who made a meeting.

CREATE TABLE meeting_people_new (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY(meeting_id,user_id)
);
INSERT INTO meeting_people_new (meeting_id,user_id) SELECT meeting_id,user_id FROM meeting_people;
DROP TABLE meeting_people;
ALTER TABLE meeting_people_new RENAME TO meeting_people;

CREATE TABLE meeting_connections_new (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  item_a TEXT NOT NULL,
  item_b TEXT NOT NULL,
  relation TEXT NOT NULL CHECK(relation IN ('overlap','complement','tension')),
  direction TEXT CHECK(direction IN ('a_to_b','b_to_a')),
  sentence TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'suggested' CHECK(state IN ('suggested','confirmed','dismissed')),
  reviewed_by TEXT,
  reviewed_at INTEGER,
  comparison TEXT CHECK (comparison IS NULL OR json_valid(comparison)),
  UNIQUE(meeting_id,item_a,item_b),
  CHECK(item_a < item_b),
  CHECK((relation='complement')=(direction IS NOT NULL))
);
INSERT INTO meeting_connections_new (id,meeting_id,item_a,item_b,relation,direction,sentence,state,reviewed_by,reviewed_at,comparison)
  SELECT id,meeting_id,item_a,item_b,relation,direction,sentence,state,reviewed_by,reviewed_at,comparison FROM meeting_connections;
DROP TABLE meeting_connections;
ALTER TABLE meeting_connections_new RENAME TO meeting_connections;

CREATE TABLE meeting_steps_new (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  target_at INTEGER,
  state TEXT NOT NULL DEFAULT 'suggested' CHECK(state IN ('suggested','confirmed','dismissed')),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  milestone_key TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER
);
INSERT INTO meeting_steps_new (id,meeting_id,title,owner_id,target_at,state,task_id,milestone_key,reviewed_by,reviewed_at)
  SELECT id,meeting_id,title,owner_id,target_at,state,task_id,milestone_key,reviewed_by,reviewed_at FROM meeting_steps;
DROP TABLE meeting_steps;
ALTER TABLE meeting_steps_new RENAME TO meeting_steps;

CREATE TABLE meeting_shared_items_new (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('item','task')),
  item_id TEXT NOT NULL,
  shared_by TEXT NOT NULL,
  PRIMARY KEY(meeting_id,kind,item_id)
);
INSERT INTO meeting_shared_items_new (meeting_id,kind,item_id,shared_by) SELECT meeting_id,kind,item_id,shared_by FROM meeting_shared_items;
DROP TABLE meeting_shared_items;
ALTER TABLE meeting_shared_items_new RENAME TO meeting_shared_items;

CREATE TABLE meeting_messages_new (
  seq INTEGER PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  client_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO meeting_messages_new (seq,meeting_id,user_id,agent_id,client_id,body,created_at)
  SELECT seq,meeting_id,user_id,agent_id,client_id,body,created_at FROM meeting_messages;
DROP TABLE meeting_messages;
ALTER TABLE meeting_messages_new RENAME TO meeting_messages;
CREATE UNIQUE INDEX meeting_message_clients ON meeting_messages(meeting_id, COALESCE(user_id,agent_id),client_id);
CREATE INDEX meeting_chat_history ON meeting_messages(meeting_id,seq);
