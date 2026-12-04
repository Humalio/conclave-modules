import { z } from 'zod';
import { defineModule, MODULE_API, type ConnectorCall, type Db } from '../modules/api.js';
import { Skills } from './skills.js';
import { skillNeedsSources } from './needs.js';
import { registerSkillTools } from './tools.js';
import { registerSkillsApi } from './admin.js';

const byDb = new WeakMap<Db, Skills>();
export const skillsFor = (db: Db): Skills => byDb.get(db)!;

const FileQuery = z.object({ version: z.coerce.number().int().min(1).max(1_000_000), path: z.string().min(1).max(600), agent: z.string().min(1).max(100) }).strict();
const Report = z.object({ events: z.array(z.object({ agent_id: z.string().min(1).max(100), skill_id: z.string().min(1).max(100), version: z.number().int().min(1).max(1_000_000),
  state: z.enum(['installed', 'removed', 'quarantined', 'refused']), reason: z.string().max(500).optional(), files: z.array(z.string().max(600)).max(64).optional() }).strict()).max(100) }).strict();
/** A skill file, only for an agent of this PC that gets the skill at that version. */
async function skillFile(hub: { db: Db }, c: ConnectorCall): Promise<unknown> {
  const q = FileQuery.parse(c.query ?? {});
  const r = await skillsFor(hub.db).download(c.pc, c.agents(), q.agent, c.params['skill']!, q.version, q.path);
  if ('error' in r) return c.reply.code(r.error === 'skill_not_assigned' ? 403 : r.error === 'stale_manifest' ? 409 : 404).send({ error: r.error, message: r.message });
  return c.reply.code(200).type('application/octet-stream').header('x-conclave-sha256', r.sha256).header('Cache-Control', 'no-store').send(r.bytes);
}
/** What the connector installed, removed, quarantined or refused, on its own agents only. */
const skillReport = (hub: { db: Db }, c: ConnectorCall) => skillsFor(hub.db).report(c.pc, c.agents(), c.scrub(Report.parse(c.body ?? {}).events));

/**
 * Skills (docs/skills.md): one library per project, approved by the operator and installed by the connector on the PCs of
 * the agents it is on for. It depends on core only. Turning it off removes installed skills from the PCs (the check-in
 * manifest says so); the library stays on the hub.
 */
