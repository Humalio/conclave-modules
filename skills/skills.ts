/**
 * Skills (docs/skills.md): one library per project, approved versions stored in the blob store with per-file hashes, who
 * gets each skill, the per-agent manifest the connector receives at check-in (names, versions and hashes, never content),
 * the download that serves a file only to an agent that gets the skill, and what the connector reports back.
 */
import {
  type Db, tx, type Audit, type Actor, type VaultStore, KeyError, randomToken, sha256Hex, ScanBudgetExceeded, type ScanBudget,
} from '../modules/api.js';
import { SKILL_NAME, SKILL_LIMITS, type Package, type SkillFileKind } from './package.js';
import { SkillSuggestions } from './suggestions.js';

export type SkillOrigin = 'upload' | 'console' | 'copy' | 'suggestion';
export type AssignMode = 'off' | 'all' | 'some';
export type InstallState = 'installed' | 'quarantined' | 'removed' | 'refused';
export interface SkillRow {
  id: string; project_id: string | null; name: string; description: string; status: 'active' | 'archived'; current_version: number | null;
  source_skill_id: string | null; source_version: number | null; source_project_id: string | null; assign_version: number;
  created_by_kind: string; created_by_id: string | null; created_at: number; updated_at: number;
}
interface VersionRow {
  skill_id: string; version: number; status: 'draft' | 'approved' | 'discarded'; origin: SkillOrigin; package_hash: string; file_count: number; total_bytes: number;
  description: string; note: string | null; suggestion_id: string | null; created_by_kind: string; created_by_id: string | null; created_at: number; approved_by_id: string | null; approved_at: number | null;
}
interface FileRow { path: string; blob_hash: string; size: number; kind: SkillFileKind }
export interface ManifestSkill { skill_id: string; name: string; folder: string; version: number; package_hash: string; files: { path: string; sha256: string; size: number }[]; restore_at: number | null }
export interface ManifestAgent { agent_id: string; client: 'claude' | 'hermes' | 'codex' | null; digest: string; skills: ManifestSkill[] }
export interface SkillsManifest { module: 'on' | 'off'; agents: ManifestAgent[] }
export interface SkillReport { agent_id: string; skill_id: string; version: number; state: InstallState; reason?: string; files?: string[] }

export interface SkillsDeps {
  db: Db; audit: Audit; store: VaultStore;
  /** Whether the Skills module is on on the hub. */
  moduleOn(): boolean;
  /** The modules a live team of this agent turned off. */
  offForAgent(agentId: string): Set<string>;
  /** An ordinary notice to an agent, read at its next turn. */
  notify(agentId: string, kind: string, text: string): void;
  /** The leak guard: a non-null answer means the text holds something shaped like a Conclave key. With a budget it throws ScanBudgetExceeded rather than go past it. */
  scanKeys?(text: string, budget?: ScanBudget): unknown;
  now?: () => number;
}

const LIVE = "t.status NOT IN ('done','stopped')";
const who = (a: Actor) => ({ kind: a.kind === 'admin' ? 'operator' : a.kind, id: a.id });

export class Skills {
  constructor(private readonly d: SkillsDeps) {}
  private proposals?: SkillSuggestions;
  /** Agents' suggestions (suggestions.ts): they reach the library only as drafts the operator accepted. */
  get suggestions(): SkillSuggestions { return (this.proposals ??= new SkillSuggestions(this.d, this)); }
  private get db() { return this.d.db; }
  private now() { return this.d.now?.() ?? Date.now(); }

  // ───── reading ─────
  private skill(id: string): SkillRow {
    const s = this.db.prepare('SELECT * FROM skills WHERE id=?').get(id) as SkillRow | undefined;
    if (!s) throw new KeyError('not_found', 'There is no such skill.');
    return s;
  }
  private active(id: string): SkillRow {
    const s = this.skill(id);
    if (s.status !== 'active') throw new KeyError('invalid_state', `The skill ${s.name} is archived.`);
    return s;
  }
  private versionRow(id: string, v: number): VersionRow {
    const r = this.db.prepare('SELECT * FROM skill_versions WHERE skill_id=? AND version=?').get(id, v) as VersionRow | undefined;
    if (!r) throw new KeyError('not_found', `This skill has no version ${v}.`);
    return r;
  }
  private files(id: string, v: number): FileRow[] {
    return this.db.prepare('SELECT path, blob_hash, size, kind FROM skill_files WHERE skill_id=? AND version=? ORDER BY path').all(id, v) as unknown as FileRow[];
  }
  private project(id: string): { id: string; name: string } {
    const p = this.db.prepare('SELECT id, name FROM projects WHERE id=?').get(id) as { id: string; name: string } | undefined;
    if (!p) throw new KeyError('not_found', 'There is no such project.');
    return p;
  }
  private assignments(id: string): { scope: 'all' | 'team' | 'agent'; target_id: string }[] {
    return this.db.prepare('SELECT scope, target_id FROM skill_assignments WHERE skill_id=? ORDER BY scope, target_id').all(id) as never;
  }
  private modeOf(rows: { scope: string }[]): AssignMode { return rows.length === 0 ? 'off' : rows.some((r) => r.scope === 'all') ? 'all' : 'some'; }

