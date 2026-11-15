/**
 * The access editor speaks of the person as "they" and every preset explains itself at once (task: the editor never guesses a person's pronouns).
 * A static read of the console source (the editor and the switch preview) and of the hub's preview words.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collabWords } from '../src/users/accounts.js';

const app = readFileSync(join(__dirname, '../src/users/console.js'), 'utf8');
const slice = (from: string, to: string) => { const a = app.indexOf(from), b = app.indexOf(to, a); expect(a).toBeGreaterThan(-1); expect(b).toBeGreaterThan(a); return app.slice(a, b); };
// Visible words only: strip code comments, then look for the pronouns as whole words.
const pronouns = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').match(/\b(he|his|him|He|His|Him)\b/g) ?? [];

describe('access editor wording', () => {
  it('has no he/his/him in the editor, its aria labels or the switch preview', () => {
    expect(pronouns(slice('function usSwitchH(', 'function usGrantsRows('))).toEqual([]);
    expect(pronouns(slice('function usAccessScreen(', 'const body = () =>'))).toEqual([]);
  });
  it('has none in the hub\'s preview words for any preset', () => {
    const db = { prepare: () => ({ get: () => undefined }) } as never;
    for (const collab of ['viewer', 'teammate', 'independent'] as const) for (const role of ['contributor', 'decider'] as const) for (const external of [false, true]) {
      const w = collabWords(db, { collab, collab_role: role, collab_tuned: true, contribute: { teams: ['t1'], external_ok: false } }, external).join(' ');
      expect(w.match(/\b(he|his|him|He|His|Him)\b/g) ?? [], w).toEqual([]);
    }
  });
  it('shows one line for Viewer, Teammate and Independent before the preview answers', () => {
    const src = slice('const US_CO_NOW = {', 'const coWords = ');
    for (const k of ['viewer', 'teammate', 'independent']) expect(src).toMatch(new RegExp(`${k}: '[A-Z][^']+`));
    expect(src).toContain('PV.by[g.project_id]?.collab_words');
    expect(src).toContain('[US_CO_NOW[g.co]]'); // the plain line shows at once; the hub's lines replace it
    expect(app).toContain('${coWords(g)}</ul>'); // the same words, in the fold under the three choices
  });
});
