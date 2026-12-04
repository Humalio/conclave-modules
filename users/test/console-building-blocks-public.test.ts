/**
 * Every module console.js in this test run uses only the console's building blocks (docs/modules.md, Console building blocks)
 * and fills only the slots core offers (Console slots). The lists are read from public/app.js, whose own test pins them to the
 * docs; each console.js is read for what it takes from `components` and the slots it fills. The private modules repository
 * runs the same check (console-building-blocks-private.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OWN = ['meetings', 'skills', 'users']; // this repository's modules with a console
const root = process.cwd();
const app = readFileSync(join(root, 'public', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const keys = (block: string) => block.split('\n').filter((line) => !line.trim().startsWith('//')).join(' ').split(',')
  .map((part) => part.split(':')[0]!.trim()).filter((key) => key && !key.startsWith('...'));
const BLOCKS = keys(/const consoleComponents = \(\) => Object\.freeze\(\{\n([\s\S]*?)\n\}\);/.exec(app)![1]!);
const SLOTS = [.../const CONSOLE_SLOTS = Object\.freeze\(\[([^\]]*)\]\);/.exec(app)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
const MODULES = readdirSync(join(root, 'src')).filter((id) => existsSync(join(root, 'src', id, 'console.js'))).sort();
const source = (id: string) => readFileSync(join(root, 'src', id, 'console.js'), 'utf8').replace(/\r\n/g, '\n');

/** The building blocks a console.js takes: its destructurings of components, and any components.name it reads. */
function taken(js: string): string[] {
  const names = new Set<string>();
  for (const m of js.matchAll(/const\s*\{([^}]*)\}\s*=\s*(?:mount\.)?components\s*;/g)) for (const key of keys(m[1]!)) names.add(key);
  for (const m of js.matchAll(/(?:\bmount\.|(?<![.\w$]))components\.([$\w]+)/g)) names.add(m[1]!);
  return [...names];
}

describe('module consoles and the building blocks', () => {
  it("reads the building blocks and slots from the console, and finds this repository's modules", () => {
    expect(BLOCKS.length).toBeGreaterThan(40);
    expect(BLOCKS).toContain('esc');
    expect(SLOTS).toEqual(['project.people', 'vault.share', 'team.approvals', 'team.board', 'people.labels', 'agent.delegate', 'agent.owner', 'member.home']);
    for (const id of OWN) expect(MODULES, id).toContain(id);
  });

  it('takes from components only by destructuring it or reading a name', () => {
    for (const id of MODULES) {
      const js = source(id);
      for (const m of js.matchAll(/(\S)\s*=\s*(?:mount\.)?components\b(?!\.)/g)) expect(m[1], `${id}: ${m[0]}`).toBe('}');
      expect(js, id).not.toMatch(/(?:\bmount\.|(?<![.\w$]))components\[/);
    }
  });

  it('uses no building block outside the documented list', () => {
    for (const id of MODULES) {
      const extra = taken(source(id)).filter((name) => !BLOCKS.includes(name));
      expect(extra, id).toEqual([]);
    }
  });

  it('fills only the slots core offers, through fillSlot', () => {
    for (const id of MODULES) {
      const js = source(id);
      expect(js, id).not.toMatch(/registerProjectPeople|registerVaultShare/);
      for (const m of js.matchAll(/fillSlot\(\s*(['"`])([^'"`]*)\1/g)) expect(SLOTS, `${id}: ${m[2]}`).toContain(m[2]);
    }
  });
});
