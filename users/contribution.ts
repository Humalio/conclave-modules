import type { Contributes, CardState } from '../modules/api.js';
import { ACCOUNTS } from './peopleSql.js';

const grants = (table: string): CardState => ({ need: true, queries: (p) => [
  [`SELECT id, role, status, external, expires_at FROM ${ACCOUNTS} admin_users WHERE id=?`, p['id']!],
  [`SELECT * FROM ${table} WHERE user_id=? ORDER BY 1, 2`, p['id']!],
] });

export const accountContributions: Contributes = {
  // Every audit action this module records, with its category (core's audit/categories.ts). A change to a person's account
  // is a security event, as it was under the old name rule.
  auditEvents: {
    'user.create': ['accounts', 'security'], 'user.update': ['accounts', 'security'], 'user.disable': ['accounts', 'security'],
    'user.enable': ['accounts', 'security'], 'user.expired': ['accounts', 'security'], 'user.password_reset': ['accounts', 'security'],
    'user.grant_set': ['accounts', 'security'], 'user.folder_grant_set': ['accounts', 'security'],
    'user.switch_stopped': ['accounts', 'security'], 'user.team_text': ['accounts', 'security'],
    'onboarding.invite_created': 'accounts', 'onboarding.invite_code_opened': 'accounts', 'onboarding.invite_redeemed': 'accounts',
    'onboarding.invite_refused': 'accounts', 'onboarding.invite_revoked': 'accounts',
    'onboarding.project_invite_created': 'accounts', 'onboarding.project_invite_withdrawn': 'accounts',
    'team.deciders_set': 'agents', 'decision.escalated': 'work', 'decision.routed': 'work', 'blueprint.member_board': 'work',
  },
  assistantThings: [{ kind: 'user', prefix: '/api/users/:id' }],
  assistantCardStates: {
    'PUT /api/users/:id/folder-grants': grants('user_folder_grants'),
    'PUT /api/users/:id/grants': grants('user_project_grants'),
  },
  "adminScopes": {
    "GET /api/projects/:id/board": "filtered",
    "GET /api/projects/:id/board/:taskId": "filtered",
    "GET /api/vault/people": "admin",
    "GET /api/me/invites": "self",
    "POST /api/me/invites/:id/code": "self",
    "GET /api/invites": "admin",
    "POST /api/invites": "admin",
    "DELETE /api/invites/:id": "admin",
    "GET /api/projects/:id/invite-options": "admin",
    "GET /api/projects/:id/invites": "admin",
    "POST /api/projects/:id/invites": "admin",
    "POST /api/projects/:id/invites/:invite/withdraw": "admin",
    "GET /api/teams/:id/deciders": "admin",
    "PUT /api/teams/:id/deciders": "admin",
    "GET /api/users": "admin",
    "POST /api/users": "admin",
    "GET /api/users/:id": "admin",
    "PATCH /api/users/:id": "admin",
    "POST /api/users/:id/disable": "admin",
    "POST /api/users/:id/enable": "admin",
    "PUT /api/users/:id/team-text": "admin",
    "PUT /api/users/:id/grants": "admin",
    "GET /api/users/:id/folder-grants": "admin",
    "GET /api/users/:id/folder-marks": "admin",
    "PUT /api/users/:id/folder-grants": "admin",
    "POST /api/users/:id/folder-grants/preview": "admin",
    "POST /api/users/:id/grants/preview": "admin",
    "POST /api/users/:id/reset-password": "admin",
    "POST /api/users/:id/reset-totp": "admin"
  },
  "assistantTags": {
    "GET /api/vault/people": "read",
    "GET /api/invites": "read",
    "GET /api/projects/:id/board": "read",
    "GET /api/projects/:id/board/:taskId": "read",
    "GET /api/projects/:id/invite-options": "read",
    "GET /api/projects/:id/invites": "read",
    "GET /api/teams/:id/deciders": "read",
    "GET /api/users": "read",
    "GET /api/users/:id": "read",
    "GET /api/users/:id/folder-grants": "read",
    "GET /api/users/:id/folder-marks": "read",
    "POST /api/users/:id/folder-grants/preview": "read",
    "POST /api/users/:id/grants/preview": "read",
    "PUT /api/users/:id/folder-grants": "confirm",
    "PUT /api/users/:id/grants": "confirm",
    "POST /api/invites": "never",
    "DELETE /api/invites/:id": "never",
    "GET /api/me/invites": "never",
    "POST /api/me/invites/:id/code": "never",
    "PUT /api/teams/:id/deciders": "never",
    "POST /api/users": "never",
    "PATCH /api/users/:id": "never",
    "POST /api/projects/:id/invites": "never",
    "POST /api/projects/:id/invites/:invite/withdraw": "never",
    "POST /api/users/:id/disable": "never",
    "POST /api/users/:id/enable": "never",
    "POST /api/users/:id/reset-password": "never",
    "POST /api/users/:id/reset-totp": "never",
    "PUT /api/users/:id/team-text": "never"
  }
};
