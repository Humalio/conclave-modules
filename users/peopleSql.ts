/**
 * Where the Users module keeps what core's tables no longer hold (core migration 0234, users migration 0002): an account's
 * role, external flag, organisation and expiry, agent owners, checkout delegates, shared task boards, members' audit rows,
 * owned vault folders, vault reader owners and the owner each task came from (core migration 0238, users migration 0003). Core reads them through People.sql and the People methods.
 */
import type { PeopleSql } from '../modules/api.js';

/** admin_users with the account facts, as one row source: `FROM ${ACCOUNTS} admin_users` or `JOIN ${ACCOUNTS} u`. */
export const ACCOUNTS = `(SELECT u.*, COALESCE(a.role, 'admin') AS role, COALESCE(a.external, 0) AS external, a.org AS org, a.expires_at AS expires_at
  FROM admin_users u LEFT JOIN user_accounts a ON a.user_id=u.id)`;

export const USERS_SQL: PeopleSql = Object.freeze({
  role: (id: string) => `COALESCE((SELECT role FROM user_accounts WHERE user_id=${id}), 'admin')`,
  external: (id: string) => `COALESCE((SELECT external FROM user_accounts WHERE user_id=${id}), 0)`,
  expiresAt: (id: string) => `(SELECT expires_at FROM user_accounts WHERE user_id=${id})`,
  agentOwner: (id: string) => `(SELECT user_id FROM user_agent_owners WHERE agent_id=${id})`,
  checkoutDelegate: (id: string) => `(SELECT user_id FROM user_checkout_delegates WHERE checkout_id=${id})`,
  taskOrigin: (id: string) => `(SELECT user_id FROM user_task_origins WHERE task_id=${id})`,
  boardShared: (id: string) => `EXISTS (SELECT 1 FROM user_shared_boards WHERE project_id=${id})`,
  readerOwner: (id: string) => `(SELECT user_id FROM user_reader_owners WHERE reader_id=${id})`,
  memberEvent: (alias: string) => `EXISTS (SELECT 1 FROM user_member_events WHERE event_id=${alias}.id)`,
});
