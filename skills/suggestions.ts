/**
 * Skill suggestions (docs/skills.md, "Suggestions"): an agent proposes a new skill, or a change to one, in a project it
 * works in: the whole package and a reason. Only the operator decides. Accepting makes a draft version, which still needs the
 * ordinary approval; declining tells the agent why. Nothing here approves a version or changes who gets a skill.
 */
import { type Db, tx, type Actor, KeyError, randomToken } from '../modules/api.js';
import { checkPackage, packageFromBody, type SkillFileKind } from './package.js';
import type { Skills, SkillsDeps } from './skills.js';

export type SuggestionStatus = 'open' | 'accepted' | 'declined' | 'withdrawn';
export const SUGGEST_LIMITS = { reason: 2000, note: 1000, openPerAgent: 10 } as const;
export interface SuggestInput { project?: string; name: string; reason: string; task_id?: string; files?: { path: string; text?: string; base64?: string }[]; zip?: string }
interface Row {
  id: string; project_id: string; skill_id: string | null; base_version: number | null; name: string; agent_id: string; task_id: string | null; note: string | null; status: SuggestionStatus;
  package_hash: string; decided_by_id: string | null; decided_at: number | null; decision_note: string | null; result_version: number | null; created_at: number;
}
interface FileRow { path: string; blob_hash: string; size: number; kind: SkillFileKind }
export type SuggestionChange = Record<'added' | 'changed' | 'removed' | 'same', number>;

const LIVE = "t.status NOT IN ('done','stopped')";

export class SkillSuggestions {
  constructor(private readonly d: SkillsDeps, private readonly skills: Skills) {}
  private get db(): Db { return this.d.db; }
  private now() { return this.d.now?.() ?? Date.now(); }

  private row(id: string): Row {
    const r = this.db.prepare('SELECT * FROM skill_suggestions WHERE id=?').get(id) as Row | undefined;
    if (!r) throw new KeyError('not_found', 'There is no such skill suggestion.');
    return r;
  }
  private files(id: string): FileRow[] {
    return this.db.prepare('SELECT path, blob_hash, size, kind FROM skill_suggestion_files WHERE suggestion_id=? ORDER BY path').all(id) as unknown as FileRow[];
  }
  private versionFiles(skillId: string, v: number): FileRow[] {
    return this.db.prepare('SELECT path, blob_hash, size, kind FROM skill_files WHERE skill_id=? AND version=? ORDER BY path').all(skillId, v) as unknown as FileRow[];
  }
  /** What a suggestion changes against its base, file by file. */
  private changes(r: Row): SuggestionChange {
    const was = new Map((r.skill_id && r.base_version ? this.versionFiles(r.skill_id, r.base_version) : []).map((f) => [f.path, f.blob_hash]));
    const out: SuggestionChange = { added: 0, changed: 0, removed: 0, same: 0 };
    for (const f of this.files(r.id)) { const h = was.get(f.path); out[h === undefined ? 'added' : h === f.blob_hash ? 'same' : 'changed']++; was.delete(f.path); }
    out.removed = was.size;
    return out;
  }
  private label(agentId: string): string { return (this.db.prepare('SELECT label FROM agents WHERE id=?').get(agentId) as { label: string } | undefined)?.label ?? agentId; }

  /** The projects an agent may suggest skills in: those of the live teams it is a member of. */
  private projectsOf(agentId: string): { id: string; key: string | null; name: string }[] {
    return this.db.prepare(`SELECT DISTINCT p.id, p.key, p.name FROM team_members m JOIN teams t ON t.id=m.team_id AND ${LIVE} JOIN projects p ON p.id=t.project_id
      WHERE m.agent_id=? AND m.removed_at IS NULL ORDER BY p.created_at, p.id`).all(agentId) as unknown as { id: string; key: string | null; name: string }[];
  }
  private projectFor(agentId: string, wanted: string | undefined): { id: string; name: string } {
    const mine = this.projectsOf(agentId), named = () => mine.map((p) => p.key ?? p.id).join(', ');
    if (!mine.length) throw new KeyError('denied', 'You are not in a live team of a project, so there is no project to suggest a skill for.');
    if (wanted === undefined) {
      if (mine.length > 1) throw new KeyError('invalid_argument', `You work in more than one project; say which with project (${named()}).`);
      return mine[0]!;
    }
    const p = mine.find((x) => x.id === wanted || x.key === wanted);
    if (!p) throw new KeyError('denied', `You can suggest skills only for a project you work in (${named()}).`);
    return p;
  }

