import type { NeedsSource, ModuleNeedsRow, Db } from '../modules/api.js';
import type { Skills } from './skills.js';

export function skillNeedsSources(skillsFor: (db: Db) => Skills | undefined): readonly NeedsSource[] {
  return [
    {
      source: 'skill', kinds: { skill_quarantine: { tier: 1, quick: 'restore', oneAgent: 'has a skill set aside because it was changed on its PC' } },
      rows: ({ db }) => {
        const out: ModuleNeedsRow[] = [];
        for (const x of skillsFor(db)?.quarantined() ?? []) {
          if (x.restore_at) continue; // Restore was pressed: the connector writes the approved version at its next check-in
          const changed = x.files.length ? `: ${x.files.slice(0, 3).join(', ')}${x.files.length > 3 ? ` and ${x.files.length - 3} more` : ''} changed` : '';
          out.push({ id: `skill:${x.skill_id}:${x.machine_id}:${x.agent_id}`, kind: 'skill_quarantine', source: { kind: 'skill_install', id: `${x.skill_id}:${x.machine_id}:${x.agent_id}`, version: String(x.reported_at) },
            scope: { project_id: x.project_id, team_id: null }, title: `Skill ${x.name} changed on ${x.agent}'s PC`,
            reason: `Set aside and not loaded${changed}. Restore writes the current version, ${x.version}.`, open: { kind: 'skill', id: x.skill_id, project_id: x.project_id }, by: x.agent, summary: null,
            actions: [{ id: 'restore', label: 'Restore', path: `/api/skills/${encodeURIComponent(x.skill_id)}/installs/restore`, body: { machine_id: x.machine_id, agent_id: x.agent_id }, tone: 'ok' }], at: x.reported_at });
        }
        return out;
      },
    },
    {
      source: 'sksug', kinds: { skill_suggestion: { tier: 3, quick: { open: 'Every file is read before it is accepted or declined' } } },
      rows: ({ db }) => {
        const out: ModuleNeedsRow[] = [];
        for (const x of skillsFor(db)?.suggestions.open() ?? []) {
          const c = x.changes, files = x.new_skill ? `${c.added} file${c.added === 1 ? '' : 's'}` : [c.changed ? `${c.changed} changed` : '', c.added ? `${c.added} added` : '', c.removed ? `${c.removed} removed` : ''].filter(Boolean).join(', ');
          const team = x.task?.team_id ?? null;
          out.push({ id: `sksug:${x.id}`, kind: 'skill_suggestion', source: { kind: 'skill_suggestion', id: x.id, version: String(x.created_at) }, scope: { project_id: x.project_id, team_id: team },
            title: x.new_skill ? `New skill suggested: ${x.name}` : `Change suggested to the skill ${x.name}`, reason: `Suggested by ${x.agent.label} · ${files} · accept or decline`,
            open: { kind: 'skill_suggestion', id: x.id, project_id: x.project_id }, by: x.agent.label, summary: x.note.replace(/\s+/g, ' ').slice(0, 240) || null, actions: [], at: x.created_at });
        }
        return out;
      },
    },
  ];
}
