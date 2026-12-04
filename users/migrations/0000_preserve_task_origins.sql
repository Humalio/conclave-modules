-- Core may already have parked task origins when this module's 0002 runs
-- for the first time. Adopt them before 0002 clears the module's parking.
-- Leave earlier migrations intact for hubs that have already recorded them.
CREATE TABLE IF NOT EXISTS user_task_origins (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES admin_users(id)
);

INSERT INTO user_task_origins(task_id, user_id)
SELECT p.row_key, p.value
FROM module_parking p JOIN tasks t ON t.id=p.row_key JOIN admin_users u ON u.id=p.value
WHERE p.module='users' AND p.table_name='tasks' AND p.column_name='origin_owner_id'
  AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE module='users' AND version=2)
ON CONFLICT(task_id) DO NOTHING;

DELETE FROM module_parking
WHERE module='users' AND table_name='tasks' AND column_name='origin_owner_id'
  AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE module='users' AND version=2)
  AND EXISTS (SELECT 1 FROM user_task_origins o WHERE o.task_id=row_key AND o.user_id=value);
