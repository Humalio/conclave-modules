/**
 * Console users (docs/multi-user.md §1): admins and members, project grants, generated passwords, expiry and the 2FA
 * requirement. Team deciders (approvals.ts), collaborator invites (inviteLinks.ts) and members' scoped reads (memberScope.ts)
 * build on these tables.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type Db, tx, type Audit, type Actor, KeyError, reservedPrefixes, NEVER, type OwnerScope, hashPassword, newId, type ScopeOverride,
  type ProjectGrantRecord, type FolderGrantRecord, type ProjectPerson, COMPONENTS, contributeOf, normFolder,
  type Collab, type ApprovalsKit, type Component, type DelegationInput, type FolderGrantInput, type FolderGrantView, type FolderMode,
  type GrantInput, type GrantView, type SwitchChoice, type Takeover, type Person, type AccountFacts, type PeopleSql, OperatorPeople,
  type AgentLinksKit,
} from '../modules/api.js';
import { peopleAt, folderMarks } from './vaultPeople.js';
import { randomBytes } from 'node:crypto';
import { accountAgents } from './accountView.js';
import { loadAccountScope } from './accountScope.js';
import { InviteLinks } from './inviteLinks.js';
import { MEMBER_READY } from './readyRoutes.js';
import { ACCOUNTS, USERS_SQL } from './peopleSql.js';
import { Approvals } from './approvals.js';

/** A component that only makes sense with another one (§1.2). */
const NEEDS: Partial<Record<Component, Component>> = { graph: 'vault', topology: 'tasks' };
export const GENERATED_PASSWORD_LENGTH = 20;
/** Letters and digits without the look-alikes (0/O, 1/l/I): a generated password is read off a screen and typed. */
const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;

const err = (code: string, msg: string) => new KeyError(code, msg);
const within = (child: string, parent: string) => child.startsWith(parent);

/** A strong password the hub hands to the admin once (20 of 57 symbols, about 116 bits); never contains the username. */
export function generatePassword(username: string): string {
  for (;;) {
    let out = '';
    // 228 = 4 * 57: bytes at or above it are skipped, so every symbol is equally likely.
    while (out.length < GENERATED_PASSWORD_LENGTH) for (const b of randomBytes(32)) if (b < 228 && out.length < GENERATED_PASSWORD_LENGTH) out += PW_ALPHABET[b % 57];
    if (!out.toLowerCase().includes(username.toLowerCase())) return out;
  }
}
/** A person's role in the teams of a project (stored in user_project_grants.collab_role). */
export type CollabRole = 'contributor' | 'decider';

export class Users extends OperatorPeople {
  private made: Approvals | null = null;
  /** Team deciders (approvals.ts): made once, at the hub's start. */
  override approvals(kit: ApprovalsKit): Approvals { return this.made ??= new Approvals(this.db, this, kit); }
  private links: InviteLinks | null = null;
  /** Collaborator invites (inviteLinks.ts): made once, at the hub's start. */
  override agentLinks(kit: AgentLinksKit): InviteLinks { return this.links ??= new InviteLinks(this, kit); }
  /** Recorded with the name it has always had, so the audit log reads the same. */
  override readonly boardAudit: string = 'blueprint.member_board';
  override readonly personKind: string = 'collaborator';
  /** Core routes a member reaches; each handler filters or routes for them (readyRoutes.ts). */
  override readonly readyRoutes = MEMBER_READY;
  override readonly sql: PeopleSql = USERS_SQL;
  override row(id: string): Person | null {
    return (this.db.prepare(`SELECT * FROM ${ACCOUNTS} admin_users WHERE id=?`).get(id) as unknown as Person | undefined) ?? null;
  }
  /** An account with no facts row is an administrator core made (the first operator); an unknown id gets no rights. */
  override facts(id: string): AccountFacts {
    const f = this.db.prepare('SELECT role, external, org, expires_at FROM user_accounts WHERE user_id=?').get(id) as AccountFacts | undefined;
    if (f) return { role: f.role, external: f.external, org: f.org, expires_at: f.expires_at };
    return this.db.prepare('SELECT 1 x FROM admin_users WHERE id=?').get(id) ? { role: 'admin', external: 0, org: null, expires_at: null } : { role: 'member', external: 0, org: null, expires_at: null };
  }
  override agentOwner(agentId: string): string | null { return (this.db.prepare('SELECT user_id FROM user_agent_owners WHERE agent_id=?').get(agentId) as { user_id: string } | undefined)?.user_id ?? null; }
  override agentsOwnedBy(userId: string): string[] { return (this.db.prepare('SELECT agent_id FROM user_agent_owners WHERE user_id=? ORDER BY agent_id').all(userId) as { agent_id: string }[]).map((r) => r.agent_id); }
  override unownedAgents(): string[] { return (this.db.prepare('SELECT id FROM agents WHERE id NOT IN (SELECT agent_id FROM user_agent_owners)').all() as { id: string }[]).map((r) => r.id); }
  override setAgentOwner(agentId: string, userId: string | null): void {
    if (userId) this.db.prepare('INSERT INTO user_agent_owners(agent_id,user_id) VALUES (?,?) ON CONFLICT(agent_id) DO UPDATE SET user_id=excluded.user_id').run(agentId, userId);
    else this.db.prepare('DELETE FROM user_agent_owners WHERE agent_id=?').run(agentId);
  }
  override checkoutDelegate(checkoutId: string): string | null { return (this.db.prepare('SELECT user_id FROM user_checkout_delegates WHERE checkout_id=?').get(checkoutId) as { user_id: string } | undefined)?.user_id ?? null; }
  override setCheckoutDelegate(checkoutId: string, userId: string | null): void {
    if (userId) this.db.prepare('INSERT INTO user_checkout_delegates(checkout_id,user_id) VALUES (?,?) ON CONFLICT(checkout_id) DO UPDATE SET user_id=excluded.user_id').run(checkoutId, userId);
    else this.db.prepare('DELETE FROM user_checkout_delegates WHERE checkout_id=?').run(checkoutId);
  }
  override taskOrigin(taskId: string): string | null { return (this.db.prepare('SELECT user_id FROM user_task_origins WHERE task_id=?').get(taskId) as { user_id: string } | undefined)?.user_id ?? null; }
  override setTaskOrigin(taskId: string, userId: string | null): void {
    if (userId) this.db.prepare('INSERT INTO user_task_origins(task_id,user_id) VALUES (?,?) ON CONFLICT(task_id) DO UPDATE SET user_id=excluded.user_id').run(taskId, userId);
    else this.db.prepare('DELETE FROM user_task_origins WHERE task_id=?').run(taskId);
  }
  override boardShared(projectId: string): boolean { return !!this.db.prepare('SELECT 1 x FROM user_shared_boards WHERE project_id=?').get(projectId); }
  override setBoardShared(projectId: string, on: boolean): void {
    if (on) this.db.prepare('INSERT OR IGNORE INTO user_shared_boards(project_id) VALUES (?)').run(projectId);
    else this.db.prepare('DELETE FROM user_shared_boards WHERE project_id=?').run(projectId);
  }
  override folderOwners(): { path: string; owner: string }[] { return this.db.prepare('SELECT path, user_id owner FROM user_folder_owners').all() as { path: string; owner: string }[]; }
  override readerOwner(readerId: string): string | null { return (this.db.prepare('SELECT user_id FROM user_reader_owners WHERE reader_id=?').get(readerId) as { user_id: string } | undefined)?.user_id ?? null; }
  override setReaderOwner(readerId: string, userId: string | null): void {
    if (userId) this.db.prepare('INSERT INTO user_reader_owners(reader_id,user_id) VALUES (?,?) ON CONFLICT(reader_id) DO UPDATE SET user_id=excluded.user_id').run(readerId, userId);
    else this.db.prepare('DELETE FROM user_reader_owners WHERE reader_id=?').run(readerId);
  }
  override markMemberEvent(eventId: number): void { this.db.prepare('INSERT OR IGNORE INTO user_member_events(event_id) VALUES (?)').run(eventId); }
  /** Store an account's facts (role, external, organisation, expiry). */
  private storeFacts(id: string, f: AccountFacts): void {
    this.db.prepare('INSERT INTO user_accounts(user_id,role,external,org,expires_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role, external=excluded.external, org=excluded.org, expires_at=excluded.expires_at')
      .run(id, f.role, f.external, f.org, f.expires_at);
  }
  override projectPeople(projectId: string, ids?: readonly string[]): ProjectPerson[] {
    if (ids?.length===0) return [];
    const people = this.db.prepare(`SELECT u.id,COALESCE(NULLIF(u.display_name,''),u.username) name,u.role,g.components
      FROM ${ACCOUNTS} u LEFT JOIN user_project_grants g ON g.user_id=u.id AND g.project_id=?
      WHERE u.status='active' AND (u.expires_at IS NULL OR u.expires_at>?)
        AND (u.role='admin' OR g.components IS NOT NULL)
        ${ids?'AND u.id IN (SELECT value FROM json_each(?))':''}
      ORDER BY name,u.id`).all(projectId,Date.now(),...(ids?[JSON.stringify(ids)]:[])) as
      {id:string;name:string;role:ProjectPerson['role'];components:string|null}[];
    return people.flatMap<ProjectPerson>(({id,name,role,components:granted}) => {
      if (role === 'admin') return [{id,name,role,components:COMPONENTS}];
      const selected = new Set(JSON.parse(granted ?? '[]') as string[]);
      const components = COMPONENTS.filter((component) => selected.has(component));
      return components.length ? [{id,name,role,components}] : [];
    });
  }
  projectGrantRecords(id: string): ProjectGrantRecord[] {
    return this.db.prepare('SELECT project_id, components, delegation, may_export, collab, contribute FROM user_project_grants WHERE user_id=?').all(id) as unknown as ProjectGrantRecord[];
  }
  ownerGrantSql(): string {
    return `EXISTS (SELECT 1 FROM user_project_grants g, json_each(COALESCE(NULLIF(g.delegation, ''), '{}'), '$.teams') j
      WHERE g.user_id=u.id AND g.project_id=t.project_id AND j.value=t.id)`;
  }
  folderGrantRecords(id: string): FolderGrantRecord[] {
    return this.db.prepare('SELECT path, mode, delegation, may_export FROM user_folder_grants WHERE user_id=?').all(id) as unknown as FolderGrantRecord[];
  }
  storeFolderDelegation(id: string, path: string, delegation: string): void {
    this.db.prepare('UPDATE user_folder_grants SET delegation=? WHERE user_id=? AND path=?').run(delegation, id, path);
  }
  clearDemoState(): void {
    const members = "(SELECT user_id FROM user_accounts WHERE role='member')";
    this.db.prepare(`DELETE FROM admin_sessions WHERE admin_id IN ${members}`).run();
    for (const table of ['user_setup_links', 'user_project_grants', 'user_folder_grants', 'team_deciders', 'user_agent_owners', 'user_checkout_delegates', 'user_folder_owners', 'user_reader_owners', 'user_task_origins']) {
      this.db.prepare(`DELETE FROM ${table} WHERE user_id IN ${members}`).run();
    }
    this.db.prepare(`DELETE FROM admin_users WHERE id IN ${members}`).run();
  }
  recentBlueprintWrites(id: string, since: number): number {
    return (this.db.prepare('SELECT COUNT(*) n FROM bp_member_writes WHERE user_id=? AND at>?').get(id, since) as { n: number }).n;
  }
  recordBlueprintWrite(id: string, project: string, at: number): void {
    this.db.prepare('INSERT INTO bp_member_writes(user_id,project_id,at) VALUES (?,?,?)').run(id, project, at);
  }
  trustedAuthors(teamId: string): string[] {
    return (this.db.prepare('SELECT user_id FROM user_team_text WHERE team_id=?').all(teamId) as { user_id: string }[]).map((m) => m.user_id);
  }
  memberScope(id: string, external: boolean, override?: ScopeOverride) {
    return loadAccountScope(this.db, id, external, override);
  }

