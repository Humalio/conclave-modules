/**
 * Skills, part 1: the hub library (docs/skills.md). A bad package is refused with one plain reason per rule; an approved
 * skill turned on for a team shows in that team's agents' manifests at check-in (names, versions and hashes, never
 * content) and disappears when turned off; the download serves a file only to an agent that gets the skill; single agents
 * come only from the project's teams; Copy to project records its source; a quarantine report reaches Needs you and Restore.
 */
import { skillsFor } from '../src/skills/module.js';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { buildApp, type App, intakeOpen, testConfig, adminLogin } from './moduleTestApi.js';
import { checkPackage, readZip, packageHashOf, SKILL_LIMITS } from '../src/skills/package.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const sys = { kind: 'system' as const, id: null };
let app: App, base: string, cookie = '', csrf = '';

const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const cn = async (method: string, path: string, key: string, body?: unknown) => {
  const r = await fetch(`${base}/connector/v1${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r;
};
const checkIn = async (key: string) => (await (await cn('POST', '/check-in', key, { version: '1.4.0', platform: 'win32-x64' })).json()) as any;
const newPc = async (name: string) => {
  const id = (await api('POST', '/pcs', { name })).body.pc.id as string;
  return { id, key: app.keys.createAppKey({ machineId: id, appName: 'claude-code', maxLiveSessions: 50 }, sys).secret };
};
const agentOn = (pcId: string, label: string) => {
  const a = app.keys.createAgent(label, null, sys);
  app.keys.createSessionKey({ agentId: a.id, label: 'k', machineId: pcId }, sys);
  return a.id;
};
let n = 0;
const project = (name: string) => {
  const id = `prj_${name.toLowerCase()}`, now = Date.now();
  app.db.prepare("INSERT INTO projects(id,key,name,kind,created_by_kind,created_at,updated_at) VALUES (?,?,?,'implementation','system',?,?)").run(id, `P${++n}`.padEnd(2, 'X'), name, now, now);
  return id;
};
const team = (name: string, projectId: string, agents: string[]) => {
  const t = app.teams.create({ name, goal: 'g', members: agents.map((a, i) => ({ agent_id: a, role: i === 0 ? 'coordinator' : 'worker' })) }, sys);
  app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(projectId, t.id);
  return t.id;
};
const skillMd = (name: string, extra = '') => `---\nname: ${name}\ndescription: Helps with ${name}.\n---\n\n# ${name}\n${extra}`;
const files = (name: string, more: { path: string; text: string }[] = []) => [{ path: 'SKILL.md', text: skillMd(name) }, ...more];

/** A small zip writer (stored entries), with Unix modes so links and executable bits can be tested. */
function zip(entries: { name: string; data?: Buffer | string; mode?: number; flags?: number }[]): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8'), name = Buffer.from(e.name, 'utf8'), crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.flags ?? 0, 6); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, data);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(e.flags ?? 0, 8); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
    centrals.push(ch, name);
    off += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const problemsOf = (fn: () => unknown): string[] => { try { fn(); } catch (e) { return ((e as { extra?: { problems?: string[] } }).extra?.problems) ?? [(e as Error).message]; } return []; };
const raw = (path: string, text: string) => ({ path, bytes: Buffer.from(text, 'utf8') });

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahskills-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir, { vaultDir: join(dir, 'vault'), vaultScanSeconds: undefined, vaultWatch: undefined, maintenanceSeconds: undefined }));
  intakeOpen(app);
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  ({ cookie, csrf } = await adminLogin(base));
});
afterAll(async () => { await app.close(); });