  /** The agents of a project's live teams, with the teams each is in (the only agents a skill can reach). */
  private projectAgents(projectId: string | null): Map<string, Set<string>> {
    const rows = this.db.prepare(`SELECT DISTINCT m.agent_id a, t.id t FROM team_members m JOIN teams t ON t.id=m.team_id AND ${LIVE}
      WHERE (? IS NULL OR t.project_id=?) AND m.removed_at IS NULL`).all(projectId,projectId) as { a: string; t: string }[];
    const out = new Map<string, Set<string>>();
    if (projectId === null) {
      for (const { id } of this.db.prepare("SELECT id FROM agents WHERE status='active'").all() as { id:string }[]) out.set(id,new Set());
    }
    for (const r of rows) (out.get(r.a) ?? out.set(r.a, new Set()).get(r.a)!).add(r.t);
    return out;
  }
  /** The skills an agent is offered now, oldest first, and which win their name (docs/skills.md, "Same name in two projects"). */
  private offered(agentId: string): { gets: SkillRow[]; beaten: { skill: SkillRow; by: SkillRow }[] } {
    const none = { gets: [], beaten: [] };
    if (!this.d.moduleOn() || this.clientOf(agentId) === null || this.d.offForAgent(agentId).has('skills')) return none;
    const rows = this.db.prepare(`WITH member_teams AS (
        SELECT t.id,t.project_id FROM team_members m JOIN teams t ON t.id=m.team_id AND ${LIVE} WHERE m.agent_id=? AND m.removed_at IS NULL
      ) SELECT s.* FROM skills s WHERE s.status='active' AND s.current_version IS NOT NULL
      AND (s.project_id IS NULL OR s.project_id IN (SELECT project_id FROM member_teams))
      AND EXISTS (SELECT 1 FROM skill_assignments a WHERE a.skill_id=s.id AND (a.scope='all'
        OR (a.scope='team' AND a.target_id IN (SELECT id FROM member_teams)) OR (a.scope='agent' AND a.target_id=?)))
      ORDER BY s.created_at,s.id`).all(agentId,agentId) as unknown as SkillRow[];
    const gets: SkillRow[] = [], beaten: { skill: SkillRow; by: SkillRow }[] = [], byName = new Map<string, SkillRow>();
    for (const x of rows) { const w = byName.get(x.name); if (w) beaten.push({ skill: x, by: w }); else { byName.set(x.name, x); gets.push(x); } }
    return { gets, beaten };
  }
  /** The agents a skill is assigned to and could reach, before the same-name rule: members of its project's live teams it is chosen for. */
  private chosen(s: SkillRow): string[] {
    if (s.status !== 'active' || s.current_version === null || !this.d.moduleOn()) return [];
    const rows = this.assignments(s.id);
    if (!rows.length) return [];
    const all = rows.some((r) => r.scope === 'all');
    const teams = new Set(rows.filter((r) => r.scope === 'team').map((r) => r.target_id));
    const singles = new Set(rows.filter((r) => r.scope === 'agent').map((r) => r.target_id));
    return [...this.projectAgents(s.project_id)].filter(([a, inTeams]) => all || singles.has(a) || [...inTeams].some((t) => teams.has(t))).map(([a]) => a).sort();
  }
  /** Who gets a skill now, and who it leaves out because an older skill of the same name wins. Codex is left out separately. */
  private reach(id: string): { recipients: string[]; leftOut: { agent: string; by: SkillRow }[] } {
    const s = this.skill(id), recipients: string[] = [], leftOut: { agent: string; by: SkillRow }[] = [];
    for (const a of this.chosen(s)) {
      const o = this.offered(a);
      if (o.gets.some((x) => x.id === id)) recipients.push(a);
      else { const b = o.beaten.find((x) => x.skill.id === id); if (b) leftOut.push({ agent: a, by: b.by }); }
    }
    return { recipients, leftOut };
  }
  recipients(id: string): string[] { return this.reach(id).recipients; }
  private clientOf(agentId: string): 'claude' | 'hermes' | null {
    const c = (this.db.prepare('SELECT client FROM agents WHERE id=?').get(agentId) as { client: string | null } | undefined)?.client ?? null;
    return c === null || c === 'claude' ? 'claude' : c === 'hermes' ? 'hermes' : null;
  }
  private label(agentId: string): string { return (this.db.prepare('SELECT label FROM agents WHERE id=?').get(agentId) as { label: string } | undefined)?.label ?? agentId; }