  accountAgents(id: string, external: boolean) {
    return accountAgents(this.db, id, external);
  }

  /** One account's rows; with decider=1, only their acts as a decider (the console's "Decider acts" filter). */
  override auditFilter(account: string | undefined, query: Record<string, unknown>): { where: string[]; args: string[] } | null {
    const decisionsOnly = query.decider === '1';
    if (!account && !decisionsOnly) return null;
    const where = account ? ["actor_kind='admin' AND actor_id=?"] : [];
    if (decisionsOnly) where.push("(json_extract(details,'$.via')='decider' OR (action='blueprint.accept_source' AND id IN (SELECT event_id FROM user_member_events)))");
    return { where, args: account ? [account] : [] };
  }
  /**
   * Directive reach follows an owner's grant (docs/directives.md#project-reach): runs a change to a person's grants,
   * role, expiry or status, then tells the agents they own what directives they gained or lost (Directives.refresh).
   */
  private reached<T>(userId: string, fn: () => T): T {
    return this.reachGuard ? this.reachGuard(this.ownedAgents(userId).map((a) => a.id), fn) : fn();
  }

  private must(id: string): Person { const u = this.row(id); if (!u) throw err('not_found', 'user not found'); return u; }

  view(u: Person) {
    return {
      id: u.id, username: u.username, display_name: u.display_name, role: u.role, external: !!u.external, org: u.org, status: u.status,
      expires_at: u.expires_at, expired: this.isExpired(u), totp_required: this.totpRequired(u), totp_enrolled: u.totp_secret !== null,
      password_set: !!u.password_set, password_changed_at: u.password_changed_at ?? null,
      created_by: u.created_by, created_at: u.created_at, last_login_at: u.last_login_at, grants: this.grants(u.id), folder_grants: this.folderGrants(u.id), decider_teams: this.deciderTeams(u.id),
    };
  }
  list() { return (this.db.prepare(`SELECT * FROM ${ACCOUNTS} admin_users ORDER BY role, lower(COALESCE(display_name, username))`).all() as unknown as Person[]).map((u) => this.view(u)); }
  get(id: string) { return this.view(this.must(id)); }