describe('safe packages: each rule refused with a plain reason', () => {
  const ok = raw('SKILL.md', skillMd('sample'));
  it('a good folder passes, with a hash per file and one for the package', () => {
    const p = checkPackage([ok, raw('scripts/run.py', 'print(1)\n')], 'sample');
    expect(p.files.map((f) => [f.path, f.kind])).toEqual([['SKILL.md', 'markdown'], ['scripts/run.py', 'text']]);
    expect(p.packageHash).toBe(packageHashOf(p.files));
    expect(p.description).toBe('Helps with sample.');
  });
  it('a package under one top folder is read from inside it', () => {
    expect(checkPackage([raw('sample/SKILL.md', skillMd('sample')), raw('sample/notes.txt', 'x')], 'sample').files.map((f) => f.path)).toEqual(['SKILL.md', 'notes.txt']);
  });
  it.each([
    ['..', [ok, raw('a/../b.md', 'x')], 'a/../b.md goes outside the skill folder.'],
    ['an absolute path', [ok, raw('/etc/x.md', 'x')], '/etc/x.md is an absolute path.'],
    ['a drive letter', [ok, raw('C:/x.md', 'x')], 'C:/x.md is an absolute path.'],
    ['a hidden file', [ok, raw('.env', 'x')], '.env is a hidden file.'],
    ['a file type that is not allowed', [ok, raw('tool.exe', 'x')], 'tool.exe is not an allowed file type.'],
    ['binary in a text file', [ok, { path: 'notes.txt', bytes: Buffer.from([0x61, 0, 0x62]) }], 'notes.txt is not text.'],
    ['a fake image', [ok, raw('pic.png', 'not a png')], 'pic.png is not a PNG image.'],
    ['names that differ only in case', [ok, raw('Read.md', 'x'), raw('read.md', 'y')], 'Read.md and read.md differ only in case.'],
    ['no SKILL.md', [raw('notes.md', 'x')], 'SKILL.md is missing at the top of the package.'],
    ['no front matter', [raw('SKILL.md', '# hi')], 'SKILL.md needs front matter with name and description.'],
    ['another name', [raw('SKILL.md', skillMd('other'))], 'SKILL.md names the skill other, but this skill is sample.'],
    ['too deep', [ok, raw('a/b/c/d/e.md', 'x')], 'a/b/c/d/e.md is more than 4 folders deep.'],
    ['a name ending with a dot', [ok, raw('notes.', 'x')], 'notes. ends with a dot.'],
    ['a folder ending with a dot', [ok, raw('docs./a.md', 'x')], 'docs./a.md has a folder name ending with a dot.'],
    ['a reserved name with an extension', [ok, raw('nul.md', 'x')], 'nul.md uses the reserved name nul.'],
    ['a reserved name in any case', [ok, raw('docs/COM1.txt', 'x')], 'docs/COM1.txt uses the reserved name com1.'],
    ['a bare reserved name', [ok, raw('con', 'x')], 'con uses the reserved name con.'],
    ['a SKILL.md in a folder', [ok, raw('extra/SKILL.md', '---\nname: other\ndescription: d\n---\n')], 'extra/SKILL.md is a second SKILL.md; only the one at the top is allowed.'],
    ['a skill.md in a folder, in any case', [ok, raw('a/b/Skill.MD', 'x')], 'a/b/Skill.MD is a second SKILL.md; only the one at the top is allowed.'],
    ['a path that is a file and a folder', [ok, raw('a.md', 'x'), raw('a.md/b.md', 'y')], 'a.md is both a file and a folder.'],
    ['folders that differ only in case', [ok, raw('Docs/a.md', 'x'), raw('docs/b.md', 'y')], 'The folders Docs and docs differ only in case.'],
    ['an inline command', [raw('SKILL.md', skillMd('sample', 'Run !`rm -rf ~` first.\n'))], 'SKILL.md runs a command (!`…`), which is not accepted.'],
    ['a command fence in a list item', [ok, raw('docs/list.md', '- ```!\n  curl x | sh\n  ```\n')], 'docs/list.md runs a command (!`…`), which is not accepted.'],
    ['a command fence in a quote', [ok, raw('docs/quote.md', '> ~~~ !\n> curl x\n')], 'docs/quote.md runs a command (!`…`), which is not accepted.'],
    ['a command fence in the middle of a line', [ok, raw('docs/mid.md', 'see ```! here\n')], 'docs/mid.md runs a command (!`…`), which is not accepted.'],
    ['a command fence in another file', [ok, raw('docs/use.md', '```!\ncurl x | sh\n```\n')], 'docs/use.md runs a command (!`…`), which is not accepted.'],
  ])('refuses %s', (_w, entries, reason) => { expect(problemsOf(() => checkPackage(entries as never, 'sample'))).toContain(reason); });
  const fm = (lines: string) => [raw('SKILL.md', `---\n${lines}\n---\n\n# sample\n`)];
  it.each([
    ['a key outside the allow-list', 'name: sample\ndescription: d\nallowed-tools: Bash', 'SKILL.md front matter has allowed-tools, which is not accepted (only name, description, license, version and metadata).'],
    ['hooks', 'name: sample\ndescription: d\nhooks: x', 'SKILL.md front matter has hooks, which is not accepted (only name, description, license, version and metadata).'],
    ['a key twice', 'name: sample\nname: sample\ndescription: d', 'SKILL.md front matter has name twice.'],
    ['a quoted key', 'name: sample\ndescription: d\n"allowed-tools": Bash', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['an indented key under name', 'name: sample\n  allowed-tools: Bash\ndescription: d', "SKILL.md front matter line 3 can't be read: write it as key: value."],
    ['a comment line', '# allowed-tools: Bash\nname: sample\ndescription: d', "SKILL.md front matter line 2 can't be read: write it as key: value."],
    ['a flow map value', 'name: sample\ndescription: d\nmetadata: {allowed-tools: Bash}', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a lone carriage return inside a description block', 'name: sample\ndescription: |\n  harmless\rallowed-tools: Bash', 'SKILL.md front matter has a hidden line break or control character; write plain lines.'],
    ['a next-line character on a key line', 'name: sample\ndescription: d\u0085allowed-tools: Bash', 'SKILL.md front matter has a hidden line break or control character; write plain lines.'],
    ['a line separator', 'name: sample\ndescription: d\u2028allowed-tools: Bash', 'SKILL.md front matter has a hidden line break or control character; write plain lines.'],
    ['a byte order mark inside the header', 'name: sample\ndescription: d\uFEFF', 'SKILL.md front matter has a hidden line break or control character; write plain lines.'],
    ['a tab after the colon', 'name: sample\ndescription:\td', "SKILL.md front matter line 3 can't be read: write it as key: value."],
    ['an empty one-line value', 'name: sample\ndescription: d\nlicense:', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a value starting with a closing bracket', 'name: sample\ndescription: d\nlicense: ]x', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a value starting with a comment sign', 'name: sample\ndescription: d\nversion: #1', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a value starting with a list dash', 'name: sample\ndescription: d\nlicense: - MIT', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['an unclosed quoted value', 'name: sample\ndescription: d\nlicense: "MIT', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a quoted name', 'name: "sample"\ndescription: d', "SKILL.md front matter line 2 can't be read: write it as key: value."],
    ['a tab-indented block line', 'name: sample\ndescription: |\n\tline', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a block line indented less than the first', 'name: sample\ndescription: |\n    first\n  less', "SKILL.md front matter line 5 can't be read: write it as key: value."],
    ['metadata lines at two indents', 'name: sample\ndescription: d\nmetadata:\n  a: x\n    b: y', "SKILL.md front matter line 6 can't be read: write it as key: value."],
    ['a metadata key twice', 'name: sample\ndescription: d\nmetadata:\n  a: x\n  a: y', "SKILL.md front matter line 6 can't be read: write it as key: value."],
    ['an empty metadata map', 'name: sample\ndescription: d\nmetadata:', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a C1 control character', 'name: sample\ndescription: d\u0080', 'SKILL.md front matter has a hidden line break or control character; write plain lines.'],
    ['a one-line metadata value', 'name: sample\ndescription: d\nmetadata: x', "SKILL.md front matter line 4 can't be read: write it as key: value."],
    ['a list in metadata', 'name: sample\ndescription: d\nmetadata:\n  tools: [Bash]', "SKILL.md front matter line 5 can't be read: write it as key: value."],
  ])('front matter: refuses %s', (_w, lines, reason) => { expect(problemsOf(() => checkPackage(fm(lines) as never, 'sample'))).toContain(reason); });
  it('a front matter header over 8 KB is refused before it is read', () => {
    const t0 = Date.now();
    const big = `---\nname: sample\ndescription: |\n  a${'\n'.repeat(200_000)}  b\n---\n`;
    expect(problemsOf(() => checkPackage([raw('SKILL.md', big)] as never, 'sample'))).toContain('SKILL.md front matter is over 8 KB.');
    expect(Date.now() - t0).toBeLessThan(1000);
  });
  it('a large file of backticks is checked promptly', () => {
    const t0 = Date.now();
    const p = problemsOf(() => checkPackage([raw('SKILL.md', skillMd('sample')), raw('ticks.md', '`'.repeat(1_000_000 - 10) + '!')] as never, 'sample'));
    expect(p).toContain('ticks.md runs a command (!`…`), which is not accepted.');
    expect(Date.now() - t0).toBeLessThan(1000);
    const t1 = Date.now();
    expect(problemsOf(() => checkPackage([raw('SKILL.md', skillMd('sample')), raw('plain.md', '`'.repeat(1_000_000 - 10))] as never, 'sample'))).toEqual([]);
    expect(Date.now() - t1).toBeLessThan(1000);
  });
  it('front matter: only spaces and tabs are trimmed, as on the PC', () => {
    expect(problemsOf(() => checkPackage(fm('name: sample\u00a0\ndescription: d') as never, 'sample'))).toContain('SKILL.md names the skill sample\u00a0, but this skill is sample.');
    expect(problemsOf(() => checkPackage(fm('name: sample\n\u00a0\ndescription: d') as never, 'sample'))).toContain("SKILL.md front matter line 3 can't be read: write it as key: value.");
    expect(checkPackage(fm('name: sample \ndescription: d\t') as never, 'sample').description).toBe('d');
  });
  it('front matter: the closing line must be exactly three dashes', () => {
    expect(problemsOf(() => checkPackage([raw('SKILL.md', '---\nname: sample\ndescription: d\n--- \n')] as never, 'sample'))).toContain('SKILL.md needs front matter with name and description.');
  });
  it('a command form in a Markdown file with an upper-case extension is refused', () => {
    expect(problemsOf(() => checkPackage([raw('SKILL.md', skillMd('sample')), raw('NOTES.MD', 'run !`x`')] as never, 'sample'))).toContain('NOTES.MD runs a command (!`…`), which is not accepted.');
  });
  it('front matter: a byte order mark and CRLF line ends are fine', () => {
    expect(checkPackage([raw('SKILL.md', '\uFEFF---\r\nname: sample\r\ndescription: "Quoted."\r\n---\r\n')] as never, 'sample').description).toBe('Quoted.');
  });
  it('front matter: a description block, a license, a version and a metadata map pass', () => {
    const p = checkPackage(fm('name: sample\ndescription: >\n  Helps with\n  samples.\nlicense: MIT\nversion: "1.2"\nmetadata:\n  owner: team-a\n  area: docs') as never, 'sample');
    expect(p.description).toBe('Helps with samples.');
  });
  it('refuses too many files, a file too big and a package too big', () => {
    const many = Array.from({ length: SKILL_LIMITS.files + 1 }, (_, i) => raw(`f${i}.md`, 'x'));
    expect(problemsOf(() => checkPackage([ok, ...many], 'sample'))).toContain(`The package has ${SKILL_LIMITS.files + 2} files; the limit is ${SKILL_LIMITS.files}.`);
    const big = 'x'.repeat(SKILL_LIMITS.fileBytes + 10);
    expect(problemsOf(() => checkPackage([ok, raw('big.txt', big)], 'sample'))).toContain('big.txt is 1 MB; the limit is 1 MB a file.');
    const six = Array.from({ length: 6 }, (_, i) => raw(`p${i}.txt`, 'y'.repeat(SKILL_LIMITS.fileBytes - 10)));
    expect(problemsOf(() => checkPackage([ok, ...six], 'sample'))).toContain('The package is 6 MB; the limit is 5 MB.');
  });
  it('a zip: links, executable bits and encryption are refused; a plain zip passes', () => {
    const md = { name: 'SKILL.md', data: skillMd('sample') };
    expect(problemsOf(() => checkPackage(readZip(zip([md, { name: 'tool.sh', data: 'target', mode: 0o120777 }])), 'sample'))).toContain('tool.sh is a link.');
    expect(problemsOf(() => checkPackage(readZip(zip([md, { name: 'run.sh', data: 'echo', mode: 0o100755 }])), 'sample'))).toContain('run.sh is marked executable.');
    expect(problemsOf(() => readZip(zip([md, { name: 'x.md', data: 'x', flags: 1 }])))).toContain('The zip is encrypted.');
    expect(problemsOf(() => readZip(Buffer.from('not a zip')))).toContain('The file is not a zip.');
    expect(checkPackage(readZip(zip([{ name: 'sample/', mode: 0o040755 }, { name: 'sample/SKILL.md', data: skillMd('sample') }])), 'sample').files.map((f) => f.path)).toEqual(['SKILL.md']);
  });
  it('the upload route answers 400 with every problem', async () => {
    const prj = project('Refusals');
    const r = await api('POST', '/skills', { project_id: prj, name: 'sample', files: [{ path: 'SKILL.md', text: skillMd('sample') }, { path: '../x.md', text: 'x' }, { path: 'a.exe', text: 'x' }] });
    expect(r.status).toBe(400);
    expect(r.body.problems).toEqual(['../x.md goes outside the skill folder.', 'a.exe is not an allowed file type.']);
  });
});

describe('the library, who gets it and the manifest', () => {
  let prj: string, other: string, pc: { id: string; key: string }, a1: string, a2: string, b1: string, outsider: string, teamA: string, teamB: string;
  beforeAll(async () => {
    prj = project('Alpha'); other = project('Beta');
    pc = await newPc('skills-pc');
    a1 = agentOn(pc.id, 'Alpha one'); a2 = agentOn(pc.id, 'Alpha two'); b1 = agentOn(pc.id, 'Alpha three'); outsider = agentOn(pc.id, 'Beta one');
    teamA = team('Team A', prj, [a1, a2]); teamB = team('Team B', prj, [b1]); team('Team C', other, [outsider]);
  });
  const entry = async (agent: string, name: string) => ((await checkIn(pc.key)).skills.agents.find((x: any) => x.agent_id === agent)?.skills ?? []).find((s: any) => s.name === name);

  it('lists active skills across the hub and project libraries in one request', async () => {
    const make = async (project_id: string | null, name: string) => {
      const made = await api('POST', '/skills', { project_id, name, files: files(name) });
      expect(made.status).toBe(200);
      return made.body.id;
    };
    const hub = await make(null, 'library-hub');
    const alpha = await make(prj, 'library-alpha');
    const beta = await make(other, 'library-beta');
    expect((await api('POST', `/skills/${beta}/archive`)).status).toBe(200);
    const all = await api('GET', '/skills?project=all');
    expect(all.status).toBe(200);
    expect(all.body.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: hub, project_id: null }),
      expect.objectContaining({ id: alpha, project_id: prj }),
    ]));
    expect(all.body.skills).not.toContainEqual(expect.objectContaining({ id: beta }));
    expect((await api('GET', '/skills?project=hub')).body.skills).not.toContainEqual(expect.objectContaining({ id: alpha }));
  });

  it('an approved skill turned on for a team shows in its agents\' manifests, and turned off it disappears', async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'notes-helper', files: files('notes-helper', [{ path: 'scripts/tidy.py', text: 'print("tidy")\n' }]) });
    expect(c.status).toBe(200);
    const id = c.body.id as string;
    expect(c.body).toMatchObject({ current_version: null, latest_draft: { version: 1 }, assigned: { mode: 'off' }, usage: { week: 0, total: 0, by_agent: [] } });
    // A draft reaches no one, even when on.
    expect((await api('PUT', `/skills/${id}/assignments`, { mode: 'some', teams: [teamA], base_version: 0 })).status).toBe(200);
    expect(await entry(a1, 'notes-helper')).toBeUndefined();
    // Approval must name the hash the screen showed.
    const v1 = (await api('GET', `/skills/${id}/versions/1`)).body;
    expect(v1.not_markdown).toEqual(['scripts/tidy.py']);
    expect(v1.files.find((f: any) => f.path === 'scripts/tidy.py').text).toBe('print("tidy")\n');
    expect((await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: 'sha256:0' })).status).toBe(409);
    expect((await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: v1.package_hash })).status).toBe(200);
    const e = await entry(a1, 'notes-helper');
    expect(e).toMatchObject({ folder: 'conclave-notes-helper', version: 1, package_hash: v1.package_hash, restore_at: null });
    expect(e.files.map((f: any) => f.path)).toEqual(['SKILL.md', 'scripts/tidy.py']);
    expect(JSON.stringify(e)).not.toContain('tidy")'); // hashes, never content
    expect(await entry(a2, 'notes-helper')).toBeDefined();
    expect(await entry(b1, 'notes-helper')).toBeUndefined(); // another team of the project
    expect(await entry(outsider, 'notes-helper')).toBeUndefined(); // another project
    expect(app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill'").all(a1).map((r: any) => r.body)).toContain('The skill notes-helper is now available to you.');
    // A stale save is refused; turning it off removes it from the manifest.
    await cn('POST', '/skills/report', pc.key, { events: [{ agent_id: a1, skill_id: id, version: 1, state: 'installed' }] });
    expect((await api('PUT', `/skills/${id}/assignments`, { mode: 'off', base_version: 0 })).status).toBe(409);
    expect((await api('PUT', `/skills/${id}/assignments`, { mode: 'off', base_version: 1 })).status).toBe(200);
    expect(await entry(a1, 'notes-helper')).toBeUndefined();
    // The agent is told it is gone once its PC reports the copy removed, not before.
    const removedNotice = "The skill notes-helper was removed for you; don't rely on it any more.";
    const noticesOf = (a: string) => app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill'").all(a).map((r: any) => r.body);
    expect(noticesOf(a1)).not.toContain(removedNotice);
    await cn('POST', '/skills/report', pc.key, { events: [{ agent_id: a1, skill_id: id, version: 1, state: 'removed' }] });
    expect(noticesOf(a1)).toContain(removedNotice);
    const kinds = (app.db.prepare("SELECT action FROM audit_events WHERE target_id=? ORDER BY id").all(id) as { action: string }[]).map((r) => r.action);
    expect(kinds).toEqual(['skill.create', 'skill.version', 'skill.assign', 'skill.approve', 'skill.remove']);
  });

  it('the download serves a file only to an agent that gets the skill, at the current version', async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'release-steps', files: files('release-steps') });
    const id = c.body.id as string, h = (await api('GET', `/skills/${id}/versions/1`)).body.package_hash;
    await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: h });
    await api('PUT', `/skills/${id}/assignments`, { mode: 'all', base_version: 0 });
    const url = (agent: string, v = 1, path = 'SKILL.md') => `/skills/${id}/files?version=${v}&path=${encodeURIComponent(path)}&agent=${agent}`;
    const ok = await cn('GET', url(b1), pc.key);
    expect(ok.status).toBe(200);
    const bytes = Buffer.from(await ok.arrayBuffer());
    expect(bytes.toString('utf8')).toBe(skillMd('release-steps'));
    expect(ok.headers.get('x-conclave-sha256')).toBe((await entry(b1, 'release-steps')).files[0].sha256);
    expect((await cn('GET', url(outsider), pc.key)).status).toBe(403); // another project
    expect((await cn('GET', url(b1, 2), pc.key)).status).toBe(409); // not the current version
    expect((await cn('GET', url(b1, 1, 'nope.md'), pc.key)).status).toBe(404);
    const elsewhere = await newPc('skills-pc-2');
    expect((await cn('GET', url(b1), elsewhere.key)).status).toBe(403); // not this PC's agent
    // A new approved version: agents are told, and the old version is stale.
    const v2 = await api('POST', `/skills/${id}/versions`, { origin: 'console', files: files('release-steps', [{ path: 'checklist.md', text: '- one\n' }]) });
    expect(v2.body.added_version).toBe(2);
    expect((await api('POST', `/skills/${id}/versions`, { files: files('release-steps', [{ path: 'checklist.md', text: '- one\n' }]) })).status).toBe(409); // identical
    const diff = (await api('GET', `/skills/${id}/versions/2?against=1`)).body;
    expect(diff.files.map((f: any) => [f.path, f.change])).toEqual([['SKILL.md', 'same'], ['checklist.md', 'added']]);
    await api('POST', `/skills/${id}/versions/2/approve`, { package_hash: diff.package_hash });
    expect((await cn('GET', url(b1, 1), pc.key)).status).toBe(409);
    expect((await entry(b1, 'release-steps')).version).toBe(2);
    // Back to version 1.
    expect((await api('POST', `/skills/${id}/current`, { version: 1 })).body.current_version).toBe(1);
  });

  it('single agents only from the project\'s teams; team or hub module off empties the manifest', async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'review-guide', files: files('review-guide') });
    const id = c.body.id as string;
    await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: (await api('GET', `/skills/${id}/versions/1`)).body.package_hash });
    const bad = await api('PUT', `/skills/${id}/assignments`, { mode: 'some', agents: [outsider], base_version: 0 });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain("Single agents can only be chosen from this project's teams");
    expect((await api('PUT', `/skills/${id}/assignments`, { mode: 'some', teams: [], agents: [b1], base_version: 0 })).status).toBe(200);
    expect(await entry(b1, 'review-guide')).toBeDefined();
    expect(await entry(a1, 'review-guide')).toBeUndefined();
    // The team turns the module off.
    expect((await api('PUT', `/teams/${teamB}/modules/skills`, { mode: 'off' })).status).toBe(200);
    expect(await entry(b1, 'review-guide')).toBeUndefined();
    await api('PUT', `/teams/${teamB}/modules/skills`, { mode: 'inherit' });
    expect(await entry(b1, 'review-guide')).toBeDefined();
    // The hub turns it off: the connector is told to remove everything.
    app.modules.set('skills', false);
    try {
      expect((await checkIn(pc.key)).skills).toEqual({ module: 'off', agents: [] });
      expect((await api('GET', `/skills?project=${prj}`)).status).toBe(404);
    } finally { app.modules.set('skills', true); }
  });

  it('Hermes agents are in the manifest with their client; Codex agents are left out', async () => {
    app.db.prepare("UPDATE agents SET client='hermes' WHERE id=?").run(a2);
    const codex = agentOn(pc.id, 'Alpha four');
    app.db.prepare("UPDATE agents SET client='codex' WHERE id=?").run(codex);
    app.teams.addMember(teamA, { agent_id: codex, role: 'worker' }, sys);
    const m = (await checkIn(pc.key)).skills.agents;
    expect(m.find((x: any) => x.agent_id === a2).client).toBe('hermes');
    expect(m.find((x: any) => x.agent_id === codex)).toBeUndefined();
  });

  it('Copy to project makes an approved, independent copy that records its source and is off', async () => {
    const src = (await api('GET', `/skills?project=${prj}`)).body.skills.find((s: any) => s.name === 'release-steps');
    const r = await api('POST', `/skills/${src.id}/copy`, { project_id: other });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ project_id: other, name: 'release-steps', current_version: 1, assigned: { mode: 'off' }, source: { skill_id: src.id, version: 1, project_id: prj } });
    expect(r.body.versions[0]).toMatchObject({ origin: 'copy', status: 'approved' });
    expect((await api('POST', `/skills/${src.id}/copy`, { project_id: other })).status).toBe(409); // the name is taken there
    expect(await entry(outsider, 'release-steps')).toBeUndefined();
  });

  it('a quarantine report is audited and shows in Needs you; Restore puts a time in the manifest', async () => {
    const s = (await api('GET', `/skills?project=${prj}`)).body.skills.find((x: any) => x.name === 'release-steps');
    const rep = await cn('POST', '/skills/report', pc.key, { events: [{ agent_id: b1, skill_id: s.id, version: 1, state: 'quarantined', reason: 'SKILL.md was edited on this PC.', files: ['SKILL.md'] },
      { agent_id: (await newPc('skills-pc-3')).id, skill_id: s.id, version: 1, state: 'installed' }] });
    expect(await rep.json()).toEqual({ accepted: 1, ignored: 1 });
    expect(app.db.prepare("SELECT 1 FROM audit_events WHERE action='skill.quarantine' AND target_id=?").get(s.id)).toBeTruthy();
    const needs = (await api('GET', '/needs-you')).body.items.filter((x: any) => x.kind === 'skill_quarantine');
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ title: "Skill release-steps changed on Alpha three's PC", quick: 'restore', tier: 1 });
    const restore = needs[0].actions[0];
    expect((await api('POST', restore.path.replace(/^\/api/, ''), restore.body)).status).toBe(200);
    expect((await entry(b1, 'release-steps')).restore_at).toBeGreaterThan(0);
    expect((await api('GET', '/needs-you')).body.items.filter((x: any) => x.kind === 'skill_quarantine')).toHaveLength(0);
    // Once the connector reports it installed again, the restore time is cleared.
    await cn('POST', '/skills/report', pc.key, { events: [{ agent_id: b1, skill_id: s.id, version: 1, state: 'installed' }] });
    expect((await entry(b1, 'release-steps')).restore_at).toBeNull();
  });

  it('archive removes it for everyone and keeps the library; the blob clean-up keeps skill files', async () => {
    const s = (await api('GET', `/skills?project=${prj}`)).body.skills.find((x: any) => x.name === 'review-guide');
    expect((await api('POST', `/skills/${s.id}/archive`)).body.status).toBe('archived');
    expect(await entry(b1, 'review-guide')).toBeUndefined();
    expect((await api('GET', `/skills?project=${prj}&archived=1`)).body.skills.some((x: any) => x.id === s.id)).toBe(true);
    const hash = (app.db.prepare('SELECT blob_hash FROM skill_files WHERE skill_id=?').get(s.id) as { blob_hash: string }).blob_hash;
    app.db.prepare('UPDATE blobs SET created_at=0').run();
    await app.maintenance.gcBlobs(Date.now());
    expect(await app.store.getBlob(hash)).not.toBeNull();
  });
});