  // ───── the agent ─────
  async submit(agentId: string, b: SuggestInput) {
    const project = this.projectFor(agentId, b.project);
    const reason = b.reason.trim();
    if (!reason) throw new KeyError('invalid_argument', 'Say why: the operator reads your reason before deciding.');
    if (reason.length > SUGGEST_LIMITS.reason) throw new KeyError('invalid_argument', `The reason is at most ${SUGGEST_LIMITS.reason} characters.`);
    if (this.d.scanKeys?.(reason)) throw new KeyError('invalid_argument', 'The reason contains something shaped like a Conclave key; remove it.');
    this.skills.assertName(b.name);
    const pkg = packageFromBody(b, b.name);
    this.skills.checkKeys(pkg);
    if (b.task_id !== undefined && !this.db.prepare('SELECT 1 FROM tasks k JOIN teams t ON t.id=k.team_id JOIN team_members m ON m.team_id=t.id AND m.agent_id=? AND m.removed_at IS NULL WHERE k.id=? AND t.project_id=?').get(agentId, b.task_id, project.id)) {
      throw new KeyError('invalid_argument', 'task_id is not a task of one of your teams in this project.');
    }
    const target = this.db.prepare("SELECT id, current_version FROM skills WHERE project_id=? AND name=? AND status='active'").get(project.id, b.name) as { id: string; current_version: number | null } | undefined;
    let base: number | null = null;
    if (target) {
      const latest = this.db.prepare("SELECT version, package_hash FROM skill_versions WHERE skill_id=? AND status<>'discarded' ORDER BY version DESC LIMIT 1").get(target.id) as { version: number; package_hash: string } | undefined;
      // With every draft discarded the newest one is still what a change is read against, so an existing skill always has a base.
      base = target.current_version ?? latest?.version ?? (this.db.prepare('SELECT MAX(version) v FROM skill_versions WHERE skill_id=?').get(target.id) as { v: number | null }).v;
      if (latest?.package_hash === pkg.packageHash) throw new KeyError('invalid_state', `This package is identical to version ${latest.version} of ${b.name}; there is nothing to suggest.`);
    }
    await this.skills.storeFiles(pkg);
    const id = `sks_${randomToken(10)}`, now = this.now();
    const replaced = tx(this.db, () => {
      // A new suggestion for the same skill replaces this agent's open one, so one skill never waits twice from one agent.
      const old = (this.db.prepare("SELECT id FROM skill_suggestions WHERE agent_id=? AND project_id=? AND name=? AND status='open'").all(agentId, project.id, b.name) as { id: string }[]).map((x) => x.id);
      for (const o of old) this.db.prepare("UPDATE skill_suggestions SET status='withdrawn', decided_at=? WHERE id=?").run(now, o);
      const open = (this.db.prepare("SELECT COUNT(*) n FROM skill_suggestions WHERE agent_id=? AND status='open'").get(agentId) as { n: number }).n;
      if (open >= SUGGEST_LIMITS.openPerAgent) throw new KeyError('invalid_state', `You have ${open} suggestions waiting for the operator; wait for a decision before suggesting more.`);
      this.db.prepare(`INSERT INTO skill_suggestions(id,project_id,skill_id,base_version,name,agent_id,task_id,note,status,package_hash,created_at) VALUES (?,?,?,?,?,?,?,?,'open',?,?)`)
        .run(id, project.id, target?.id ?? null, base, b.name, agentId, b.task_id ?? null, reason, pkg.packageHash, now);
      const ins = this.db.prepare('INSERT INTO skill_suggestion_files(suggestion_id,path,blob_hash,size,kind) VALUES (?,?,?,?,?)');
      for (const f of pkg.files) ins.run(id, f.path, f.sha256, f.size, f.kind);
      return old;
    });
    this.d.audit.event({ kind: 'agent', id: agentId }, 'skill.suggest', { kind: 'skill_suggestion', id }, { name: b.name, project_id: project.id, skill_id: target?.id ?? null, base_version: base, package_hash: pkg.packageHash, ...(replaced.length ? { replaces: replaced } : {}) });
    return { id, project_id: project.id, project: project.name, name: b.name, new_skill: !target, base_version: base, package_hash: pkg.packageHash, changes: this.changes(this.row(id)), replaced };
  }