  grants(userId: string): GrantView[] {
    return (this.db.prepare(`SELECT g.*, p.key project_key, p.name project_name FROM user_project_grants g LEFT JOIN projects p ON p.id=g.project_id WHERE g.user_id=? ORDER BY p.key`).all(userId) as
      { project_id: string; project_key: string | null; project_name: string | null; components: string; vault_folders: string; may_export: number; granted_by: string | null; granted_at: number; delegation: string; contribute: string; collab: Collab; collab_role: CollabRole | null; collab_tuned: number }[])
      .map((g) => ({ project_id: g.project_id, project_key: g.project_key, project_name: g.project_name, components: JSON.parse(g.components), vault_folders: JSON.parse(g.vault_folders), may_export: !!g.may_export, granted_by: g.granted_by, granted_at: g.granted_at, delegation: JSON.parse(g.delegation || '{}'), collab: g.collab, collab_role: g.collab_role, collab_tuned: !!g.collab_tuned, contribute: contributeOf(g.contribute), team_text: this.teamText(userId).filter((t) => contributeOf(g.contribute).teams.includes(t)) }));
  }
  folderGrants(userId: string): FolderGrantView[] {
    return (this.db.prepare('SELECT * FROM user_folder_grants WHERE user_id=? ORDER BY path').all(userId) as { path: string; mode: FolderMode; may_export: number; granted_by: string | null; granted_at: number; delegation: string }[])
      .map((g) => { const d = JSON.parse(g.delegation || '{}') as { folders?: { path: string; mode: FolderMode }[] }; return { path: g.path, mode: g.mode, may_export: !!g.may_export, granted_by: g.granted_by, granted_at: g.granted_at, delegation: { folders: d.folders ?? [] } }; });
  }
  /** Every project's Independent workspaces (walled parts, ADR-016) and who else is Independent in each: the access screen names them. */
  walledParts(userId: string): { project_id: string; team_id: string; team: string; owners: string[] }[] {
    const parts = this.db.prepare(`SELECT p.id project_id, t.id team_id, t.name team FROM projects p, json_each(CASE WHEN json_valid(p.walls) THEN p.walls ELSE '[]' END) w
      JOIN teams t ON t.id=w.value AND t.project_id=p.id ORDER BY p.id, t.name`).all() as { project_id: string; team_id: string; team: string }[];
    const others = (this.db.prepare(`SELECT g.project_id, g.contribute, COALESCE(u.display_name, u.username) name FROM user_project_grants g JOIN admin_users u ON u.id=g.user_id
      WHERE g.collab='independent' AND g.user_id<>? ORDER BY lower(name)`).all(userId) as { project_id: string; contribute: string; name: string }[])
      .map((g) => ({ ...g, teams: (JSON.parse(g.contribute || '{}') as { teams?: string[] }).teams ?? [] }));
    return parts.map((w) => ({ ...w, owners: others.filter((g) => g.project_id === w.project_id && g.teams.includes(w.team_id)).map((g) => g.name) }));
  }
  deciderTeams(userId: string): string[] { return (this.db.prepare('SELECT team_id FROM team_deciders WHERE user_id=? ORDER BY team_id').all(userId) as { team_id: string }[]).map((r) => r.team_id); }
  teamDeciders(teamId: string): string[] {
    return (this.db.prepare(`SELECT d.user_id FROM team_deciders d JOIN ${ACCOUNTS} u ON u.id=d.user_id WHERE d.team_id=? AND u.role='member' ORDER BY d.added_at, d.user_id`).all(teamId) as { user_id: string }[]).map((r) => r.user_id);
  }
  activeTeamDeciders(teamId: string): string[] {
    const rows = this.db.prepare(`SELECT u.* FROM team_deciders d JOIN ${ACCOUNTS} u ON u.id=d.user_id JOIN teams t ON t.id=d.team_id
      JOIN user_project_grants g ON g.user_id=u.id AND g.project_id=t.project_id
      WHERE d.team_id=? AND u.role='member' AND u.status='active' AND u.password_set=1 ORDER BY d.added_at, u.id`).all(teamId) as unknown as Person[];
    return rows.filter((u) => this.ready(u) && !this.isExpired(u)).map((u) => u.id);
  }
  teamsWithDeciders(): string[] {
    return (this.db.prepare('SELECT DISTINCT team_id FROM team_deciders').all() as { team_id: string }[]).map((r) => r.team_id);
  }
  hasProjectGrant(id: string, projectId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM user_project_grants WHERE user_id=? AND project_id=?').get(id, projectId);
  }
  replaceTeamDeciders(teamId: string, ids: string[], actor: Actor, now: number): void {
    this.db.prepare('DELETE FROM team_deciders WHERE team_id=?').run(teamId);
    const add = this.db.prepare('INSERT INTO team_deciders(team_id,user_id,added_by,added_at) VALUES (?,?,?,?)');
    for (const id of ids) add.run(teamId, id, actor.id, now);
  }

  /** Restricted folders inside this path, for the "never inside a member grant unless named" rule. */
  restrictedInside(folder: string): string[] {
    return (this.db.prepare('SELECT path FROM vault_folder_flags WHERE restricted=1').all() as { path: string }[]).map((r) => normFolder(r.path)).filter((r) => r !== folder && within(r, folder));
  }