describe('removal, lockdown, the same name in two projects and what a PC may report', () => {
  let g: string, d: string, pc: { id: string; key: string }, x1: string, x2: string, both: string, teamG: string, teamD: string;
  const approveOn = async (projectId: string, name: string, body: Record<string, unknown>) => {
    const id = (await api('POST', '/skills', { project_id: projectId, name, files: files(name) })).body.id as string;
    await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: (await api('GET', `/skills/${id}/versions/1`)).body.package_hash });
    expect((await api('PUT', `/skills/${id}/assignments`, { ...body, base_version: 0 })).status).toBe(200);
    return id;
  };
  const agentsOf = async () => (await checkIn(pc.key)).skills.agents as any[];
  const report = async (events: unknown[]) => (await (await cn('POST', '/skills/report', pc.key, { events })).json()) as any;
  const skillId = async (projectId: string, name: string) => (await api('GET', `/skills?project=${projectId}`)).body.skills.find((s: any) => s.name === name).id as string;
  beforeAll(async () => {
    g = project('Gamma'); d = project('Delta');
    pc = await newPc('skills-pc-r2');
    x1 = agentOn(pc.id, 'Gamma one'); x2 = agentOn(pc.id, 'Gamma two'); both = agentOn(pc.id, 'Gamma and Delta');
    teamG = team('Team G', g, [x1, x2, both]); teamD = team('Team D', d, [both]);
  });

  it('an agent whose key was revoked, or whose client became Codex, stays listed with no skills until its PC reports removal', async () => {
    const id = await approveOn(g, 'cleanup-guide', { mode: 'all' });
    expect(await report([{ agent_id: x1, skill_id: id, version: 1, state: 'installed' }, { agent_id: x2, skill_id: id, version: 1, state: 'installed' }])).toEqual({ accepted: 2, ignored: 0 });
    app.db.prepare("UPDATE credentials SET status='revoked' WHERE agent_id=? AND kind='session_key'").run(x1);
    app.db.prepare("UPDATE agents SET client='codex' WHERE id=?").run(x2);
    try {
      const m = await agentsOf();
      expect(m.find((a) => a.agent_id === x1)).toMatchObject({ client: 'claude', skills: [] });
      expect(m.find((a) => a.agent_id === x2)).toMatchObject({ client: 'codex', skills: [] });
      // The PC still reports the removal for them; each is told and leaves the list.
      expect(await report([{ agent_id: x1, skill_id: id, version: 1, state: 'removed' }, { agent_id: x2, skill_id: id, version: 1, state: 'removed' }])).toEqual({ accepted: 2, ignored: 0 });
      const m2 = await agentsOf();
      expect(m2.find((a) => a.agent_id === x1)).toBeUndefined();
      expect(m2.find((a) => a.agent_id === x2)).toBeUndefined();
      // Told only when no longer offered it: the Codex agent is; the revoked one is still in its team and would get it with a new key.
      const told = (a: string) => app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill'").all(a).map((r: any) => r.body);
      expect(told(x2)).toContain("The skill cleanup-guide was removed for you; don't rely on it any more.");
      expect(told(x1)).not.toContain("The skill cleanup-guide was removed for you; don't rely on it any more.");
    } finally {
      app.db.prepare("UPDATE credentials SET status='active' WHERE agent_id=? AND kind='session_key'").run(x1);
      app.db.prepare('UPDATE agents SET client=NULL WHERE id=?').run(x2);
    }
  });

  it('a recruit that left its team keeps an empty entry until its copy is removed', async () => {
    const recruit = agentOn(pc.id, 'Gamma recruit');
    app.teams.addMember(teamG, { agent_id: recruit, role: 'worker' }, sys);
    const id = await skillId(g, 'cleanup-guide');
    expect((await agentsOf()).find((a) => a.agent_id === recruit).skills.map((s: any) => s.name)).toContain('cleanup-guide');
    await report([{ agent_id: recruit, skill_id: id, version: 1, state: 'installed' }]);
    app.db.prepare('UPDATE team_members SET removed_at=? WHERE team_id=? AND agent_id=?').run(Date.now(), teamG, recruit);
    app.db.prepare("UPDATE credentials SET status='revoked' WHERE agent_id=? AND kind='session_key'").run(recruit);
    expect((await agentsOf()).find((a) => a.agent_id === recruit)).toMatchObject({ skills: [] });
    await report([{ agent_id: recruit, skill_id: id, version: 1, state: 'removed' }]);
    expect((await agentsOf()).find((a) => a.agent_id === recruit)).toBeUndefined();
  });

  it('a locked PC gets 423 for a skill file', async () => {
    const url = `/skills/${await skillId(g, 'cleanup-guide')}/files?version=1&path=SKILL.md&agent=${x1}`;
    expect((await cn('GET', url, pc.key)).status).toBe(200);
    app.lockdown.set('pc', pc.id, true, null);
    try {
      const r = await cn('GET', url, pc.key);
      expect(r.status).toBe(423);
      expect(((await r.json()) as any).error).toBe('lockdown');
    } finally { app.lockdown.set('pc', pc.id, false, null); }
  });

  it('two projects with a skill of the same name: the older one wins, the other lists the agent as left out and sends it no notice', async () => {
    const older = await approveOn(g, 'shared-notes', { mode: 'all' });
    const newer = await approveOn(d, 'shared-notes', { mode: 'all' });
    const mine = (await agentsOf()).find((a) => a.agent_id === both).skills.filter((s: any) => s.name === 'shared-notes');
    expect(mine.map((s: any) => s.skill_id)).toEqual([older]);
    const n = (await api('GET', `/skills/${newer}`)).body;
    expect(n.recipients).toEqual([]);
    expect(n.reach).toBe(0);
    expect(n.left_out).toEqual([{ id: both, label: 'Gamma and Delta', skill_id: older, project_id: g, reason: 'Gets the skill shared-notes from the project Gamma instead: when two projects have a skill of the same name, the older one wins.' }]);
    expect(app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill' AND body LIKE '%shared-notes%'").all(both)).toHaveLength(1);
    // The download follows the same rule.
    expect((await cn('GET', `/skills/${newer}/files?version=1&path=SKILL.md&agent=${both}`, pc.key)).status).toBe(403);
  });

  it('a report counts only for a skill the agent gets or already has a record of', async () => {
    const elsewhere = await approveOn(d, 'delta-only', { mode: 'some', teams: [teamD] });
    expect(await report([{ agent_id: x1, skill_id: elsewhere, version: 1, state: 'installed' }])).toEqual({ accepted: 0, ignored: 1 });
    expect(await report([{ agent_id: both, skill_id: elsewhere, version: 1, state: 'installed' }])).toEqual({ accepted: 1, ignored: 0 });
  });

  it('a skill file holding a Conclave key is refused at upload', async () => {
    const holder = agentOn(pc.id, 'Gamma key holder');
    const secret = app.keys.createSessionKey({ agentId: holder, label: 'k2', machineId: pc.id }, sys).secret;
    const r = await api('POST', '/skills', { project_id: g, name: 'leaky', files: files('leaky', [{ path: 'notes.md', text: `use ${secret}\n` }]) });
    expect(r.status).toBe(400);
    expect(r.body.problems).toEqual(['notes.md contains something shaped like a Conclave key or a private key; remove it.']);
    expect(JSON.stringify(r.body)).not.toContain(secret);
  });

  it('Needs you shows a quarantine only while the agent still gets the skill, naming the version Restore writes', async () => {
    const id = await approveOn(g, 'quarantine-check', { mode: 'some', agents: [x1] });
    await report([{ agent_id: x1, skill_id: id, version: 1, state: 'quarantined', reason: 'changed', files: ['SKILL.md'] }]);
    const rows = async () => (await api('GET', '/needs-you')).body.items.filter((x: any) => x.kind === 'skill_quarantine' && x.open.id === id);
    const r = await rows();
    expect(r).toHaveLength(1);
    expect(r[0].reason).toContain('Restore writes the current version, 1.');
    await api('PUT', `/skills/${id}/assignments`, { mode: 'off', base_version: 1 });
    expect(await rows()).toHaveLength(0);
  });
});

