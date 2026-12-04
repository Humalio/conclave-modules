/** MCP tools for Skills (docs/skills.md, "Suggestions"): skill_suggest. No tool approves a version, turns a skill on or installs one. */
import { z } from 'zod';
import { KeyError } from '../modules/api.js';
import type { Skills } from './skills.js';
import { SUGGEST_LIMITS } from './suggestions.js';

type Out = { text: string; data: Record<string, unknown> };
type Reg = (name: string, description: string, shape: z.ZodRawShape, needsToken: boolean, fn: (ctx: any, a: any) => Promise<Out>) => void;
type ToolErrorCtor = new (code: string, message: string, extra?: Record<string, unknown>) => Error;

const FILE = z.object({ path: z.string().min(1).max(600).describe('Relative to the skill folder, e.g. SKILL.md or scripts/check.sh.'), text: z.string().max(2_000_000).optional(), base64: z.string().max(1_500_000).optional().describe('For a picture, instead of text.') });

export function registerSkillTools(reg: Reg, d: { skills?: Skills; ToolError: ToolErrorCtor; charge?: (credId: string) => void }): void {
  const { skills, ToolError } = d;
  reg('skill_suggest', `Suggest a new skill, or a change to a skill, of a project you work in. Send the whole package (every file, SKILL.md at the top with name and description in its front matter), not a patch: a file you leave out counts as removed. The operator reads every file and your reason, then accepts or declines; you get a notice with the answer. A suggestion installs nothing and turns nothing on: only the operator approves a version and chooses who gets it. A new suggestion for the same skill replaces your open one. One call holds about 1.5 MB of files.`, {
    name: z.string().min(1).max(48).describe('The skill name: lowercase letters, digits and dashes. The name of an existing skill of the project proposes a change to it; any other name proposes a new skill.'),
    reason: z.string().min(1).max(SUGGEST_LIMITS.reason).describe('Why the project should have this, in plain language for the operator.'),
    files: z.array(FILE).max(200).optional().describe('The package: each file with text, or base64.'),
    zip: z.string().max(2_000_000).optional().describe('Or the package as a base64 .zip.'),
    project: z.string().max(100).optional().describe('The project key, when you work in more than one.'),
    task_id: z.string().max(100).optional().describe('The task this came out of.'),
  }, true, async (ctx, a) => {
    if (!skills) throw new ToolError('invalid_state', 'This hub does not take skill suggestions.');
    d.charge?.(ctx.session.cred.id);
    try {
      const s = await skills.suggestions.submit(ctx.session.agent.id, a);
      const c = s.changes;
      const what = s.new_skill ? `a new skill ${s.name} (${c.added} file${c.added === 1 ? '' : 's'})` : `a change to the skill ${s.name} against version ${s.base_version} (${c.changed} changed, ${c.added} added, ${c.removed} removed)`;
      return { text: `Suggested ${what} for ${s.project}: ${s.id}.${s.replaced.length ? ' It replaces your earlier open suggestion.' : ''} It waits for the operator; you get a notice with the decision. Nothing is installed or turned on by suggesting it.`, data: { suggestion: s } };
    } catch (e) { if (e instanceof KeyError) throw new ToolError(e.code, e.message, e.extra); throw e; }
  });
}