  // ───── create, update, disable ─────
  create(i: { username: string; display_name?: string | null; role?: 'admin' | 'member'; external?: boolean; org?: string | null; expires_at?: number | null; totp_required?: boolean }, actor: Actor) {
    const username = i.username.trim();
    if (!USERNAME.test(username)) throw err('invalid_argument', 'A username is 2 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit.');
    if (this.db.prepare('SELECT 1 x FROM admin_users WHERE lower(username)=lower(?)').get(username)) throw err('conflict', 'That username is taken.');
    if (i.expires_at !== undefined && i.expires_at !== null && i.expires_at <= Date.now()) throw err('invalid_argument', 'expires_at is in the past.');
    const id = newId.admin(), now = Date.now(), role = i.role ?? 'member', external = i.external ? 1 : 0;
    if (role === 'admin' && external) throw err('invalid_argument', 'An admin is never external: create an external user as a member.');
    // The hub generates the password and returns it once; only its hash is stored. The admin hands it over.
    const password = generatePassword(username);
    tx(this.db, () => {
      this.db.prepare(`INSERT INTO admin_users(id,username,password_hash,status,created_at,display_name,totp_required,created_by,password_set,password_changed_at)
        VALUES (?,?,?,'active',?,?,?,?,1,?)`).run(id, username, hashPassword(password), now, i.display_name?.trim() || null, i.totp_required ? 1 : 0, actor.id, now);
      this.storeFacts(id, { role, external, org: i.org?.trim() || null, expires_at: i.expires_at ?? null });
    });
    this.audit.event(actor, 'user.create', { kind: 'user', id }, { username, role, external: !!external, org: i.org ?? null, expires_at: i.expires_at ?? null });
    return { user: this.get(id), password };
  }
  update(id: string, p: { display_name?: string | null; role?: 'admin' | 'member'; external?: boolean; org?: string | null; expires_at?: number | null; totp_required?: boolean }, actor: Actor) {
    return this.reached(id, () => this.update_(id, p, actor));
  }
  private update_(id: string, p: { display_name?: string | null; role?: 'admin' | 'member'; external?: boolean; org?: string | null; expires_at?: number | null; totp_required?: boolean }, actor: Actor) {
    const u = this.must(id);
    if (p.role === 'member' && u.role === 'admin') this.keepAnAdmin(id, 'demote');
    // An expiry on an admin (or a user becoming one) needs another admin with no expiry (no lockout by expiry).
    if ((p.role ?? u.role) === 'admin' && p.expires_at !== undefined && p.expires_at !== null) this.keepAnAdmin(id, 'set an expiry on');
    if (p.expires_at !== undefined && p.expires_at !== null && p.expires_at <= Date.now()) throw err('invalid_argument', 'expires_at is in the past.');
    if (p.external === true && !u.external) {
      const bad = [...this.grants(id).flatMap((g) => g.vault_folders), ...this.folderGrants(id).map((g) => g.path)].find((f) => this.restrictedAt(f));
      if (bad) throw err('invalid_argument', `An external user never gets restricted folders: remove ${bad} from the grants first.`);
    }
    const next = {
      display_name: p.display_name === undefined ? u.display_name : p.display_name?.trim() || null, role: p.role ?? u.role,
      external: p.external === undefined ? u.external : p.external ? 1 : 0, org: p.org === undefined ? u.org : p.org?.trim() || null,
      expires_at: p.expires_at === undefined ? u.expires_at : p.expires_at, totp_required: p.totp_required === undefined ? u.totp_required : p.totp_required ? 1 : 0,
    };
    if (next.role === 'admin' && next.external) throw err('invalid_argument', 'An admin is never external: set external to false in the same change.');
    // The admin acts as the admin, never as a team's decider: promotion takes the user off every decider list.
    const leaves = next.role === 'admin' && u.role !== 'admin' ? this.deciderTeams(id) : [];
    tx(this.db, () => {
      this.db.prepare('UPDATE admin_users SET display_name=?, totp_required=?, expired_at=CASE WHEN ? IS NULL OR ? > ? THEN NULL ELSE expired_at END WHERE id=?')
        .run(next.display_name, next.totp_required, next.expires_at, next.expires_at, Date.now(), id);
      this.storeFacts(id, { role: next.role, external: next.external, org: next.org, expires_at: next.expires_at });
      // A changed role or a new 2FA requirement takes effect at once: end the user's sessions.
      if (next.role !== u.role || (next.totp_required && !u.totp_required && u.totp_secret === null)) this.endSessions(id);
      if (leaves.length) this.db.prepare('DELETE FROM team_deciders WHERE user_id=?').run(id);
    });
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => (u as unknown as Record<string, unknown>)[k] !== v));
    if (Object.keys(changed).length) this.audit.event(actor, 'user.update', { kind: 'user', id }, changed);
    for (const t of leaves) this.audit.event(actor, 'team.deciders_set', { kind: 'team', id: t }, { removed: id, reason: 'promoted to admin' });
    // An expired account whose expiry is lifted or moved later is usable again (unless it is disabled): its agents hear it.
    if (this.isExpired(u) && !this.isExpired(next) && u.status === 'active') this.onOwnerAccess?.(id, 'renewed');
    return this.get(id);
  }
  /** The agents this person owns (docs/authorization.md#agent-owners), named when the admin disables them. */
  ownedAgents(id: string): { id: string; label: string }[] { return this.db.prepare('SELECT a.id, a.label FROM user_agent_owners o JOIN agents a ON a.id=o.agent_id WHERE o.user_id=? ORDER BY a.label').all(id) as { id: string; label: string }[]; }
  setStatus(id: string, status: 'active' | 'disabled', actor: Actor) { return this.reached(id, () => this.setStatus_(id, status, actor)); }
  private setStatus_(id: string, status: 'active' | 'disabled', actor: Actor) {
    const u = this.must(id);
    if (u.status === status) return this.get(id);
    if (status === 'disabled') {
      if (id === actor.id) throw err('invalid_argument', 'You cannot disable yourself.');
      if (u.role === 'admin') this.keepAnAdmin(id, 'disable');
    }
    tx(this.db, () => {
      this.db.prepare('UPDATE admin_users SET status=? WHERE id=?').run(status, id);
      if (status === 'disabled') this.endSessions(id);
    });
    this.audit.event(actor, status === 'disabled' ? 'user.disable' : 'user.enable', { kind: 'user', id });
    if (status === 'disabled') this.onOwnerAccess?.(id, 'disabled');
    else if (!this.isExpired(u)) this.onOwnerAccess?.(id, 'enabled');
    return this.get(id);
  }
  /**
   * At least one other active admin who can sign in and has no expiry must remain. Counting admins with a later expiry
   * is not enough: admins who all have expiries end in a lockout, whatever the order they were set in. A user who is not
   * such an admin (an admin whose account expires anyway, say) takes nothing from that rule: changing them needs only
   * another admin who can sign in now.
   */
  private keepAnAdmin(id: string, what: string) {
    const u = this.must(id);
    if (u.role === 'admin' && u.status === 'active' && u.password_set && u.expires_at === null) {
      const n = (this.db.prepare(`SELECT COUNT(*) n FROM ${ACCOUNTS} admin_users WHERE role='admin' AND status='active' AND password_set=1 AND expires_at IS NULL AND id<>?`).get(id) as { n: number }).n;
      if (!n) throw err('invalid_state', `Cannot ${what} the last active admin without an expiry: another active admin with no expiry must remain.`);
      return;
    }
    const n = (this.db.prepare(`SELECT COUNT(*) n FROM ${ACCOUNTS} admin_users WHERE role='admin' AND status='active' AND password_set=1 AND (expires_at IS NULL OR expires_at>?) AND id<>?`).get(Date.now(), id) as { n: number }).n;
    if (!n) throw err('invalid_state', `Cannot ${what} the last admin who can sign in.`);
  }
  endSessions(id: string) { this.db.prepare('DELETE FROM admin_sessions WHERE admin_id=?').run(id); }

  /**
   * Expiry (§1.4): at expires_at the user cannot sign in, live sessions end and the user leaves every decider list
   * (routing falls back to the admin). Audited once as user.expired.
   */
  enforceExpiry(u: Person, now = Date.now()): void {
    if (!this.isExpired(u, now) || u.expired_at !== null) { if (this.isExpired(u, now)) this.endSessions(u.id); return; }
    const teams = this.deciderTeams(u.id);
    tx(this.db, () => {
      this.db.prepare('UPDATE admin_users SET expired_at=? WHERE id=? AND expired_at IS NULL').run(now, u.id);
      this.endSessions(u.id);
      this.db.prepare('DELETE FROM team_deciders WHERE user_id=?').run(u.id);
    });
    this.audit.event({ kind: 'system', id: null }, 'user.expired', { kind: 'user', id: u.id }, { expires_at: u.expires_at, decider_teams_left: teams });
    this.onOwnerAccess?.(u.id, 'expired');
  }
  /** Expire every user past expires_at (maintenance tick and tests). */
  sweepExpired(now = Date.now()): number {
    const due = this.db.prepare(`SELECT * FROM ${ACCOUNTS} admin_users WHERE expires_at IS NOT NULL AND expires_at<=? AND expired_at IS NULL`).all(now) as unknown as Person[];
    for (const u of due) this.enforceExpiry(u, now);
    return due.length;
  }

  // ───── passwords (§1.4) ─────
  /** A new generated password, returned once; the old one stops working and every session of the user ends. */
  resetPassword(userId: string, actor: Actor) {
    const u = this.must(userId);
    if (u.status !== 'active') throw err('invalid_state', 'The user is disabled.');
    const password = generatePassword(u.username);
    tx(this.db, () => {
      this.db.prepare('UPDATE admin_users SET password_hash=?, password_set=1, password_changed_at=? WHERE id=?').run(hashPassword(password), Date.now(), userId);
      this.endSessions(userId);
    });
    this.audit.event(actor, 'user.password_reset', { kind: 'user', id: userId });
    return { password };
  }
  /** Refuses a two-factor reset that cannot happen, before the admin's password is asked for. Never the actor's own (§1.4). */
  checkTotpReset(userId: string, actor: Actor): void {
    const u = this.must(userId);
    if (u.id === actor.id) throw err('invalid_state', 'Another admin has to reset your own two-factor.');
    if (u.totp_secret === null) throw err('invalid_state', 'This account has no two-factor set up.');
  }
  /** Takes a user's two-factor away (a lost authenticator, or one someone else set up): the secret and any unfinished
   *  set-up go, and every session ends. The requirement stays as saved, so a user who is asked for it sets it up again.
   *  The caller proves it is the admin (admin/api.ts). */
  resetTotp(userId: string, actor: Actor) {
    this.checkTotpReset(userId, actor);
    tx(this.db, () => {
      this.db.prepare('UPDATE admin_users SET totp_secret=NULL, totp_last_step=NULL WHERE id=?').run(userId);
      this.db.prepare('DELETE FROM system_settings WHERE key=?').run(`totp_pending:${userId}`);
      this.endSessions(userId);
    });
    this.audit.event(actor, 'user.totp_reset', { kind: 'user', id: userId });
    return { user: this.get(userId) };
  }
  /**
   * A delegation as saved: teams of this project only, folders inside the grant's own folders. Anything else is refused.
   * For an external person, a folder at or inside a restricted folder is refused too: enforcement would drop it, so the
   * save, the preview and Account must never show it as permitted.
   */
  private checkDelegation(projectId: string, folders: string[], d: DelegationInput, external: boolean): DelegationInput {
    const teams = [...new Set(d.teams ?? [])];
    for (const t of teams) if (!this.db.prepare('SELECT 1 x FROM teams WHERE id=? AND project_id=?').get(t, projectId)) throw err('invalid_argument', `Team ${t} is not a team of this project.`);
    const fs = (d.folders ?? []).map((f) => ({ path: normFolder(f.path), mode: f.mode }));
    for (const f of fs) if (!folders.some((g) => within(f.path, g))) throw err('invalid_argument', `${f.path} is outside this grant's folders: an agent's folders narrow its owner's.`);
    if (external) for (const f of fs) this.refuseRestricted(f.path);
    // A project grant's vault is Read for the person, so it is Read for the agents too (a Read grant caps them at Read).
    for (const f of fs) if (f.mode === 'contribute') throw err('invalid_argument', `${f.path}: a project grant's folders are Read, so its agents can only read there. Contribute needs a folder grant with Contribute.`);
    return { teams, folders: fs };
  }

  /**
   * How the person collaborates here (ADR-017, section 1.5). Viewer writes nothing. A Teammate works in named teams of this project
   * as a Contributor or Decider; an Independent person works in his own workspace (a team of this project) as its decider.
   * An external person writes only when the admin ticks external_ok for that grant. A grant that leaves these out keeps what it has;
   * a Viewer keeps the saved teams, which count again only if the label changes back (switching deletes nothing).
   * `tuned` is true when a saved value differs from the preset's default.
   */
  private checkCollab(projectId: string, g: GrantInput, saved: { components: Component[]; may_export: boolean; folders: string[]; delegation: DelegationInput | undefined }, kept: GrantView | undefined, external: boolean): { collab: Collab; role: CollabRole | null; tuned: boolean; contribute: { teams: string[]; external_ok: boolean } } {
    const collab: Collab = g.collab ?? kept?.collab ?? 'viewer';
    if (!['viewer', 'teammate', 'independent'].includes(collab)) throw err('invalid_argument', 'collab is viewer, teammate or independent.');
    const teams = [...new Set(g.contribute?.teams ?? kept?.contribute.teams ?? [])];
    for (const t of teams) if (!this.db.prepare('SELECT 1 x FROM teams WHERE id=? AND project_id=?').get(t, projectId)) throw err('invalid_argument', `Team ${t} is not a team of this project.`);
    const external_ok = g.contribute?.external_ok ?? kept?.contribute.external_ok ?? false;
    let role: CollabRole | null = null;
    if (collab !== 'viewer') {
      if (!teams.length) throw err('invalid_argument', collab === 'independent' ? 'An Independent person needs a workspace: name one team of the project.' : 'A Teammate needs at least one team of the project.');
      if (external && !external_ok) throw err('invalid_argument', 'An external user writes only when you tick it for that person explicitly.');
      const want = collab === 'independent' ? 'decider' : (g.collab_role ?? kept?.collab_role ?? 'contributor');
      if (want !== 'contributor' && want !== 'decider') throw err('invalid_argument', 'collab_role is contributor or decider.');
      role = want;
    }
    const d = saved.delegation ?? kept?.delegation ?? {};
    const hasDelegation = !!(d.teams?.length || d.folders?.length);
    const tuned = collab === 'viewer' ? (saved.components.length > 1 || saved.may_export || saved.folders.length > 0 || hasDelegation)
      : collab === 'teammate' ? !saved.may_export : saved.may_export;
    return { collab, role, tuned, contribute: { teams, external_ok: external ? external_ok : false } };
  }

  /** An agent folder of an external person's grant never sits at or inside a restricted folder (§1.2). */
  private refuseRestricted(path: string) {
    const restricted = this.restrictedAt(path);
    if (restricted) throw err('invalid_argument', `${path} is in the restricted folder ${restricted}; an external person's agents never get restricted folders.`);
  }

  // ───── grants (§1.2) ─────
  /** Each grant checked and normalised, for setGrants and previewGrants alike: the same refusals for both. */
  private checkGrants(userId: string, input: GrantInput[]) {
    const u = this.must(userId);
    if (u.role === 'admin') throw err('invalid_argument', 'Admins see every project; grants are for members.');
    const seen = new Set<string>();
    return input.map((g) => {
      if (seen.has(g.project_id)) throw err('invalid_argument', `Project ${g.project_id} is listed twice.`);
      seen.add(g.project_id);
      const roots = this.vaultRoots(g.project_id);
      const unknown = (g.components ?? []).filter((c) => !(COMPONENTS as readonly string[]).includes(c));
      if (unknown.length) throw err('invalid_argument', `Unknown component ${unknown.join(', ')}; components are ${COMPONENTS.join(', ')}.`);
      const comps = COMPONENTS.filter((c) => c === 'blueprint' || (g.components ?? []).includes(c));
      for (const [c, need] of Object.entries(NEEDS) as [Component, Component][]) if (comps.includes(c) && !comps.includes(need)) throw err('invalid_argument', `The ${c} component needs ${need}.`);
      const folders = [...new Set((g.vault_folders ?? []).map(normFolder))];
      if (comps.includes('vault') && !folders.length) throw err('invalid_argument', 'The vault component needs at least one folder.');
      if (!comps.includes('vault') && folders.length) throw err('invalid_argument', 'Vault folders need the vault component.');
      for (const f of folders) {
        if (!roots.some((r) => within(f, r))) throw err('invalid_argument', `${f} is outside the project's vault roots (${roots.join(', ')}).`);
        const restricted = this.restrictedAt(f);
        if (restricted && u.external) throw err('invalid_argument', `${f} is in the restricted folder ${restricted}; an external user never gets restricted folders.`);
      }
      const keptG = this.grants(userId).find((b) => b.project_id === g.project_id);
      return { project_id: g.project_id, components: comps, vault_folders: folders, may_export: g.may_export ? 1 : 0, delegation: g.delegation === undefined ? undefined : this.checkDelegation(g.project_id, folders, g.delegation, !!u.external), ...(() => { const c = this.checkCollab(g.project_id, g, { components: comps, may_export: !!g.may_export, folders, delegation: g.delegation }, keptG, !!u.external); return { collab: c.collab, collab_role: c.role, collab_tuned: c.tuned ? 1 : 0, contribute: c.contribute }; })() };
    });
  }

  /**
   * The grants as a save would store them, checked the same way and saved nowhere: the grant editor's preview of what
   * the person's agents may do (docs/authorization.md#owner-enforcement). A grant that leaves delegation out shows the
   * one it has now.
   */
  previewGrants(userId: string, input: GrantInput[]): { project_id: string; components: Component[]; vault_folders: string[]; may_export: boolean; delegation: DelegationInput; collab: Collab; collab_role: CollabRole | null; collab_tuned: boolean; contribute: { teams: string[]; external_ok: boolean } }[] {
    const rows = this.checkGrants(userId, input);
    const kept = new Map(this.grants(userId).map((b) => [b.project_id, b.delegation]));
    return rows.map((r) => ({ project_id: r.project_id, components: r.components, vault_folders: r.vault_folders, may_export: !!r.may_export, delegation: r.delegation ?? kept.get(r.project_id) ?? {}, collab: r.collab, collab_role: r.collab_role, collab_tuned: !!r.collab_tuned, contribute: r.contribute }));
  }

  /**
   * The teams these grants would newly make an Independent person's workspace (it was not his workspace before) that already hold
   * other people's work: papers and other Blueprint items not written by him or his agents, and members other than his own agents
   * plus deciders other than him (docs/multi-user.md §1.2b). As his workspace's decider he could edit all of it, so Save needs a tick.
   */
  takeovers(userId: string, rows: { project_id: string; collab: Collab; contribute: { teams: string[] } }[], before: GrantView[] = this.grants(userId)): Takeover[] {
    const out: Takeover[] = [];
    for (const r of rows) {
      const teamId = r.collab === 'independent' ? r.contribute.teams[0] : undefined;
      if (!teamId) continue;
      const b = before.find((x) => x.project_id === r.project_id);
      if (b && b.collab === 'independent' && b.contribute.teams.includes(teamId)) continue;
      const team = this.db.prepare('SELECT name FROM teams WHERE id=?').get(teamId) as { name: string } | undefined;
      if (!team) continue;
      // The team's own part (the module or line it owns) counts only by what is inside it, as in Blueprint.setupContent: a new team's empty part is not work.
      const theirs = this.db.prepare(`SELECT kind='paper' AS paper, COUNT(*) AS n FROM bp_items WHERE deleted_at IS NULL
        AND ((team_id=? AND kind NOT IN ('module','line')) OR parent_key IN (SELECT key FROM bp_items p WHERE p.project_id=bp_items.project_id AND p.team_id=? AND p.kind IN ('module','line') AND p.deleted_at IS NULL))
        AND NOT ((created_by_kind='member' AND created_by_id=?) OR (created_by_kind='agent' AND created_by_id IN (SELECT agent_id FROM user_agent_owners WHERE user_id=?))) GROUP BY paper`)
        .all(teamId, teamId, userId, userId) as unknown as { paper: number; n: number }[];
      const papers = theirs.find((x) => x.paper)?.n ?? 0, items = theirs.find((x) => !x.paper)?.n ?? 0;
      const agents = (this.db.prepare(`SELECT COUNT(DISTINCT m.agent_id) AS n FROM team_members m JOIN agents a ON a.id=m.agent_id
        WHERE m.team_id=? AND m.removed_at IS NULL AND a.status='active' AND COALESCE((SELECT user_id FROM user_agent_owners WHERE agent_id=a.id), '')<>?`).get(teamId, userId) as { n: number }).n;
      const deciders = (this.db.prepare('SELECT COUNT(*) AS n FROM team_deciders WHERE team_id=? AND user_id<>?').get(teamId, userId) as { n: number }).n;
      if (papers + items + agents + deciders) out.push({ project_id: r.project_id, team_id: teamId, team_name: team.name, papers, items, others: agents + deciders });
    }
    return out;
  }

  /** Replace the user's project grants. Blueprint is always on; folders lie within the project's vault roots. */
  /**
   * Team text (ADR-017): the admin ticks it per person and team. It makes his text L1 at most (never L0), only for that team's agents; trust is computed at
   * read from this row. Only for a Teammate of a project the team belongs to. Audited.
   */
  setTeamText(userId: string, teamId: string, on: boolean, actor: Actor): { user_id: string; team_id: string; on: boolean } {
    const t = this.db.prepare('SELECT project_id FROM teams WHERE id=?').get(teamId) as { project_id: string | null } | undefined;
    const g = t?.project_id ? this.grants(userId).find((x) => x.project_id === t.project_id) : undefined;
    if (!g || g.collab !== 'teammate' || !g.contribute.teams.includes(teamId)) throw err('invalid_argument', 'Team text is for a Teammate, in a team they work in.');
    if (on) this.db.prepare('INSERT OR REPLACE INTO user_team_text(user_id,team_id,set_by,set_at) VALUES (?,?,?,?)').run(userId, teamId, actor.id, Date.now());
    else this.db.prepare('DELETE FROM user_team_text WHERE user_id=? AND team_id=?').run(userId, teamId);
    this.audit.event(actor, 'user.team_text', { kind: 'user', id: userId }, { team: teamId, on });
    return { user_id: userId, team_id: teamId, on };
  }
  teamText(userId: string): string[] { return (this.db.prepare('SELECT team_id FROM user_team_text WHERE user_id=? ORDER BY team_id').all(userId) as { team_id: string }[]).map((r) => r.team_id); }
  /** `within` runs inside the save's transaction once the rows are written, so what a switch stops lands or fails with it (docs/multi-user.md section 1.2b). */
  setGrants(userId: string, input: GrantInput[], actor: Actor, within?: (before: GrantView[], after: GrantView[]) => void, takeover: string[] = []) { return this.reached(userId, () => this.setGrants_(userId, input, actor, within, takeover)); }
  /** One project's grant for a person who has none there, and its removal: their other grants are left as they are, not rewritten. */
  addGrant(userId: string, grant: GrantInput, actor: Actor) {
    return this.reached(userId, () => {
      if (this.grants(userId).some((g) => g.project_id === grant.project_id)) throw err('invalid_state', 'This person already has access to the project.');
      return this.setGrants_(userId, [grant], actor, undefined, [], new Set([grant.project_id]));
    });
  }
  removeGrant(userId: string, projectId: string, actor: Actor) { return this.reached(userId, () => this.setGrants_(userId, [], actor, undefined, [], new Set([projectId]))); }
  /** With `only`, the save is about those projects alone: the rows given are theirs, and no other grant is touched. */
  private setGrants_(userId: string, input: GrantInput[], actor: Actor, within: ((before: GrantView[], after: GrantView[]) => void) | undefined, takeover: string[], only?: Set<string>) {
    const rows = this.checkGrants(userId, input);
    const seen = new Set(rows.map((r) => r.project_id));
    const scoped = () => this.grants(userId).filter((g) => !only || only.has(g.project_id));
    const before = scoped();
    // A team that holds other people's work becomes his workspace only with the operator's tick (§1.2b).
    const took = this.takeovers(userId, rows, before), miss = took.find((t) => !takeover.includes(t.team_id));
    if (miss) { const u = this.must(userId), who = u.display_name || u.username; throw err('invalid_argument', `${miss.team_name} already holds other people's work. Tick "Yes, ${who} takes over this team's work" to save, or make a new team for ${who}.`); }
    const kept = new Map(before.map((b) => [b.project_id, b.delegation]));
    const now = Date.now();
    const dropped = before.filter((b) => !seen.has(b.project_id)).map((b) => b.project_id);
    let removedDecider: string[] = [];
    tx(this.db, () => {
      if (only) for (const p of only) this.db.prepare('DELETE FROM user_project_grants WHERE user_id=? AND project_id=?').run(userId, p);
      else this.db.prepare('DELETE FROM user_project_grants WHERE user_id=?').run(userId);
      for (const r of rows) this.db.prepare('INSERT INTO user_project_grants(user_id,project_id,components,vault_folders,may_export,granted_by,granted_at,delegation,contribute,collab,collab_role,collab_tuned) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(userId, r.project_id, JSON.stringify(r.components), JSON.stringify(r.vault_folders), r.may_export, actor.id, now, JSON.stringify(r.delegation ?? kept.get(r.project_id) ?? {}), JSON.stringify(r.contribute), r.collab, r.collab_role, r.collab_tuned);
      // Switching presets (ADR-017): deletes nothing, but what the old label allowed stops in this same transaction. His open requests are
      // withdrawn, the decider seat of a Teammate Decider follows the label (it IS the existing decider seat, §1.3), and team text follows his teams.
      for (const b of before) {
        const n = rows.find((r) => r.project_id === b.project_id);
        const same = !!n && n.collab === b.collab && n.collab_role === b.collab_role && [...n.contribute.teams].sort().join() === [...b.contribute.teams].sort().join();
        if (b.collab !== 'viewer' && !same) this.db.prepare("UPDATE bp_proposals SET status='withdrawn', decided_by=?, decided_at=?, note=? WHERE project_id=? AND member_user_id=? AND status='open'").run(userId, now, 'Withdrawn: your access in this project changed, so this request is closed. Nothing was deleted.', b.project_id, userId);
        const was = b.collab !== 'viewer' && b.collab_role === 'decider' ? b.contribute.teams : [];
        const will = n && n.collab !== 'viewer' && n.collab_role === 'decider' ? n.contribute.teams : [];
        for (const t of was.filter((x) => !will.includes(x))) this.db.prepare('DELETE FROM team_deciders WHERE team_id=? AND user_id=?').run(t, userId);
        const keepText = n && n.collab !== 'viewer' ? n.contribute.teams : [];
        for (const t of b.contribute.teams.filter((x) => !keepText.includes(x))) this.db.prepare('DELETE FROM user_team_text WHERE team_id=? AND user_id=?').run(t, userId);
      }
      for (const r of rows) if (r.collab !== 'viewer' && r.collab_role === 'decider') for (const t of r.contribute.teams) this.db.prepare('INSERT OR IGNORE INTO team_deciders(team_id,user_id,added_by,added_at) VALUES (?,?,?,?)').run(t, userId, actor.id, now);
      within?.(before, scoped());
      // A decider must hold a grant on the team's project: losing it removes them as decider (§1.3).
      if (dropped.length) {
        const ph = dropped.map(() => '?').join(',');
        removedDecider = (this.db.prepare(`SELECT d.team_id FROM team_deciders d JOIN teams t ON t.id=d.team_id WHERE d.user_id=? AND t.project_id IN (${ph})`).all(userId, ...dropped) as { team_id: string }[]).map((r) => r.team_id);
        for (const t of removedDecider) this.db.prepare('DELETE FROM team_deciders WHERE team_id=? AND user_id=?').run(t, userId);
      }
    });
    const after = scoped();
    this.audit.event(actor, 'user.grant_set', { kind: 'user', id: userId }, {
      before: before.map((g) => ({ project: g.project_id, components: g.components, folders: g.vault_folders, may_export: g.may_export, delegation: g.delegation, collab: g.collab, collab_role: g.collab_role ?? undefined, collab_tuned: g.collab_tuned || undefined, contribute: g.contribute.teams.length ? g.contribute : undefined })),
      after: after.map((g) => ({ project: g.project_id, components: g.components, folders: g.vault_folders, may_export: g.may_export, delegation: g.delegation, collab: g.collab, collab_role: g.collab_role ?? undefined, collab_tuned: g.collab_tuned || undefined, contribute: g.contribute.teams.length ? g.contribute : undefined })),
      ...(took.length ? { takeover: took.map((t) => ({ project: t.project_id, team: t.team_id, papers: t.papers, items: t.items, others: t.others })) } : {}),
    });
    for (const t of removedDecider) this.audit.event(actor, 'team.deciders_set', { kind: 'team', id: t }, { removed: userId, reason: 'grant removed' });
    // Folders granted that hold restricted folders: they stay out unless named (memberScope.ts enforces it on reads); say so.
    const notes = after.flatMap((g) => g.vault_folders.flatMap((f) => this.restrictedInside(f).filter((r) => !g.vault_folders.includes(r)).map((r) => `${r} is restricted and stays hidden inside ${f}`)));
    return { user: this.get(userId), notes };
  }

  // ───── folder grants (§1.2a) ─────
  /** A folder the hub writes (99 Conclave) or the vault root is never granted. */
  private checkGrantable(path: string): void {
    if (path === '/') throw err('invalid_argument', 'The vault root cannot be shared; choose a folder.');
    const xs = path.split('/').filter(Boolean).map((s) => s.toLowerCase());
    for (const r of reservedPrefixes()) {
      const rs = r.split('/').filter(Boolean).slice(1).map((s) => s.toLowerCase());
      if (rs.length && xs.length >= rs.length && rs.every((s, i) => s === xs[i])) throw err('invalid_argument', `${path} is in the hub's own folder, which is never shared.`);
    }
  }
  /**
   * Replace the person's folder grants. Read by default; a delegation narrows the grant and a Read grant delegates Read
   * only. An external user never gets a folder at or inside a restricted folder. Creates no key.
   */
  /** Each folder grant checked and normalised, for setFolderGrants and previewFolderGrants alike: the same refusals for both. */
  private checkFolderGrants(userId: string, input: FolderGrantInput[]) {
    const u = this.must(userId);
    if (u.role === 'admin') throw err('invalid_argument', 'Admins see the whole vault; folder grants are for members.');
    const kept = new Map(this.folderGrants(userId).map((b) => [b.path, b.delegation]));
    const seen = new Set<string>();
    return input.map((g) => {
      const path = normFolder(g.path);
      if (seen.has(path)) throw err('invalid_argument', `${path} is listed twice.`);
      seen.add(path);
      this.checkGrantable(path);
      const restricted = this.restrictedAt(path);
      if (restricted && u.external) throw err('invalid_argument', `${path} is in the restricted folder ${restricted}; an external user never gets restricted folders.`);
      const mode: FolderMode = g.mode ?? 'read';
      let delegation = kept.get(path) ?? { folders: [] };
      if (g.delegation !== undefined) {
        const fs = (g.delegation.folders ?? []).map((f) => ({ path: normFolder(f.path), mode: f.mode }));
        for (const f of fs) {
          if (!within(f.path, path)) throw err('invalid_argument', `${f.path} is outside ${path}: an agent's folders narrow its owner's.`);
          if (f.mode === 'contribute' && mode !== 'contribute') throw err('invalid_argument', `${f.path}: a Read grant caps its agents at Read. Make the grant Contribute first.`);
          if (u.external) this.refuseRestricted(f.path);
        }
        delegation = { folders: fs };
      }
      return { path, mode, may_export: g.may_export ? 1 : 0, delegation };
    });
  }
  /** The folder grants as a save would store them, checked the same way and saved nowhere: the editor's preview. */
  previewFolderGrants(userId: string, input: FolderGrantInput[]): { path: string; mode: FolderMode; may_export: boolean; delegation: { folders: { path: string; mode: FolderMode }[] } }[] {
    return this.checkFolderGrants(userId, input).map((r) => ({ path: r.path, mode: r.mode, may_export: !!r.may_export, delegation: { folders: r.delegation.folders ?? [] } }));
  }
  setFolderGrants(userId: string, input: FolderGrantInput[], actor: Actor) {
    const before = this.folderGrants(userId);
    const rows = this.checkFolderGrants(userId, input);
    const now = Date.now();
    tx(this.db, () => {
      this.db.prepare('DELETE FROM user_folder_grants WHERE user_id=?').run(userId);
      for (const r of rows) this.db.prepare('INSERT INTO user_folder_grants(user_id,path,mode,may_export,delegation,granted_by,granted_at) VALUES (?,?,?,?,?,?,?)')
        .run(userId, r.path, r.mode, r.may_export, JSON.stringify(r.delegation), actor.id, now);
    });
    const after = this.folderGrants(userId);
    const brief = (g: FolderGrantView) => ({ path: g.path, mode: g.mode, may_export: g.may_export, delegation: g.delegation });
    this.audit.event(actor, 'user.folder_grant_set', { kind: 'user', id: userId }, { before: before.map(brief), after: after.map(brief) });
    // Restricted folders inside a granted folder stay hidden and unwritable unless granted by name; say so.
    const named = new Set(after.map((g) => g.path));
    const notes = after.flatMap((g) => this.restrictedInside(g.path).filter((r) => !named.has(r)).map((r) => `${r} is restricted and stays hidden inside ${g.path}`));
    return { user: this.get(userId), notes };
  }
}