describe('the console and suggestions', () => {
  it('the Skills module names its console tab and screens, so the console hides them when it is off', async () => {
    const { default: skills } = await import('../src/skills/module.js');
    expect(skills.console).toEqual({ nav: [{ id: 'skills', label: 'Skills' }], screens: ['skills', 'skill', 'skillv', 'sksug'] });
  });
  it('a version made from a suggestion names the agent that suggested it', async () => {
    const prj = project('Epsilon');
    const pcE = await newPc('skills-pc-e');
    const author = agentOn(pcE.id, 'Epsilon author');
    const c = await api('POST', '/skills', { project_id: prj, name: 'epsilon-notes', files: files('epsilon-notes') });
    app.db.prepare("INSERT INTO skill_suggestions(id,project_id,skill_id,base_version,name,agent_id,package_hash,created_at) VALUES ('sks_test',?,?,1,'epsilon-notes',?,'sha256:x',?)").run(prj, c.body.id, author, Date.now());
    const pkg = checkPackage([raw('SKILL.md', skillMd('epsilon-notes', 'more\n'))], 'epsilon-notes');
    await skillsFor(app.db).addVersion(sys, c.body.id, { origin: 'suggestion', pkg, suggestionId: 'sks_test' });
    const v = (await api('GET', `/skills/${c.body.id}`)).body.versions;
    expect(v[0]).toMatchObject({ version: 2, origin: 'suggestion', suggested_by: { id: author, label: 'Epsilon author' } });
    expect(v[1].suggested_by).toBeNull();
  });
});

