import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(process.cwd(), 'src', 'users', 'console.js'), 'utf8').replace(/\r\n/g, '\n');
const slice = (from: string, to: string) => { const a = js.indexOf(from), b = js.indexOf(to, a); expect(a, from).toBeGreaterThan(-1); expect(b, to).toBeGreaterThan(a); return js.slice(a, b); };

describe('New team for a person, on their access screen', () => {
  const src = slice('  const newTeam = (i, anchor) => {', '  const onClick = (e) => {');
  const run = async (co: 'independent' | 'teammate', values?: Record<string, string>) => {
    const p = { id: 'prj_1', name: 'Orion', teams: [{ id: 'team_old', name: 'Core' }], contributing: 1 };
    const g = { project_id: p.id, co, ct: ['team_old'] };
    const fields: Record<string, { value: string }> = { usTn: { value: '' }, usTg: { value: '' } };
    const posts: [string, unknown][] = [], toasts: string[] = [];
    let sheet: { title: string; fields: string; onGo: (s: unknown) => Promise<unknown> } | undefined, drawn = 0;
    const f = new Function('G', 'byId', 'name', 'fbSheet', 'fbArea', 'fbVal', 'esc', '$', 'post', 'draw', 'toast', `${src}\nreturn newTeam;`);
    f([g], { [p.id]: p }, 'Dana', (o: typeof sheet) => { sheet = o; return {}; }, () => '', (_: unknown, id: string) => fields[id]!.value.trim(), (s: string) => s,
      (sel: string) => fields[sel.slice(1)], async (path: string, body: { name: string }) => { posts.push([path, body]); return { team: { id: 'team_new', name: body.name } }; },
      () => { drawn++; }, (m: string) => { toasts.push(m); })(0, null);
    const filled = { name: fields.usTn!.value, goal: fields.usTg!.value };
    for (const [id, v] of Object.entries(values ?? {})) fields[id]!.value = v;
    const out = await sheet!.onGo({});
    return { p, g, posts, toasts, drawn, filled, sheet: sheet!, out };
  };
  it('makes an empty team inside the project and switches it on as their workspace', async () => {
    const r = await run('independent');
    expect(r.sheet.title).toBe('Create a separate team');
    expect(r.sheet.fields).toContain('This creates a team in Orion immediately. Access for Dana is saved separately. Saving their access starts the team.');
    expect(r.filled).toEqual({ name: "Dana's workspace", goal: 'The work of Dana in Orion.' });
    expect(r.posts).toEqual([['/teams', { name: "Dana's workspace", goal: 'The work of Dana in Orion.', members: [], project_id: 'prj_1' }]]);
    expect(r.out).toBeUndefined();
    expect(r.g.ct).toEqual(['team_new']);
    expect(r.p.teams.map((t) => t.id)).toEqual(['team_old', 'team_new']);
    expect(r.p.contributing).toBe(2);
    expect(r.drawn).toBe(1);
    expect(r.toasts).toEqual(["Dana's workspace made in Orion. Save access to give it to Dana."]);
  });
  it('adds it to a teammate\'s teams, and asks for a missing name or goal', async () => {
    expect((await run('teammate')).g.ct).toEqual(['team_old', 'team_new']);
    const noName = await run('teammate', { usTn: ' ' });
    expect(noName.out).toEqual(['Name the team.', 'usTn']);
    expect(noName.posts).toEqual([]);
    expect((await run('teammate', { usTg: '' })).out).toEqual(['Give the team a goal.', 'usTg']);
  });
});