  /** Skill calls the connectors counted for this skill from the agents it reaches: this week's and the total, by agent. Only agents the skill reaches count; a client that cannot report skill use adds none. */
  private usage(s: SkillRow): { week: number; total: number; by_agent: { agent_id: string; label: string; week: number; total: number }[] } {
    const since = new Date(this.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const pick = this.db.prepare('SELECT COALESCE(SUM(calls),0) total, COALESCE(SUM(CASE WHEN day>=? THEN calls ELSE 0 END),0) week FROM connector_skill_usage WHERE agent_id=? AND skill=?');
    // The copy the hub delivers is the folder conclave-<name>; a bare <name> is a different, local copy and is not counted.
    const delivered = `conclave-${s.name}`;
    const by = this.recipients(s.id).map((agent_id) => {
      const r = pick.get(since, agent_id, delivered) as { total: number; week: number };
      return { agent_id, label: this.label(agent_id), week: r.week, total: r.total };
    }).filter((r) => r.total > 0).sort((a, b) => b.week - a.week || b.total - a.total);
    return { week: by.reduce((n, r) => n + r.week, 0), total: by.reduce((n, r) => n + r.total, 0), by_agent: by };
  }

  private summary(s: SkillRow) {
    const rows = this.assignments(s.id), mode = this.modeOf(rows);
    const draft = this.db.prepare("SELECT version, package_hash, created_at FROM skill_versions WHERE skill_id=? AND status='draft' ORDER BY version DESC LIMIT 1").get(s.id) as { version: number; package_hash: string; created_at: number } | undefined;
    const quarantined = (this.db.prepare("SELECT COUNT(*) n FROM skill_installs WHERE skill_id=? AND state='quarantined'").get(s.id) as { n: number }).n;
    return {
      id: s.id, project_id: s.project_id, name: s.name, folder: `conclave-${s.name}`, description: s.description, status: s.status, current_version: s.current_version,
      latest_draft: draft ? { version: draft.version, package_hash: draft.package_hash, created_at: draft.created_at } : null,
      source: s.source_skill_id ? { skill_id: s.source_skill_id, version: s.source_version, project_id: s.source_project_id } : null,
      assigned: { mode, teams: rows.filter((r) => r.scope === 'team').length, agents: rows.filter((r) => r.scope === 'agent').length },
      reach: this.recipients(s.id).length, quarantined, assign_version: s.assign_version, usage: this.usage(s), created_at: s.created_at, updated_at: s.updated_at,
    };
  }
  list(projectId: string | null | undefined, includeArchived = false) {
    if (projectId != null) this.project(projectId);
    const filter = projectId === undefined ? [] : ['project_id IS ?'];
    if (!includeArchived) filter.push("status='active'");
    const query = this.db.prepare(`SELECT * FROM skills ${filter.length ? 'WHERE ' + filter.join(' AND ') : ''} ORDER BY name, project_id`);
    const rows = query.all(...(projectId === undefined ? [] : [projectId])) as unknown as SkillRow[];
    return { skills: rows.map((s) => this.summary(s)), module_on: this.d.moduleOn() };
  }
  get(id: string) {
    const s = this.skill(id);
    const suggester = (sid: string | null) => { const a = sid ? (this.db.prepare('SELECT agent_id FROM skill_suggestions WHERE id=?').get(sid) as { agent_id: string } | undefined)?.agent_id : undefined; return a ? { id: a, label: this.label(a) } : null; };
    const versions = (this.db.prepare('SELECT * FROM skill_versions WHERE skill_id=? ORDER BY version DESC').all(id) as unknown as VersionRow[]).map((v) => ({
      version: v.version, status: v.status, origin: v.origin, package_hash: v.package_hash, file_count: v.file_count, total_bytes: v.total_bytes, note: v.note,
      suggestion_id: v.suggestion_id, suggested_by: suggester(v.suggestion_id), created_by: { kind: v.created_by_kind, id: v.created_by_id }, created_at: v.created_at, approved_at: v.approved_at, current: v.version === s.current_version,
    }));
    const teamName = this.db.prepare('SELECT name FROM teams WHERE id=?');
    const assignments = this.assignments(id).map((r) => ({ scope: r.scope, target_id: r.target_id || null,
      label: r.scope === 'all' ? 'All teams' : r.scope === 'team' ? (teamName.get(r.target_id) as { name: string } | undefined)?.name ?? r.target_id : this.label(r.target_id) }));
    const installs = (this.db.prepare('SELECT machine_id, agent_id, version, state, reason, files, reported_at, restore_at FROM skill_installs WHERE skill_id=? ORDER BY agent_id, machine_id').all(id) as { machine_id: string; agent_id: string; version: number; state: string; reason: string | null; files: string; reported_at: number; restore_at: number | null }[])
      .map((r) => ({ ...r, files: JSON.parse(r.files) as string[], agent: this.label(r.agent_id), pc: (this.db.prepare('SELECT name FROM machines WHERE id=?').get(r.machine_id) as { name: string } | undefined)?.name ?? r.machine_id }));
    const agents = this.projectAgents(s.project_id), reach = this.reach(id);
    const projectName = (p: string | null) => p === null ? 'Hub library'
      : (this.db.prepare('SELECT name FROM projects WHERE id=?').get(p) as { name: string } | undefined)?.name ?? p;
    return { ...this.summary(s), versions, assignments, installs, recipients: reach.recipients.map((a) => ({ id: a, label: this.label(a), client: this.clientOf(a) })),
      left_out: reach.leftOut.map((x) => ({ id: x.agent, label: this.label(x.agent), skill_id: x.by.id, project_id: x.by.project_id,
        reason: `Gets the skill ${x.by.name} from the project ${projectName(x.by.project_id)} instead: when two projects have a skill of the same name, the older one wins.` })),
      codex_left_out: [...agents.keys()].filter((a) => this.clientOf(a) === null).map((a) => ({ id: a, label: this.label(a) })) };
  }
  /** A version's files with the full text of every text file (the approval screen shows every non-Markdown file in full), and the change against another version. */
  async version(id: string, v: number, against?: number) {
    this.skill(id);
    const row = this.versionRow(id, v), files = this.files(id, v);
    const base = against === undefined ? null : new Map(this.files(id, this.versionRow(id, against).version).map((f) => [f.path, f]));
    const out = [];
    for (const f of files) {
      const text = f.kind === 'image' ? null : (await this.d.store.getBlob(f.blob_hash))?.toString('utf8') ?? null;
      const prev = base?.get(f.path);
      out.push({ path: f.path, size: f.size, kind: f.kind, sha256: f.blob_hash, text, ...(base ? { change: !prev ? 'added' : prev.blob_hash === f.blob_hash ? 'same' : 'changed' } : {}) });
    }
    const removed = base ? [...base.keys()].filter((p) => !files.some((f) => f.path === p)) : [];
    return { skill_id: id, version: v, status: row.status, origin: row.origin, package_hash: row.package_hash, note: row.note, file_count: row.file_count, total_bytes: row.total_bytes,
      files: out, ...(base ? { against, removed } : {}), not_markdown: files.filter((f) => f.kind !== 'markdown').map((f) => f.path) };
  }
  async fileBytes(id: string, v: number, path: string): Promise<{ bytes: Buffer; kind: SkillFileKind; sha256: string }> {
    this.skill(id); this.versionRow(id, v);
    const f = this.files(id, v).find((x) => x.path === path);
    const bytes = f ? await this.d.store.getBlob(f.blob_hash) : null;
    if (!f || !bytes) throw new KeyError('not_found', 'There is no such file in this version.');
    return { bytes, kind: f.kind, sha256: f.blob_hash };
  }

  // ───── writing ─────
  /** Refuses a package with a text file shaped like a Conclave key (docs/skills.md, "No keys"). */
  checkKeys(pkg: Package) {
    if (!this.d.scanKeys) return;
    // One allowance for the whole package: each key-shaped piece costs a lookup, so a file packed with them would hold up the hub.
    const budget = { left: SKILL_LIMITS.keyLookups };
    const problems: string[] = [];
    for (const f of pkg.files) {
      if (f.kind === 'image') continue;
      try {
        if (this.d.scanKeys(f.bytes.toString('utf8'), budget)) problems.push(`${f.path} contains something shaped like a Conclave key or a private key; remove it.`);
      } catch (e) {
        if (!(e instanceof ScanBudgetExceeded)) throw e;
        problems.push(`${f.path} has too much text shaped like a Conclave key to check; remove it.`);
        break;
      }
    }
    if (problems.length) throw new KeyError('invalid_argument', problems.length === 1 ? problems[0]! : `The package was refused: ${problems.length} problems.`, { problems });
  }
  /** Stores the package's files in the blob store; done before any row that names them is written. */
  async storeFiles(pkg: Package) { for (const f of pkg.files) await this.d.store.putBlob(f.bytes, SKILL_LIMITS.fileBytes); }
  /** The version and its file rows; the caller runs it inside a transaction, after storeFiles. */
  private insertVersion(id: string, pkg: Package, o: { origin: SkillOrigin; note?: string | null; actor: Actor; suggestionId?: string | null }): number {
    const now = this.now(), by = who(o.actor);
    const v = ((this.db.prepare('SELECT MAX(version) v FROM skill_versions WHERE skill_id=?').get(id) as { v: number | null }).v ?? 0) + 1;
    this.db.prepare(`INSERT INTO skill_versions(skill_id,version,status,origin,package_hash,file_count,total_bytes,description,note,suggestion_id,created_by_kind,created_by_id,created_at,approved_by_id,approved_at)
      VALUES (?,?,'draft',?,?,?,?,?,?,?,?,?,?,NULL,NULL)`).run(id, v, o.origin, pkg.packageHash, pkg.files.length, pkg.totalBytes, pkg.description, o.note ?? null, o.suggestionId ?? null, by.kind, by.id, now);
    const ins = this.db.prepare('INSERT INTO skill_files(skill_id,version,path,blob_hash,size,kind) VALUES (?,?,?,?,?,?)');
    for (const f of pkg.files) ins.run(id, v, f.path, f.sha256, f.size, f.kind);
    this.db.prepare('UPDATE skills SET updated_at=? WHERE id=?').run(now, id);
    return v;
  }
  assertName(name: string) {
    if (!SKILL_NAME.test(name)) throw new KeyError('invalid_argument', 'A skill name is 1 to 48 lowercase letters, digits and dashes, starting with a letter or digit.');
  }
  private assertFree(projectId: string | null, name: string) {
    if (this.db.prepare("SELECT 1 FROM skills WHERE project_id IS ? AND name=? AND status='active'").get(projectId, name)) throw new KeyError('conflict', `This library already has a skill named ${name}.`);
  }
  /** also: runs in the same transaction as the new version (an accepted suggestion closes there, or nothing is written). */
  async create(actor: Actor, b: { project_id: string | null; name: string; note?: string; pkg: Package; origin?: SkillOrigin; suggestionId?: string; also?: (skillId: string, version: number) => void }) {
    if (b.project_id !== null) this.project(b.project_id);
    this.assertName(b.name); this.assertFree(b.project_id, b.name);
    this.checkKeys(b.pkg);
    await this.storeFiles(b.pkg);
    const id = `skl_${randomToken(10)}`, now = this.now(), by = who(actor);
    const v = tx(this.db, () => {
      this.assertFree(b.project_id, b.name);
      this.db.prepare('INSERT INTO skills(id,project_id,name,description,created_by_kind,created_by_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id, b.project_id, b.name, b.pkg.description, by.kind, by.id, now, now);
      const first = this.insertVersion(id, b.pkg, { origin: b.origin ?? 'upload', note: b.note, actor, suggestionId: b.suggestionId ?? null });
      b.also?.(id, first);
      return first;
    });
    this.d.audit.event(actor, 'skill.create', { kind: 'skill', id }, { name: b.name, project_id: b.project_id });
    this.d.audit.event(actor, 'skill.version', { kind: 'skill', id }, { version: v, package_hash: b.pkg.packageHash, origin: b.origin ?? 'upload' });
    return this.get(id);
  }
  async addVersion(actor: Actor, id: string, b: { note?: string; origin?: SkillOrigin; pkg: Package; suggestionId?: string; also?: (skillId: string, version: number) => void }) {
    const s = this.active(id);
    const last = this.db.prepare("SELECT package_hash FROM skill_versions WHERE skill_id=? AND status<>'discarded' ORDER BY version DESC LIMIT 1").get(id) as { package_hash: string } | undefined;
    if (last?.package_hash === b.pkg.packageHash) throw new KeyError('invalid_state', 'This package is identical to the latest version; nothing to add.');
    this.checkKeys(b.pkg);
    await this.storeFiles(b.pkg);
    const v = tx(this.db, () => {
      const added = this.insertVersion(id, b.pkg, { origin: b.origin ?? 'upload', note: b.note, actor, suggestionId: b.suggestionId ?? null });
      b.also?.(id, added);
      return added;
    });
    this.d.audit.event(actor, 'skill.version', { kind: 'skill', id }, { version: v, package_hash: b.pkg.packageHash, origin: b.origin ?? 'upload' });
    return { ...this.get(s.id), added_version: v };
  }
  /** Approve a version: it becomes current, and every agent that gets the skill is told. The hash must be the one the screen showed. */
  approve(actor: Actor, id: string, v: number, packageHash: string) {
    const s = this.active(id), row = this.versionRow(id, v);
    if (row.status === 'discarded') throw new KeyError('invalid_state', `Version ${v} was discarded.`);
    if (row.package_hash !== packageHash) throw new KeyError('conflict', `Version ${v} is not the package you reviewed. Open it again before approving.`);
    if (row.status === 'approved' && s.current_version === v) return this.get(id);
    tx(this.db, () => {
      this.db.prepare("UPDATE skill_versions SET status='approved', approved_by_id=COALESCE(approved_by_id, ?), approved_at=COALESCE(approved_at, ?) WHERE skill_id=? AND version=?").run(actor.id, this.now(), id, v);
      this.db.prepare('UPDATE skills SET current_version=?, description=?, updated_at=? WHERE id=?').run(v, row.description, this.now(), id);
    });
    this.d.audit.event(actor, 'skill.approve', { kind: 'skill', id }, { version: v, package_hash: row.package_hash });
    for (const a of this.recipients(id)) this.d.notify(a, 'skill', s.current_version === null ? `The skill ${s.name} is now available to you.` : `The skill ${s.name} was updated to version ${v}; reload it before relying on it.`);
    return this.get(id);
  }
  /** Go back to an earlier approved version. */
  setCurrent(actor: Actor, id: string, v: number) {
    const row = this.versionRow(id, v);
    if (row.status !== 'approved') throw new KeyError('invalid_state', `Version ${v} was never approved; approve it first.`);
    return this.approve(actor, id, v, row.package_hash);
  }
  discard(actor: Actor, id: string, v: number) {
    this.active(id);
    const row = this.versionRow(id, v);
    if (row.status !== 'draft') throw new KeyError('invalid_state', `Only a draft can be discarded; version ${v} is ${row.status}.`);
    this.db.prepare("UPDATE skill_versions SET status='discarded' WHERE skill_id=? AND version=?").run(id, v);
    this.d.audit.event(actor, 'skill.version', { kind: 'skill', id }, { version: v, discarded: true });
    return this.get(id);
  }
  /** Replace who gets a skill. Teams must be live teams of its project, agents members of one; a stale base_version is refused. */
  setAssignments(actor: Actor, id: string, b: { mode: AssignMode; teams?: string[]; agents?: string[]; base_version: number }) {
    const s = this.active(id);
    if (b.base_version !== s.assign_version) throw new KeyError('conflict', 'Who gets this skill changed since you opened it. Open it again and make your change.');
    const teams = [...new Set(b.teams ?? [])], agents = [...new Set(b.agents ?? [])];
    if (b.mode !== 'some' && (teams.length || agents.length)) throw new KeyError('invalid_argument', 'Teams and agents are chosen only with mode "some".');
    if (b.mode === 'some' && !teams.length && !agents.length) throw new KeyError('invalid_argument', 'Choose at least one team or agent, or turn the skill off.');
    const live = new Set((this.db.prepare(`SELECT t.id FROM teams t WHERE (? IS NULL OR t.project_id=?) AND ${LIVE}`).all(s.project_id,s.project_id) as { id: string }[]).map((r) => r.id));
    const bad = teams.filter((t) => !live.has(t));
    if (bad.length) throw new KeyError('invalid_argument', `Choose live teams in this skill's scope: ${bad.join(', ')}.`);
    const members = this.projectAgents(s.project_id), strangers = agents.filter((a) => !members.has(a));
    if (strangers.length) throw new KeyError('invalid_argument', s.project_id === null
      ? 'Choose active agents on this hub.'
      : `Single agents can only be chosen from this project's teams; ${strangers.map((a) => this.label(a)).join(', ')} ${strangers.length === 1 ? 'is' : 'are'} not in one.`);
    const before = new Set(this.recipients(id)), now = this.now();
    tx(this.db, () => {
      this.db.prepare('DELETE FROM skill_assignments WHERE skill_id=?').run(id);
      const ins = this.db.prepare('INSERT INTO skill_assignments(skill_id,scope,target_id,created_by_id,created_at) VALUES (?,?,?,?,?)');
      if (b.mode === 'all') ins.run(id, 'all', '', actor.id, now);
      for (const t of teams) ins.run(id, 'team', t, actor.id, now);
      for (const a of agents) ins.run(id, 'agent', a, actor.id, now);
      this.db.prepare('UPDATE skills SET assign_version=assign_version+1, updated_at=? WHERE id=?').run(now, id);
    });
    this.d.audit.event(actor, b.mode === 'off' ? 'skill.remove' : 'skill.assign', { kind: 'skill', id }, { mode: b.mode, teams, agents });
    this.tellChange(s.name, before, new Set(this.recipients(id)));
    return this.get(id);
  }
  /** "Added" is told at once; "removed" waits for the PC's report that the copy is gone (see report). */
  private tellChange(name: string, before: Set<string>, after: Set<string>) {
    for (const a of after) if (!before.has(a)) this.d.notify(a, 'skill', `The skill ${name} is now available to you.`);
  }
  /** Copy to project: an independent copy whose version 1 is the source's current version, approved, off, with its source recorded. */
  async copy(actor: Actor, id: string, projectId: string) {
    const s = this.active(id);
    if (s.current_version === null) throw new KeyError('invalid_state', `The skill ${s.name} has no approved version to copy yet.`);
    if (projectId === s.project_id) throw new KeyError('invalid_argument', 'Choose another project; the skill is already in this one.');
    this.project(projectId); this.assertFree(projectId, s.name);
    const v = this.versionRow(id, s.current_version), files = this.files(id, v.version);
    const nid = `skl_${randomToken(10)}`, now = this.now(), by = who(actor);
    tx(this.db, () => {
      this.db.prepare('INSERT INTO skills(id,project_id,name,description,current_version,source_skill_id,source_version,source_project_id,created_by_kind,created_by_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(nid, projectId, s.name, v.description, 1, id, v.version, s.project_id, by.kind, by.id, now, now);
      this.db.prepare(`INSERT INTO skill_versions(skill_id,version,status,origin,package_hash,file_count,total_bytes,description,note,created_by_kind,created_by_id,created_at,approved_by_id,approved_at)
        VALUES (?,1,'approved','copy',?,?,?,?,?,?,?,?,?,?)`).run(nid, v.package_hash, v.file_count, v.total_bytes, v.description, `Copied from version ${v.version}`, by.kind, by.id, now, by.id, now);
      const ins = this.db.prepare('INSERT INTO skill_files(skill_id,version,path,blob_hash,size,kind) VALUES (?,1,?,?,?,?)');
      for (const f of files) ins.run(nid, f.path, f.blob_hash, f.size, f.kind);
    });
    this.d.audit.event(actor, 'skill.create', { kind: 'skill', id: nid }, { name: s.name, project_id: projectId, source: { skill_id: id, version: v.version, project_id: s.project_id } });
    this.d.audit.event(actor, 'skill.approve', { kind: 'skill', id: nid }, { version: 1, package_hash: v.package_hash, copy: true });
    return this.get(nid);
  }
  /** Archive: nobody gets it any more (installed copies are removed); the library keeps it. */
  archive(actor: Actor, id: string) {
    this.active(id);
    tx(this.db, () => {
      this.db.prepare('DELETE FROM skill_assignments WHERE skill_id=?').run(id);
      this.db.prepare("UPDATE skills SET status='archived', assign_version=assign_version+1, updated_at=? WHERE id=?").run(this.now(), id);
    });
    this.d.audit.event(actor, 'skill.remove', { kind: 'skill', id }, { archived: true });
    return this.get(id);
  }
  /** Restore for a quarantined install: the connector writes the approved version again at its next check-in. */
  restoreInstall(actor: Actor, id: string, machineId: string, agentId: string) {
    this.active(id);
    const r = this.db.prepare('SELECT state FROM skill_installs WHERE skill_id=? AND machine_id=? AND agent_id=?').get(id, machineId, agentId) as { state: string } | undefined;
    if (!r) throw new KeyError('not_found', 'That PC has not reported this skill for this agent.');
    if (r.state !== 'quarantined') throw new KeyError('invalid_state', 'Only a copy that was set aside can be restored.');
    this.db.prepare('UPDATE skill_installs SET restore_at=? WHERE skill_id=? AND machine_id=? AND agent_id=?').run(this.now(), id, machineId, agentId);
    this.d.audit.event(actor, 'skill.restore', { kind: 'skill', id }, { machine_id: machineId, agent_id: agentId });
    return this.get(id);
  }

  // ───── the connector ─────
  /** The skills one agent gets now, as manifest entries. */
  private skillsOf(agentId: string, machineId: string): ManifestSkill[] {
    const restore = this.db.prepare("SELECT restore_at FROM skill_installs WHERE skill_id=? AND machine_id=? AND agent_id=? AND state='quarantined'");
    return this.offered(agentId).gets.map((s) => {
      const v = this.versionRow(s.id, s.current_version!);
      return { skill_id: s.id, name: s.name, folder: `conclave-${s.name}`, version: v.version, package_hash: v.package_hash,
        files: this.files(s.id, v.version).map((f) => ({ path: f.path, sha256: f.blob_hash, size: f.size })),
        restore_at: (restore.get(s.id, machineId, agentId) as { restore_at: number | null } | undefined)?.restore_at ?? null };
    }).sort((a, b) => (a.folder < b.folder ? -1 : 1));
  }
  /** Agents this PC reported as holding a skill copy (installed or set aside), whatever their key or team is now. */
  private holders(machineId: string): string[] {
    return (this.db.prepare("SELECT DISTINCT agent_id a FROM skill_installs WHERE machine_id=? AND state IN ('installed','quarantined','refused')").all(machineId) as { a: string }[]).map((r) => r.a);
  }
  private manifestClient(agentId: string): ManifestAgent['client'] {
    const row = this.db.prepare('SELECT client FROM agents WHERE id=?').get(agentId) as { client: string | null } | undefined;
    if (!row) return null;
    return this.clientOf(agentId) ?? (row.client === 'codex' ? 'codex' : null);
  }
  /**
   * The manifest for one PC at check-in: every agent of the PC on Claude or Hermes with the skills it should have now, and,
   * with an empty list, every agent this PC still holds a copy for (a revoked key, a finished team, a client now Codex), so the connector removes it.
   */
  manifest(machineId: string, agents: string[], locked: boolean): SkillsManifest {
    if (!this.d.moduleOn()) return { module: 'off', agents: [] };
    if (locked) return { module: 'on', agents: [] };
    const own = new Set(agents), held = new Set(this.holders(machineId)), out: ManifestAgent[] = [];
    for (const a of [...new Set([...agents, ...held])].sort()) {
      const client = this.manifestClient(a);
      const mine = own.has(a) && (client === 'claude' || client === 'hermes');
      if (!mine && !held.has(a)) continue;
      const skills = mine ? this.skillsOf(a, machineId) : [];
      const digest = `sha256:${sha256Hex(Buffer.from(skills.map((s) => `${s.folder}\0${s.version}\0${s.package_hash}\n`).join(''), 'utf8'))}`;
      out.push({ agent_id: a, client, digest, skills });
    }
    return { module: 'on', agents: out };
  }
  /** A file for an agent of this PC, only while the skill is in its manifest at that version. */
  async download(machineId: string, agents: Set<string>, agentId: string, skillId: string, version: number, path: string): Promise<{ bytes: Buffer; sha256: string } | { error: 'skill_not_assigned' | 'stale_manifest' | 'not_found'; message: string }> {
    const no = { error: 'skill_not_assigned' as const, message: 'This agent does not get this skill on this PC.' };
    if (!this.d.moduleOn() || !agents.has(agentId)) return no;
    const entry = this.skillsOf(agentId, machineId).find((s) => s.skill_id === skillId);
    if (!entry) return no;
    if (entry.version !== version) return { error: 'stale_manifest', message: `Version ${version} is no longer current; check in again.` };
    const f = entry.files.find((x) => x.path === path);
    const bytes = f ? await this.d.store.getBlob(f.sha256) : null;
    if (!f || !bytes) return { error: 'not_found', message: 'There is no such file in this skill.' };
    return { bytes, sha256: f.sha256 };
  }
  /**
   * What the connector reports. An event counts only for an agent of this PC's manifest and a skill that agent gets now or
   * already has a record of here. A quarantine is audited and shows in Needs you; a removal of a copy tells the agent.
   */
  report(machineId: string, agents: Set<string>, events: SkillReport[]): { accepted: number; ignored: number } {
    let accepted = 0;
    const now = this.now(), holders = new Set(this.holders(machineId));
    const prevOf = this.db.prepare('SELECT state FROM skill_installs WHERE machine_id=? AND agent_id=? AND skill_id=?');
    for (const e of events) {
      if (!agents.has(e.agent_id) && !holders.has(e.agent_id)) continue;
      const s = this.db.prepare('SELECT name FROM skills WHERE id=?').get(e.skill_id) as { name: string } | undefined;
      if (!s) continue;
      const prev = prevOf.get(machineId, e.agent_id, e.skill_id) as { state: string } | undefined;
      const gets = agents.has(e.agent_id) && this.offered(e.agent_id).gets.some((x) => x.id === e.skill_id);
      if (!prev && !gets) continue;
      this.db.prepare(`INSERT INTO skill_installs(machine_id,agent_id,skill_id,version,state,reason,files,reported_at,restore_at) VALUES (?,?,?,?,?,?,?,?,NULL)
        ON CONFLICT(machine_id,agent_id,skill_id) DO UPDATE SET version=excluded.version, state=excluded.state, reason=excluded.reason, files=excluded.files, reported_at=excluded.reported_at,
        restore_at=CASE WHEN excluded.state='quarantined' THEN skill_installs.restore_at ELSE NULL END`)
        .run(machineId, e.agent_id, e.skill_id, e.version, e.state, e.reason ?? null, JSON.stringify((e.files ?? []).slice(0, 64)), now);
      if (e.state === 'quarantined' && prev?.state !== 'quarantined') this.d.audit.event({ kind: 'system', id: null }, 'skill.quarantine', { kind: 'skill', id: e.skill_id }, { machine_id: machineId, agent_id: e.agent_id, version: e.version, files: (e.files ?? []).slice(0, 64), reason: e.reason ?? null });
      // Told only when no skill of that name is offered to the agent anywhere (not after a move to another PC, nor when an older same-name skill took over).
      if (e.state === 'removed' && (prev?.state === 'installed' || prev?.state === 'quarantined' || prev?.state === 'refused') && !this.offered(e.agent_id).gets.some((x) => x.name === s.name)) this.d.notify(e.agent_id, 'skill', `The skill ${s.name} was removed for you; don't rely on it any more.`);
      accepted++;
    }
    return { accepted, ignored: events.length - accepted };
  }
  /** The quarantined installs, for Needs you. */
  quarantined(): { skill_id: string; name: string; project_id: string; machine_id: string; agent_id: string; agent: string; version: number; reported_version: number; reason: string | null; files: string[]; reported_at: number; restore_at: number | null }[] {
    if (!this.d.moduleOn()) return [];
    const rows = this.db.prepare(`SELECT i.skill_id, s.name, s.project_id, s.current_version, i.machine_id, i.agent_id, i.version, i.reason, i.files, i.reported_at, i.restore_at FROM skill_installs i JOIN skills s ON s.id=i.skill_id
      WHERE i.state='quarantined' AND s.status='active' AND s.current_version IS NOT NULL ORDER BY i.reported_at`).all() as { skill_id: string; name: string; project_id: string; current_version: number; machine_id: string; agent_id: string; version: number; reason: string | null; files: string; reported_at: number; restore_at: number | null }[];
    const gets = new Map<string, Set<string>>();
    const getsOf = (a: string) => gets.get(a) ?? gets.set(a, new Set(this.offered(a).gets.map((x) => x.id))).get(a)!;
    const keyOn = this.db.prepare("SELECT 1 x FROM credentials WHERE kind='session_key' AND agent_id=? AND bound_machine_id=? AND status<>'revoked'");
    return rows.filter((r) => getsOf(r.agent_id).has(r.skill_id) && keyOn.get(r.agent_id, r.machine_id))
      .map(({ current_version, version, ...r }) => ({ ...r, version: current_version, reported_version: version, files: JSON.parse(r.files) as string[], agent: this.label(r.agent_id) }));
  }
}