  // ───── the operator ─────
  private summary(r: Row) {
    const s = r.skill_id ? this.db.prepare('SELECT status, current_version FROM skills WHERE id=?').get(r.skill_id) as { status: string; current_version: number | null } | undefined : undefined;
    const task = r.task_id ? this.db.prepare('SELECT id, title, team_id FROM tasks WHERE id=?').get(r.task_id) as { id: string; title: string; team_id: string } | undefined : undefined;
    const size = this.db.prepare('SELECT COUNT(*) n, COALESCE(SUM(size),0) b FROM skill_suggestion_files WHERE suggestion_id=?').get(r.id) as { n: number; b: number };
    return {
      id: r.id, project_id: r.project_id, project: (this.db.prepare('SELECT name FROM projects WHERE id=?').get(r.project_id) as { name: string } | undefined)?.name ?? r.project_id,
      skill_id: r.skill_id, name: r.name,
      // A suggestion for a new skill has no base, also after accepting it gave it the new skill's id.
      new_skill: r.base_version === null, base_version: r.base_version, current_version: s?.current_version ?? null, skill_status: s?.status ?? null,
      agent: { id: r.agent_id, label: this.label(r.agent_id) }, task: task ?? null, note: r.note ?? '', status: r.status, package_hash: r.package_hash, file_count: size.n, total_bytes: size.b, changes: this.changes(r),
      created_at: r.created_at, decided_at: r.decided_at, decision_note: r.decision_note, result_version: r.result_version,
    };
  }
  list(projectId: string, status?: SuggestionStatus) {
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new KeyError('not_found', 'There is no such project.');
    const rows = this.db.prepare(`SELECT * FROM skill_suggestions WHERE project_id=? ${status ? 'AND status=?' : ''} ORDER BY created_at DESC, id LIMIT 200`).all(...(status ? [projectId, status] : [projectId])) as unknown as Row[];
    return { suggestions: rows.map((r) => this.summary(r)) };
  }
  private async text(f: FileRow): Promise<string | null> { return f.kind === 'image' ? null : (await this.d.store.getBlob(f.blob_hash))?.toString('utf8') ?? null; }
  /** One suggestion with every file in full and the change against its base version; the base's files carry the earlier text. */
  async get(id: string) {
    const r = this.row(id);
    // The base is the version the suggestion changes; a new skill has none.
    const before = r.skill_id && r.base_version !== null ? this.versionFiles(r.skill_id, r.base_version) : null;
    const was = new Map((before ?? []).map((f) => [f.path, f]));
    const mine = this.files(id), files = [];
    for (const f of mine) {
      const prev = was.get(f.path);
      files.push({ path: f.path, size: f.size, kind: f.kind, sha256: f.blob_hash, text: await this.text(f), ...(before ? { change: !prev ? 'added' : prev.blob_hash === f.blob_hash ? 'same' : 'changed' } : {}) });
    }
    let base = null;
    if (before) {
      const out = [];
      for (const f of before) out.push({ path: f.path, size: f.size, kind: f.kind, sha256: f.blob_hash, text: await this.text(f) });
      base = { version: r.base_version!, files: out };
    }
    return { ...this.summary(r), files, removed: (before ?? []).filter((f) => !mine.some((m) => m.path === f.path)).map((f) => f.path), base, not_markdown: mine.filter((f) => f.kind !== 'markdown').map((f) => f.path) };
  }
  async fileBytes(id: string, path: string): Promise<{ bytes: Buffer; kind: SkillFileKind; sha256: string }> {
    this.row(id);
    const f = this.files(id).find((x) => x.path === path);
    const bytes = f ? await this.d.store.getBlob(f.blob_hash) : null;
    if (!f || !bytes) throw new KeyError('not_found', 'There is no such file in this suggestion.');
    return { bytes, kind: f.kind, sha256: f.blob_hash };
  }
  /** Accept (a draft version, which still needs approval) or decline (the agent is told why). */
  async decide(actor: Actor, id: string, b: { decision: 'accept' | 'decline'; note?: string }) {
    if (actor.kind !== 'admin') throw new KeyError('denied', 'Only the operator decides a skill suggestion.');
    const r = this.row(id), note = b.note?.trim() || null;
    const decided = () => new KeyError('invalid_state', 'This suggestion is no longer open. Open it again to see what happened.');
    if (r.status !== 'open') throw decided();
    const close = (status: 'accepted' | 'declined', skillId: string | null, version: number | null) => {
      const n = this.db.prepare("UPDATE skill_suggestions SET status=?, skill_id=?, result_version=?, decided_by_id=?, decided_at=?, decision_note=? WHERE id=? AND status='open'")
        .run(status, skillId, version, actor.id, this.now(), note, id).changes;
      if (!n) throw decided();
    };
    if (b.decision === 'decline') {
      if (!note) throw new KeyError('invalid_argument', 'Say why you decline it: the agent is told your reason.');
      close('declined', r.skill_id, null);
      this.d.audit.event(actor, 'skill.suggestion', { kind: 'skill_suggestion', id }, { decision: 'decline', name: r.name, project_id: r.project_id, note: note.slice(0, 300) });
      this.d.notify(r.agent_id, 'skill', `The operator declined your suggestion for the skill ${r.name}. Their reason: ${note}`);
      return this.get(id);
    }
    // The package is read back and checked again, so a draft never holds what today's rules refuse.
    const raw = [];
    for (const f of this.files(id)) {
      const bytes = await this.d.store.getBlob(f.blob_hash);
      if (!bytes) throw new KeyError('invalid_state', `The file ${f.path} of this suggestion can't be read.`);
      raw.push({ path: f.path, bytes });
    }
    const pkg = checkPackage(raw, r.name);
    if (pkg.packageHash !== r.package_hash) throw new KeyError('invalid_state', 'The stored files are not the package that was suggested.');
    const accepted = (skillId: string, version: number) => close('accepted', skillId, version);
    const done = r.base_version !== null && r.skill_id
      ? await this.skills.addVersion(actor, r.skill_id, { note: r.note ?? undefined, origin: 'suggestion', pkg, suggestionId: id, also: accepted }).then((s) => ({ skill: s.id, version: s.added_version }))
      : await this.skills.create(actor, { project_id: r.project_id, name: r.name, note: r.note ?? undefined, pkg, origin: 'suggestion', suggestionId: id, also: accepted }).then((s) => ({ skill: s.id, version: 1 }));
    this.d.audit.event(actor, 'skill.suggestion', { kind: 'skill_suggestion', id }, { decision: 'accept', name: r.name, project_id: r.project_id, skill_id: done.skill, version: done.version });
    this.d.notify(r.agent_id, 'skill', `The operator accepted your suggestion for the skill ${r.name} as version ${done.version}, a draft. Nobody gets it until the operator approves it.${note ? ` Their note: ${note}` : ''}`);
    return this.get(id);
  }
  /** The open suggestions, for Needs you. */
  open() {
    if (!this.d.moduleOn()) return [];
    return (this.db.prepare("SELECT * FROM skill_suggestions WHERE status='open' ORDER BY created_at, id").all() as unknown as Row[])
      .map((r) => ({ ...this.summary(r), agent_id: r.agent_id }));
  }
}