export default defineModule({
  moduleApi: MODULE_API, id: 'skills', name: 'Skills', version: '1', dependsOn: [], settings: {},
  summary: 'Skills from the hub: a library per project, each version approved by the operator, installed by the connector for the teams and agents it is on for. Off, installed skills are removed from PCs.',
  tables: ['skills', 'skill_versions', 'skill_files', 'skill_assignments', 'skill_installs', 'skill_suggestions', 'skill_suggestion_files'],
  projectStorage: { names: { skills: ['skill', 'skills'], skill_suggestions: ['skill suggestion', 'skill suggestions'] } },
  setup: ({ db, audit, store, modules, keys, guard }) => {
    const skills = new Skills({ db, audit, store, moduleOn: () => modules.isOn('skills'), offForAgent: (a) => modules.teamModules?.offForAgent(a) ?? new Set(),
      notify: (agentId, kind, text) => keys.notify(agentId, kind, text), scanKeys: (text, budget) => guard.scan(text, undefined, undefined, budget) });
    byDb.set(db, skills);
    return {};
  },
  tools: [{ stage: 'extras', register: (k) => registerSkillTools(k.reg, { skills: skillsFor(k.deps.db), ToolError: k.ToolError, charge: k.charge }) }],
  routes: { admin: ({ api, d, actor }) => { registerSkillsApi(api, { skills: skillsFor(d.db) }, actor); } },
  placements: { sidebar: true },
  console: { nav: [{ id: 'skills', label: 'Skills' }], screens: ['skills', 'skill', 'skillv', 'sksug'] },
  consoleAsset: new URL('./console.js', import.meta.url),
  consoleStyle: new URL('./console.css', import.meta.url),
  instructions: [],
  migrations: ['0001_skills.sql', '0002_hub_skills.sql'],
  migrationDirectory: new URL('./migrations/', import.meta.url),
  jobs: [],
  contributes: {
    // Every audit action this module records, with its category (core's audit/categories.ts).
    auditEvents: Object.fromEntries(['skill.create','skill.version','skill.approve','skill.assign','skill.suggest','skill.suggestion','skill.quarantine','skill.remove','skill.restore'].map((a) => [a, 'agents' as const])),
    // The connector's routes keep answering while Skills is off: the check-in tells the PC to remove what it installed, and
    // its reports of the removals still land.
    connectorRoutes: [
      { method: 'GET', url: '/connector/v1/skills/:skill/files', receipt: false, lockdown: 'This PC is locked down: it gets no skill files until the lockdown is lifted.',
        handler: skillFile, whenOff: skillFile },
      { method: 'POST', url: '/connector/v1/skills/report', handler: skillReport, whenOff: skillReport },
    ],
    // Names, versions and hashes only, never content; off, the manifest says so and lists no skills.
    checkIn: { skills: (hub, p) => skillsFor(hub.db).manifest(p.pc, p.agents, p.locked) },
    notices: { skill: {} },
    needsSources: skillNeedsSources(skillsFor),
    assistantCardStates: {
      'POST /api/skills/:id/versions/:v/approve': { need: true, queries: (p) => [
        ['SELECT status, package_hash FROM skill_versions WHERE skill_id=? AND version=?', p['id']!, p['v']!],
      ] },
      'POST /api/skills/suggestions/:id/decide': { need: true, queries: (p) => [
        ['SELECT * FROM skill_suggestions WHERE id=?', p['id']!],
      ] },
    },
    assistantThings: [
      { kind: 'skill_suggestion', prefix: '/api/skills/suggestions/:id', query: 'SELECT COALESCE(s.name, k.name) AS name, s.project_id FROM skill_suggestions s LEFT JOIN skills k ON k.id=s.skill_id WHERE s.id=?' },
      { kind: 'skill', prefix: '/api/skills/:id', query: 'SELECT name FROM skills WHERE id=?' },
    ],
    tools: { default: ['skill_suggest'] },
    adminScopes: {
    'GET /api/skills': 'admin',
    'POST /api/skills': 'admin',
    'GET /api/skills/:id': 'admin',
    'GET /api/skills/suggestions': 'admin',
    'GET /api/skills/suggestions/:id': 'admin',
    'GET /api/skills/suggestions/:id/file': 'admin',
    'POST /api/skills/suggestions/:id/decide': 'admin',
    'POST /api/skills/:id/versions': 'admin',
    'GET /api/skills/:id/versions/:v': 'admin',
    'GET /api/skills/:id/versions/:v/file': 'admin',
    'POST /api/skills/:id/versions/:v/approve': 'admin',
    'POST /api/skills/:id/versions/:v/discard': 'admin',
    'POST /api/skills/:id/current': 'admin',
    'PUT /api/skills/:id/assignments': 'admin',
    'POST /api/skills/:id/copy': 'admin',
    'POST /api/skills/:id/archive': 'admin',
    'POST /api/skills/:id/installs/restore': 'admin',
    },
    assistantTags: {
    'GET /api/skills': 'read',
    'GET /api/skills/:id': 'read',
    'GET /api/skills/suggestions': 'read',
    'GET /api/skills/:id/versions/:v': 'read_request',
    'GET /api/skills/:id/versions/:v/file': 'read_request',
    'GET /api/skills/suggestions/:id': 'read_request',
    'GET /api/skills/suggestions/:id/file': 'read_request',
    'POST /api/skills/:id/versions/:v/approve': 'confirm',
    'POST /api/skills/suggestions/:id/decide': 'confirm',
    'POST /api/skills': 'never',
    'POST /api/skills/:id/archive': 'never',
    'PUT /api/skills/:id/assignments': 'never',
    'POST /api/skills/:id/copy': 'never',
    'POST /api/skills/:id/current': 'never',
    'POST /api/skills/:id/installs/restore': 'never',
    'POST /api/skills/:id/versions': 'never',
    'POST /api/skills/:id/versions/:v/discard': 'never',
    },
  },
});