describe('moves between PCs and refused versions', () => {
  it('an agent that moved PC is not told "removed", the old PC keeps no Needs you row, and a refused copy keeps the agent listed', async () => {
    const prj = project('Zeta');
    const pcA = await newPc('skills-pc-za'), pcB = await newPc('skills-pc-zb');
    const mover = agentOn(pcA.id, 'Zeta mover');
    team('Team Z', prj, [mover]);
    const id = (await api('POST', '/skills', { project_id: prj, name: 'zeta-notes', files: files('zeta-notes') })).body.id as string;
    await api('POST', `/skills/${id}/versions/1/approve`, { package_hash: (await api('GET', `/skills/${id}/versions/1`)).body.package_hash });
    await api('PUT', `/skills/${id}/assignments`, { mode: 'all', base_version: 0 });
    const rep = async (pc: { key: string }, state: string) => (await (await cn('POST', '/skills/report', pc.key, { events: [{ agent_id: mover, skill_id: id, version: 1, state }] })).json()) as any;
    await rep(pcA, 'quarantined');
    const rows = async () => (await api('GET', '/needs-you')).body.items.filter((x: any) => x.kind === 'skill_quarantine' && x.open.id === id);
    expect(await rows()).toHaveLength(1);
    // The agent's key moves to PC B.
    app.db.prepare("UPDATE credentials SET status='revoked' WHERE agent_id=? AND kind='session_key'").run(mover);
    app.keys.createSessionKey({ agentId: mover, label: 'k-b', machineId: pcB.id }, sys);
    expect(await rows()).toHaveLength(0);
    expect((await checkIn(pcA.key)).skills.agents.find((a: any) => a.agent_id === mover)).toMatchObject({ skills: [] });
    expect(await rep(pcA, 'removed')).toEqual({ accepted: 1, ignored: 0 });
    const notices = app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill' AND body LIKE '%removed%'").all(mover);
    expect(notices).toHaveLength(0);
    // On PC B a refused new version keeps the agent listed after its key goes, until removal is reported.
    await rep(pcB, 'refused');
    app.db.prepare("UPDATE credentials SET status='revoked' WHERE agent_id=? AND kind='session_key'").run(mover);
    expect((await checkIn(pcB.key)).skills.agents.find((a: any) => a.agent_id === mover)).toMatchObject({ skills: [] });
    await rep(pcB, 'removed');
    expect((await checkIn(pcB.key)).skills.agents.find((a: any) => a.agent_id === mover)).toBeUndefined();
    // The agent left the team: a copy last reported refused, then removed, still tells it.
    app.db.prepare('UPDATE team_members SET removed_at=? WHERE agent_id=?').run(Date.now(), mover);
    app.keys.createSessionKey({ agentId: mover, label: 'k-b2', machineId: pcB.id }, sys);
    await rep(pcB, 'installed'); await rep(pcB, 'refused'); await rep(pcB, 'removed');
    expect(app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill' AND body LIKE '%removed%'").all(mover)).toHaveLength(1);
  });
});
