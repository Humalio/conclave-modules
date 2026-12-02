import { CEILING_ACTIONS, type RouteKit, type AdminDeps, recheckAdmin, normFolder, KeyError } from '../modules/api.js';
import { Approvals } from './approvals.js';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { registerUsersApi, type Users } from './accounts.js';
import { ProjectInvites, registerProjectInviteApi } from './projectInvite.js';
import { SwitchEffects } from './switchEffects.js';
import { registerInviteRoutes } from './invites.js';
import { registerMemberBoard } from './memberBoard.js';

export function registerPeopleRoutes({ api, d: deps, actor }: RouteKit, users: Users): void {
  const d: AdminDeps = deps;
  const { db, audit, loginLimit, config } = d;
  registerMemberBoard(api, { db, keys: d.keys, teams: d.teams, attachments: d.taskAttachments });
  registerInviteRoutes(api, { keys: d.keys, onboarding: d.onboarding, files: d.clientFiles, config, connector: d.connector, relays: d.relays, hubCertificate: d.hubCertificate, releases: d.releaseCache ?? null }, actor);
  const body = <T extends z.ZodType>(schema: T, req: FastifyRequest): z.infer<T> => schema.parse(req.body ?? {});
  // ───── users ─────
  const switchFx = new SwitchEffects(db, d.teams);
  // The workspace teams an Independent grant would wall that are not walled yet, per project.
  const toWall = (grants: { project_id: string; collab?: string; contribute?: { teams?: string[] } }[]) => {
    const wanted = new Map<string, Set<string>>();
    for (const g of grants) if (g.collab === 'independent') for (const t of g.contribute?.teams ?? []) (wanted.get(g.project_id) ?? wanted.set(g.project_id, new Set()).get(g.project_id)!).add(t);
    return wanted;
  };
  // Taking someone's two-factor away is proven like a destructive act: the admin's password, and code when enrolled.
  api.post('/api/users/:id/reset-totp', async (req) => {
    const b = body(z.object({ password: z.string(), totp: z.string().optional() }).strict(), req), id = (req.params as { id: string }).id;
    users.checkTotpReset(id, actor(req)); // a refused act costs no password check
    await recheckAdmin({ db, audit, loginLimit, users }, req, b.password, b.totp);
    return users.resetTotp(id, actor(req));
  });
  registerUsersApi(api, users, actor, d.ownerScope, db, (userId, grants, a, before, after, sw) => {
    // His own vault folder carries a hub mark naming him as owner while he is Independent (ADR-016); leaving the preset lifts the mark.
    db.prepare('DELETE FROM user_folder_owners WHERE user_id=?').run(userId);
    for (const g of grants) if (g.collab === 'independent') for (const f of g.vault_folders ?? []) {
      db.prepare('INSERT INTO vault_folder_flags(path,restricted,set_by,set_at) VALUES (?,0,NULL,?) ON CONFLICT(path) DO NOTHING').run(normFolder(f), Date.now());
      db.prepare('INSERT INTO user_folder_owners(path,user_id) VALUES (?,?) ON CONFLICT(path) DO UPDATE SET user_id=excluded.user_id').run(normFolder(f), userId);
    }
    // An Independent person's workspace is walled (ADR-016): saving his grant walls it, audited like any wall change.
    // The operator's choice of project-level items to move into the other part runs in the same transaction (docs/blueprint.md section 3.1).
    const wanted = toWall(grants);
    if (Array.isArray(sw.move) && wanted.size > 1) throw new KeyError('invalid_argument', 'Name the items to move for one project at a time.');
    for (const [pid, ts] of wanted) { const have = d.blueprint.wallsOf(pid); if ([...ts].some((t) => !have.includes(t))) d.blueprint.setWalls(pid, [...have, ...ts], { kind: 'operator', id: a.id }, { into: sw.into, move: sw.move }); }
    // A draft team that this save makes an Independent person's workspace starts with it (docs/multi-user.md §1.2b), so
    // their agents write there with no further step. A paused or ended team stays as it is, and so does a workspace they had.
    for (const g of after) {
      if (g.collab !== 'independent') continue;
      const had = before.find((x) => x.project_id === g.project_id && x.collab === 'independent')?.contribute.teams ?? [];
      for (const t of g.contribute.teams) if (!had.includes(t) && d.teams.team(t)?.status === 'draft') d.teams.start(t, a);
    }
    // What the old label allowed stops with the save: his agents leave the teams they lose and their open tasks move (the requests and the seat are handled by the save itself).
    const stops = switchFx.stops(userId, before, after);
    if (stops.length) {
      const done = switchFx.apply(stops, a);
      audit.event(a, 'user.switch_stopped', { kind: 'user', id: userId }, { projects: stops.map((x) => ({ project: x.project_id, proposals: x.proposals.length, deciders: x.decider_of.map((t) => t.id), agents: x.agents.map((g) => ({ agent: g.agent_id, team: g.team_id, tasks: g.tasks.length, reviews: g.reviews.length })) })), moved: done.moved, failed: done.failed });
    }
  }, (userId, rows, sw) => {
    // The full switch preview (docs/multi-user.md section 1.2b): what would move, be pinned, stay frozen or placed by hand, and what stops. Saved nowhere.
    const wanted = toWall(rows as unknown as { project_id: string; collab?: string; contribute?: { teams?: string[] } }[]);
    const stops = switchFx.stops(userId, users.grants(userId), rows);
    const ids = new Set([...wanted.keys(), ...stops.map((x) => x.project_id)]);
    return [...ids].map((pid) => {
      const have = d.blueprint.wallsOf(pid), ts = wanted.get(pid);
      const plan = ts && [...ts].some((t) => !have.includes(t)) ? d.blueprint.wallPlan(pid, { teams: [...have, ...ts], into: sw.into }) : null;
      return { project_id: pid, plan, stops: stops.find((x) => x.project_id === pid) ?? null };
    });
  });

  registerProjectInviteApi(api, new ProjectInvites({ db, audit, users, teams: d.teams, blueprint: d.blueprint, onboarding: d.onboarding, hubUrl: config.publicUrl }), actor);
  const idOf = (req: FastifyRequest) => (req.params as { id: string }).id;
  // The team's deciders and their limits (approvals.ts): this module made the hub's approvals, so they are its own.
  const deciders = d.approvals as Approvals;
  api.get('/api/teams/:id/deciders', async (req) => deciders.view(idOf(req)));
  api.put('/api/teams/:id/deciders', async (req) => {
    const b = z.object({
      user_ids: z.array(z.string().max(100)).max(50),
      ceiling: z.object({ actions: z.array(z.enum(CEILING_ACTIONS as [string, ...string[]])).min(1).max(20).optional(), folders: z.array(z.string().max(1024)).min(1).max(50).nullable().optional(), max_hours: z.number().int().optional() }).nullable().optional(),
    }).parse(req.body ?? {});
    return deciders.setDeciders(idOf(req), b.user_ids, b.ceiling, actor(req));
  });


}