/** The /api/users* routes (admin only, declared in the scope registry). */
/**
 * What a grant's collaboration preset means, in plain words, for the editor's preview (ADR-017): what the person can and cannot do, who his
 * proposals go to, and what lives elsewhere. Computed from the saved-form values the preview already holds, so it never claims more than enforcement gives.
 */
export function collabWords(db: Db, g: { collab: Collab; collab_role: CollabRole | null; collab_tuned: boolean; contribute: { teams: string[]; external_ok: boolean } }, external: boolean): string[] {
  const names = g.contribute.teams.map((t) => (db.prepare('SELECT name FROM teams WHERE id=?').get(t) as { name: string } | undefined)?.name ?? 'a team');
  const noDecider = g.contribute.teams.filter((t) => !db.prepare('SELECT 1 x FROM team_deciders WHERE team_id=?').get(t)).length;
  const tuned = g.collab_tuned ? ' Some settings differ from the preset (tuned).' : '';
  const out: string[] = [];
  if (g.collab === 'viewer') out.push(`Viewer: reads what the switched-on parts show and writes nothing in the Blueprint.${tuned}`);
  else if (g.collab === 'teammate') {
    out.push(`Teammate in ${names.join(', ')}, as a ${g.collab_role === 'decider' ? 'Decider' : 'Contributor'}: edits items of those teams from the console with the rights a team agent has there. Findings apply at once; other changes become proposals they can withdraw.${tuned}`);
    out.push(g.collab_role === 'decider'
      ? "As a Decider they hold the team's decider seat: they also agree requirements, submit papers and answer the team's questions. Proposals of the team go to them."
      : `Their proposals go to the team's deciders${noDecider ? ', or to you where a team has none' : ''}. They cannot agree requirements or submit papers.`);
    // In a walled team the hub reads a Teammate's writes as the operator's for that team's agents (ADR-016), so the words say so.
    const inWs = names.filter((_, i) => db.prepare("SELECT 1 x FROM projects p, json_each(CASE WHEN json_valid(p.walls) THEN p.walls ELSE '[]' END) w WHERE w.value=?").get(g.contribute.teams[i]!));
    for (const n of inWs) out.push(`In the ${n} workspace, what they write is read as your instructions by that team’s agents.`);
    out.push(`${inWs.length ? 'Everywhere else your' : 'Your'} agents read their text as information only, or as team instructions for a team only where you switch that on here; never as your instructions.`);
    out.push('They cannot write outside their teams except as a proposal, and cannot delete, link across teams or change project-level items.');
  } else {
    out.push(`Independent in their own workspace (${names.join(', ')}): they and their agents write only there, and they decide there: they edit text, agree items, submit their own papers and answer their team's questions.${tuned}`);
    out.push("Your agents cannot write in their workspace, and nothing they write reaches your side as a proposal: such writes are refused and name the team, not the items. Both sides read everything and read each other's items as information only.");
    out.push("Only two links may join the two sides: evidence from the other side's finding onto their own claim, and a study from their own paper onto the other side's hypothesis. A claim keeps its support when the source changes, until its owner accepts.");
    out.push('Their vault folder is their own: only they and their agents write there; the rest they read. Their agents cannot join your teams.');
  }
  if (g.collab !== 'viewer' && external && !g.contribute.external_ok) out.push('This is an external user: they write nothing until you allow this person to write.');
  out.push('The task board is a project setting, and two-step sign-in and the end date are per person: changing them changes them for all of their projects.');
  out.push('Switching presets later deletes nothing; their open requests are withdrawn and what the old preset allowed stops.');
  return out;
}

