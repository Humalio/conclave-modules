/**
 * Filtered and decider routes whose handlers filter or route for members (People.readyRoutes, core modules/people.ts):
 * the scoped reads of granted projects, the decider acts (each handler checks that the member is an active decider of
 * the item's team), the Blueprint and this module's task board. Every other filtered or decider route answers them 403.
 */
export const MEMBER_READY: ReadonlySet<string> = new Set([
  // Scoped reads: teams, tasks, decisions, the feed, conversations, the vault, graph entities and topology of granted projects
  'GET /api/projects/pins', 'PUT /api/projects/pins',
  'GET /api/agents', 'GET /api/teams', 'GET /api/teams/pins', 'PUT /api/teams/pins', 'GET /api/teams/:id', 'GET /api/teams/:id/status', 'GET /api/teams/:id/tasks', 'GET /api/teams/:id/tasks/:taskId', 'GET /api/teams/:id/tasks/:taskId/questions',
  'GET /api/decisions', 'GET /api/decisions/:id', 'GET /api/decisions/:id/design', 'GET /api/decisions/:id/mockup/:n', 'GET /api/decisions/counts', 'GET /api/work/recent',
  'GET /api/conversations', 'GET /api/conversations/:roomId/messages', 'GET /api/messages/search', 'GET /api/conversations/:roomId/export',
  'GET /api/vault/tree', 'GET /api/vault/activity', 'GET /api/vault/preview', 'GET /api/vault/revisions/:fileId', 'GET /api/vault/diff', 'GET /api/vault/media', 'POST /api/vault/links',
  // A note created or edited in a folder granted with Contribute (§1.5, docs/vault.md "People writing in the vault"):
  // the handlers check the grant against the target, again at save. Uploads stay the operator's.
  'POST /api/vault/files', 'PUT /api/vault/files',
  'GET /api/graph/entities', 'GET /api/topology',
  // Decider acts: questions, task approvals and requests, and access requests of the teams the member decides for
  'POST /api/decisions/:id/answer', 'POST /api/decisions/:id/confirm', 'POST /api/decisions/:id/overturn', 'POST /api/decisions/:id/more-info', 'POST /api/decisions/:id/decline',
  'POST /api/teams/:id/start',
  'POST /api/teams/:id/tasks/:taskId/approve', 'POST /api/teams/:id/tasks/:taskId/unblock', 'POST /api/teams/:id/tasks/:taskId/review',
  'POST /api/teams/:id/tasks/:taskId/verdict',
  // The files of a task waiting for the decider's review, and their bytes: nothing else, and only while it waits
  'GET /api/teams/:id/tasks/:taskId/review-files', 'GET /api/tasks/:id/attachments/:role/file',
  'POST /api/teams/:id/tasks/:taskId/dismiss', 'POST /api/teams/:id/tasks/dismiss', 'POST /api/teams/:id/plan-request', 'POST /api/teams/:id/status-request',
  'GET /api/requests', 'POST /api/requests/:id/approve', 'POST /api/requests/:id/deny',
  // The Blueprint: read in granted projects; proposals and operator acts routed to deciders
  'GET /api/projects/:id/budget', 'PUT /api/projects/:id/budget',
  'POST /api/projects/:id/budget-handoffs/:handoff',
  'GET /api/projects', 'GET /api/projects/:id/blueprint', 'GET /api/projects/:id/browse', 'GET /api/projects/:id/items/:key', 'GET /api/projects/:id/items/:key/history', 'GET /api/projects/:id/meetings', 'GET /api/projects/:id/questions', 'GET /api/projects/:id/research', 'GET /api/projects/:id/rules', 'GET /api/projects/:id/rules/applied', 'GET /api/projects/:id/summary',
  'GET /api/projects/:id/overview', 'GET /api/projects/:id/export.md', 'GET /api/blueprint/attention', 'GET /api/blueprint/views', 'PUT /api/blueprint/views',
  // The task board, read only, where the operator shares it with members (memberBoard.ts)
  'GET /api/projects/:id/board', 'GET /api/projects/:id/board/:taskId',
  'GET /api/projects/:id/proposals', 'POST /api/proposals/:id/apply', 'POST /api/proposals/:id/reject', 'POST /api/proposals/:id/ask-fresh', 'POST /api/projects/:id/report-request', 'POST /api/projects/:id/ops',
  // A collaborator's own items and requests (§1.5)
  'POST /api/projects/:id/member-ops', 'POST /api/proposals/:id/withdraw', 'POST /api/projects/:id/accept-source',
]);
