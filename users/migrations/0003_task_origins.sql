-- The owner a task came from (core migration 0238 moved it out of the tasks table): the person whose agent wrote the
-- task's text. Core parked each owner that was set in module_parking under 'users'. This migration adopts each one whose
-- task and person still exist, records in the audit log how many it could not adopt, and removes those parked rows.
-- Migration 0002 removes every value parked under 'users', so a hub that takes core 0238 and this module's 0002 in one
-- upgrade loses its task owners to it, with their count in the audit log. Update such a hub to a release with 0002 first.

CREATE TABLE IF NOT EXISTS user_task_origins (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES admin_users(id)
);
CREATE INDEX IF NOT EXISTS user_task_origins_user ON user_task_origins(user_id);

INSERT INTO user_task_origins(task_id, user_id)
SELECT p.row_key, p.value FROM module_parking p JOIN tasks t ON t.id=p.row_key JOIN admin_users u ON u.id=p.value
WHERE p.module='users' AND p.table_name='tasks' AND p.column_name='origin_owner_id';

DELETE FROM module_parking WHERE module='users' AND table_name='tasks' AND column_name='origin_owner_id'
  AND EXISTS (SELECT 1 FROM user_task_origins o WHERE o.task_id=row_key AND o.user_id=value);

INSERT INTO audit_events(actor_kind, actor_id, action, target_kind, target_id, details, created_at)
SELECT 'system', NULL, 'module.parked_dropped', 'module', 'users', json_object('rows', COUNT(*)),
  CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM module_parking WHERE module='users' AND table_name='tasks' AND column_name='origin_owner_id' HAVING COUNT(*) > 0;

DELETE FROM module_parking WHERE module='users' AND table_name='tasks' AND column_name='origin_owner_id';