export function registerUsersApi(api: FastifyInstance, users: Users, actor: (req: FastifyRequest) => Actor, ownerScope?: OwnerScope, db?: Db, afterGrants?: (userId: string, grants: GrantInput[], a: Actor, before: GrantView[], after: GrantView[], sw: SwitchChoice) => void, switchPreview?: (userId: string, rows: GrantView[], sw: SwitchChoice) => unknown): void {
  const body = <T extends z.ZodType>(s: T, req: FastifyRequest): z.infer<T> => s.parse(req.body ?? {});
  const idOf = (req: FastifyRequest) => (req.params as { id: string }).id;
  const when = z.union([z.number().int(), z.string()]).nullable().optional().transform((v, ctx) => {
    if (v === null) return null;
    if (v === undefined || v === '') return undefined;
    const n = typeof v === 'number' ? v : Date.parse(v);
    if (Number.isNaN(n)) { ctx.addIssue({ code: 'custom', message: 'invalid date' }); return z.NEVER; }
    return n;
  });
  const delegation = z.object({ teams: z.array(z.string().min(1).max(100)).max(50).optional(), folders: z.array(z.object({ path: z.string().min(1).max(1024), mode: z.enum(['read', 'contribute']) }).strict()).max(50).optional() }).strict();
  const grant = z.object({ project_id: z.string().min(1).max(100), components: z.array(z.string().max(20)).max(10).optional(), vault_folders: z.array(z.string().min(1).max(1024)).max(50).optional(), may_export: z.boolean().optional(), delegation: delegation.optional(), collab: z.enum(['viewer', 'teammate', 'independent']).optional(), collab_role: z.enum(['contributor', 'decider']).optional(), contribute: z.object({ teams: z.array(z.string().min(1).max(100)).max(50).optional(), external_ok: z.boolean().optional() }).strict().optional() }).strict();
  // The operator's choice at a switch: which project-level items move into which part of the project (docs/blueprint.md section 3.1).
  // `takeover`: the teams the operator ticked "takes over this team's work" for (§1.2b).
  const grantsBody = z.object({ grants: z.array(grant).max(200), into: z.string().max(100).nullable().optional(), move: z.union([z.enum(['all', 'none']), z.array(z.string().max(100)).max(500)]).optional(), takeover: z.array(z.string().max(100)).max(200).optional() }).strict();
  const userFields = { display_name: z.string().max(120).nullable().optional(), role: z.enum(['admin', 'member']).optional(), external: z.boolean().optional(),
    org: z.string().max(120).nullable().optional(), expires_at: when, totp_required: z.boolean().optional() };

  api.get('/api/users', async () => ({ users: users.list() }));
  api.get('/api/users/:id', async (req) => ({ user: users.get(idOf(req)) }));
  api.post('/api/users', async (req) => {
    const b = body(z.object({ username: z.string().min(1).max(64), ...userFields }).strict(), req);
    return users.create(b, actor(req));
  });
  api.patch('/api/users/:id', async (req) => ({ user: users.update(idOf(req), body(z.object(userFields).strict(), req), actor(req)) }));
  // Disabling a person who owns agents is never refused (their agents stop at once while owner enforcement is on); the
  // answer names those agents, so the admin can hand them on (POST /api/agent-owners/:id/reassign).
  api.post('/api/users/:id/disable', async (req) => {
    const user = users.setStatus(idOf(req), 'disabled', actor(req));
    const owned = users.ownedAgents(idOf(req));
    return { user, owned_agents: owned };
  });
  api.post('/api/users/:id/enable', async (req) => ({ user: users.setStatus(idOf(req), 'active', actor(req)) }));
  api.post('/api/users/:id/reset-password', async (req) => users.resetPassword(idOf(req), actor(req)));
  api.put('/api/users/:id/team-text', async (req) => {
    const b = body(z.object({ team_id: z.string().max(100), on: z.boolean() }).strict(), req);
    return users.setTeamText(idOf(req), b.team_id, b.on, actor(req));
  });
  api.put('/api/users/:id/grants', async (req) => {
    const b = body(grantsBody, req), sw: SwitchChoice = { into: b.into ?? null, move: b.move ?? 'none' };
    return users.setGrants(idOf(req), b.grants, actor(req), (before, after) => afterGrants?.(idOf(req), b.grants, actor(req), before, after, sw), b.takeover ?? []);
  });
  // The grant editor's preview (docs/authorization.md#owner-enforcement): the exact operations the delegation permits, from
  // the policy service's own mapping, checked like a save and saved nowhere; and what stays refused whatever is delegated.
  api.post('/api/users/:id/grants/preview', async (req) => {
    // Read against the grants as proposed (and the saved folder grants): a folder the save would leave hidden shows why.
    const pb = body(grantsBody, req), rows = users.previewGrants(idOf(req), pb.grants);
    const swPlan = switchPreview ? switchPreview(idOf(req), rows as unknown as GrantView[], { into: pb.into ?? null, move: pb.move ?? 'none' }) : [];
    const walled = users.walledParts(idOf(req));
    const takeover = users.takeovers(idOf(req), rows);
    if (!ownerScope) return { grants: [], never: NEVER, switch: swPlan, walled, takeover };
    const scope = ownerScope.previewScope(idOf(req), { grants: rows });
    return { grants: rows.map((r) => ({ ...ownerScope.describe(idOf(req), r, scope), collab_words: db ? collabWords(db, r, !!users.get(idOf(req)).external) : [] })), never: NEVER, switch: swPlan, walled, takeover };
  });
  // Folder grants (§1.2a): vault folders without a project, Read or Contribute.
  api.get('/api/users/:id/folder-grants', async (req) => ({ folder_grants: users.get(idOf(req)).folder_grants }));
  const fmode = z.enum(['read', 'contribute']);
  const folderGrant = z.object({ path: z.string().min(1).max(1024), mode: fmode.optional(), may_export: z.boolean().optional(),
    delegation: z.object({ folders: z.array(z.object({ path: z.string().min(1).max(1024), mode: fmode }).strict()).max(50).optional() }).strict().optional() }).strict();
  const folderGrantsBody = z.object({ grants: z.array(folderGrant).max(200) }).strict();
  api.put('/api/users/:id/folder-grants', async (req) => users.setFolderGrants(idOf(req), body(folderGrantsBody, req).grants, actor(req)));
  // Who reaches a vault folder, from the same MemberScope that enforces every member read and write; and the marks the folder picker draws for a person.
  if (db) {
    api.get('/api/vault/people', async (req) => ({ people: peopleAt(db, String((req.query as { path?: string }).path ?? '')) }));
    api.get('/api/users/:id/folder-marks', async (req) => { users.get(idOf(req)); return folderMarks(db, idOf(req)); });
  }
  // The same preview for folder grants: what each grant's agents may do in its folders, Contribute only under a Contribute grant.
  api.post('/api/users/:id/folder-grants/preview', async (req) => {
    const rows = users.previewFolderGrants(idOf(req), body(folderGrantsBody, req).grants);
    if (!ownerScope) return { folder_grants: [], never: NEVER };
    const scope = ownerScope.previewScope(idOf(req), { folderGrants: rows });
    return { folder_grants: rows.map((r) => ownerScope.describeFolder(r, scope)), never: NEVER };
  });
}
