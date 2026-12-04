/**
 * Safe skill packages (docs/skills.md, "Packages"): a folder or a .zip of one, read into relative paths and bytes and
 * nothing else. Every rule is checked, and a bad package is refused as a whole with one plain reason per broken rule
 * (`invalid_argument` with a `problems` list). Suggestions (part 4) use the same check.
 */
import { inflateRawSync, crc32 } from 'node:zlib';
import { KeyError, sha256Hex } from '../modules/api.js';

export const SKILL_LIMITS = { files: 64, fileBytes: 1024 * 1024, totalBytes: 5 * 1024 * 1024, depth: 4, zipEntries: 1000, keyLookups: 5000 } as const;
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PART = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
const TEXT_EXT = ['md', 'txt', 'json', 'yaml', 'yml', 'toml', 'csv', 'xml', 'html', 'css', 'js', 'mjs', 'cjs', 'ts', 'py', 'sh', 'ps1', 'rb', 'sql'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

export type SkillFileKind = 'markdown' | 'text' | 'image';
/** One file as it came in: a relative path, its bytes and, from a zip, what the entry says about itself. */
export interface RawEntry { path: string; bytes: Buffer; link?: boolean; special?: boolean; exec?: boolean; /** A zip entry over a limit: its declared size, never inflated. */ oversize?: number }
export interface PackageFile { path: string; bytes: Buffer; sha256: string; size: number; kind: SkillFileKind }
export interface Package { files: PackageFile[]; packageHash: string; description: string; totalBytes: number }

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
const ext = (p: string) => (/\.([A-Za-z0-9]+)$/.exec(p)?.[1] ?? '').toLowerCase();
export const fileHash = (b: Buffer) => `sha256:${sha256Hex(b)}`;
/** The hash of a whole package: sha256 of the sorted lines `<path>\0<file sha256>\n`. */
export function packageHashOf(files: { path: string; sha256: string }[]): string {
  const lines = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => `${f.path}\0${f.sha256}\n`).join('');
  return `sha256:${sha256Hex(Buffer.from(lines, 'utf8'))}`;
}

const refuse = (problems: string[]): never => {
  throw new KeyError('invalid_argument', problems.length === 1 ? problems[0]! : `The package was refused: ${problems.length} problems.`, { problems });
};

// ───── zip ─────
/** Reads a .zip's entries without trusting it: no encryption, no Zip64, stored or deflate only, sizes checked before inflating. */
export function readZip(buf: Buffer): RawEntry[] {
  const problems: string[] = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return refuse(['The file is not a zip.']);
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff) return refuse(['The zip uses Zip64, which is not accepted.']);
  if (count > SKILL_LIMITS.zipEntries) return refuse([`The zip has ${count} entries; the limit is ${SKILL_LIMITS.files} files.`]);
  if (cdOff + cdSize > buf.length) return refuse(['The zip is damaged.']);
  const out: RawEntry[] = [];
  let p = cdOff, declared = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return refuse(['The zip is damaged.']);
    const madeBy = buf.readUInt16LE(p + 4), flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const attrs = buf.readUInt32LE(p + 38), local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    const unix = madeBy >> 8 === 3, mode = unix ? attrs >>> 16 : 0, type = mode & 0o170000;
    const dir = name.endsWith('/') || (unix && type === 0o040000) || (!unix && (attrs & 0x10) !== 0);
    if (dir) continue;
    if (flags & 1) { problems.push('The zip is encrypted.'); break; }
    if (csize === 0xffffffff || usize === 0xffffffff) { problems.push('The zip uses Zip64, which is not accepted.'); break; }
    const link = unix && type === 0o120000, special = unix && type !== 0 && type !== 0o100000 && !link;
    const exec = unix && (mode & 0o111) !== 0;
    declared += usize;
    if (link || special) { out.push({ path: name, bytes: Buffer.alloc(0), link, special, exec }); continue; }
    if (usize > SKILL_LIMITS.fileBytes || declared > SKILL_LIMITS.totalBytes) { out.push({ path: name, bytes: Buffer.alloc(0), exec, oversize: usize }); continue; }
    if (method !== 0 && method !== 8) { problems.push(`${name} is packed with a method this hub does not read; use a plain zip.`); continue; }
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return refuse(['The zip is damaged.']);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    let bytes: Buffer;
    try { bytes = method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: SKILL_LIMITS.fileBytes + 1 }); } catch { return refuse([`${name} is damaged in the zip.`]); }
    if (bytes.length !== usize || crc32(bytes) >>> 0 !== crc) return refuse([`${name} is damaged in the zip.`]);
    out.push({ path: name, bytes, exec });
  }
  if (problems.length) refuse(problems);
  return out;
}

// ───── the checks ─────
/** The only front matter keys a skill may carry (docs/skills.md, "Front matter"). Anything else is the operator's decision, not an upload's. */
export const FRONT_MATTER_KEYS = ['name', 'description', 'license', 'version', 'metadata'] as const;
const KEY_LINE = /^([A-Za-z0-9_-]+):(?: (.*))?$/;
const BLOCK = /^[>|][+-]?$/;
export const FRONT_MATTER_BYTES = 8 * 1024;
const HIDDEN_BREAK = /\r(?!\n)|[\u0085\u2028\u2029\uFEFF]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
/** A plain one-line value: not empty, not a flow map or list, an anchor, an alias, a tag, a comment or a block; a quoted one is one whole string. */
const plain = (v: string) => v !== '' && !/^([{}[\]&*!%@`,?|>#]|- |: )/.test(v) && (!/^['"]/.test(v) || /^"[^"]*"$|^'[^']*'$/.test(v));
const unquote = (v: string) => v.replace(/^(['"])(.*)\1$/, '$2');
const indentOf = (l: string) => /^ */.exec(l)![0].length;
/** Trims spaces and tabs only, as the connector does: a no-break or other Unicode space stays and is refused. */
const tr = (x: string) => x.replace(/^[ 	]+|[ 	]+$/g, '');

/**
 * Reads SKILL.md's front matter strictly: the allowed keys only, once each, `key: value` at the start of a line;
 * `description` may be an indented `>`/`|` block and `metadata` an indented map of plain `key: value` lines.
 * Any other line is refused with its line number. Returns null when there is no front matter at all.
 */
export function readFrontMatter(text: string): { fields: Record<string, string>; problems: string[] } | null {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!m) return null;
  const fields: Record<string, string> = {}, problems: string[] = [];
  // Bounded before it is read, so no header can keep the hub busy.
  if (Buffer.byteLength(m[1]!, 'utf8') > FRONT_MATTER_BYTES) return { fields, problems: ['SKILL.md front matter is over 8 KB.'] };
  // A lone CR, NEL, LS, PS or other control character could end a YAML block where this reader sees none.
  if (HIDDEN_BREAK.test(m[1]!)) return { fields, problems: ['SKILL.md front matter has a hidden line break or control character; write plain lines.'] };
  const lines = m[1]!.split(/\r?\n/);
  const allowed = FRONT_MATTER_KEYS.join(', ').replace(/, (\w+)$/, ' and $1');
  const bad = (i: number) => problems.push(`SKILL.md front matter line ${i + 2} can't be read: write it as key: value.`);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (tr(line) === '') continue;
    const kv = KEY_LINE.exec(line);
    if (!kv) { bad(i); continue; }
    const key = kv[1]!, v = tr((kv[2] ?? ''));
    if (!(FRONT_MATTER_KEYS as readonly string[]).includes(key)) { problems.push(`SKILL.md front matter has ${key}, which is not accepted (only ${allowed}).`); }
    else if (key in fields) { problems.push(`SKILL.md front matter has ${key} twice.`); }
    // The lines that belong to this key: indented, or blank inside them.
    const more: number[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (tr(lines[j]!) === '') continue;
      if (!/^[ \t]+\S/.test(lines[j]!)) break;
      for (let k = i + 1; k <= j; k++) more.push(k);
      i = j;
    }
    const body = more.filter((j) => tr(lines[j]!) !== '');
    // Indentation is spaces only.
    const tabbed = body.filter((j) => /^ *\t/.test(lines[j]!));
    for (const j of tabbed) bad(j);
    if (tabbed.length) continue;
    if (key === 'description' && BLOCK.test(v)) {
      const first = body.length ? indentOf(lines[body[0]!]!) : 0;
      for (const j of body) if (indentOf(lines[j]!) < first) bad(j);
      fields[key] ??= body.map((j) => tr(lines[j]!)).join(v.startsWith('>') ? ' ' : '\n');
    } else if (key === 'metadata' && v === '') {
      if (!body.length) bad(i);
      const at = body.length ? indentOf(lines[body[0]!]!) : 0, seenKeys = new Set<string>();
      for (const j of body) {
        const mm = /^ +([A-Za-z0-9_.-]+):(?: (.*))?$/.exec(lines[j]!);
        if (!mm || indentOf(lines[j]!) !== at || seenKeys.has(mm[1]!) || !plain(tr((mm[2] ?? '')))) bad(j);
        if (mm) seenKeys.add(mm[1]!);
      }
      fields[key] ??= '';
    } else {
      for (const j of body) bad(j);
      if (!plain(v) || key === 'metadata' || (key === 'name' && /^['"]/.test(v))) bad(i);
      fields[key] ??= unquote(v);
    }
  }
  return { fields, problems };
}
/** A Markdown line that would run a command when Claude Code loads the skill: inline !`cmd` or a fence opening with ```!. */
const RUNS_COMMAND = /!`|(?:```|~~~)[ \t]*!/;
/** Windows reserved device names, with or without an extension, in any case. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
function imageOk(e: string, b: Buffer): boolean {
  if (e === 'png') return b.length > 8 && b.readUInt32BE(0) === 0x89504e47;
  if (e === 'jpg' || e === 'jpeg') return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (e === 'gif') return b.subarray(0, 4).toString('latin1') === 'GIF8';
  if (e === 'webp') return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}
const utf8 = new TextDecoder('utf-8', { fatal: true });
function isUtf8Text(b: Buffer): boolean { if (b.includes(0)) return false; try { utf8.decode(b); return true; } catch { return false; } }

/**
 * Checks a package against every rule and returns its files with their hashes, or refuses it with every problem found.
 * `name` is the skill's name: SKILL.md's front matter must carry the same.
 */
export function checkPackage(raw: RawEntry[], name: string): Package {
  const problems: string[] = [];
  const said = new Set<string>();
  const add = (s: string) => { if (!said.has(s)) { said.add(s); problems.push(s); } };
  // Absolute paths and backslashes are judged on the path as sent.
  const entries = raw.filter((e) => {
    if (/^[\\/]/.test(e.path) || /^[A-Za-z]:/.test(e.path)) { add(`${e.path} is an absolute path.`); return false; }
    if (e.path.includes('\\')) { add(`${e.path} uses backslashes; use / between folders.`); return false; }
    return true;
  }).map((e) => ({ ...e, path: e.path.replace(/^\.\//, '') }));
  // A package whose files all sit under one top folder is read from inside it.
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  if (entries.length && tops.size === 1 && entries.every((e) => e.path.includes('/')) && !entries.some((e) => e.path === 'SKILL.md')) {
    const top = [...tops][0]! + '/';
    for (const e of entries) e.path = e.path.slice(top.length);
  }
  const files: PackageFile[] = [], seen = new Map<string, string>(), folders = new Map<string, string>();
  let total = 0;
  for (const e of entries) {
    const parts = e.path.split('/');
    if (parts.some((x) => x === '..' || x === '.')) { add(`${e.path} goes outside the skill folder.`); continue; }
    if (parts.some((x) => x === '')) { add(`${e.path} has an empty folder name.`); continue; }
    const hidden = parts.find((x) => x.startsWith('.'));
    if (hidden) { add(`${e.path} is a hidden file.`); continue; }
    if (parts.some((x) => !PART.test(x))) { add(`${e.path} has characters that are not allowed in a name (use letters, digits, . _ and -).`); continue; }
    const dotted = parts.findIndex((x) => x.endsWith('.'));
    if (dotted >= 0) { add(dotted === parts.length - 1 ? `${e.path} ends with a dot.` : `${e.path} has a folder name ending with a dot.`); continue; }
    const reserved = parts.find((x) => RESERVED.test(x.split('.')[0]!));
    if (reserved) { add(`${e.path} uses the reserved name ${reserved.split('.')[0]!.toLowerCase()}.`); continue; }
    // Only one skill per package: a SKILL.md in a folder could be read as a skill of its own.
    if (parts.length > 1 && parts[parts.length - 1]!.toLowerCase() === 'skill.md') { add(`${e.path} is a second SKILL.md; only the one at the top is allowed.`); continue; }
    if (parts.length > SKILL_LIMITS.depth) { add(`${e.path} is more than ${SKILL_LIMITS.depth} folders deep.`); continue; }
    if (e.link) { add(`${e.path} is a link.`); continue; }
    if (e.special) { add(`${e.path} is not a regular file.`); continue; }
    if (e.exec) add(`${e.path} is marked executable.`);
    const lower = e.path.toLowerCase();
    if (seen.has(lower)) { add(`${seen.get(lower)} and ${e.path} differ only in case.`); continue; }
    seen.set(lower, e.path);
    for (let k = 1; k < parts.length; k++) {
      const dir = parts.slice(0, k).join('/'), was = folders.get(dir.toLowerCase());
      if (was === undefined) folders.set(dir.toLowerCase(), dir);
      else if (was !== dir) add(`The folders ${was} and ${dir} differ only in case.`);
    }
    const size = e.oversize ?? e.bytes.length;
    total += size;
    if (size > SKILL_LIMITS.fileBytes) { add(`${e.path} is ${mb(size)}; the limit is ${mb(SKILL_LIMITS.fileBytes)} a file.`); continue; }
    const x = ext(e.path);
    let kind: SkillFileKind;
    if (IMAGE_EXT.includes(x)) { kind = 'image'; if (!imageOk(x, e.bytes)) { add(`${e.path} is not a ${x.toUpperCase()} image.`); continue; } }
    else if (TEXT_EXT.includes(x)) { kind = x === 'md' ? 'markdown' : 'text'; if (!isUtf8Text(e.bytes)) { add(`${e.path} is not text.`); continue; } }
    else { add(`${e.path} is not an allowed file type.`); continue; }
    files.push({ path: e.path, bytes: e.bytes, sha256: fileHash(e.bytes), size, kind });
  }
  for (const [lower, path] of seen) if (folders.has(lower)) add(`${path} is both a file and a folder.`);
  for (const f of files) if (f.kind === 'markdown' && RUNS_COMMAND.test(f.bytes.toString('utf8'))) add(`${f.path} runs a command (!\`…\`), which is not accepted.`);
  const count = entries.length;
  if (count > SKILL_LIMITS.files) add(`The package has ${count} files; the limit is ${SKILL_LIMITS.files}.`);
  if (total > SKILL_LIMITS.totalBytes) add(`The package is ${mb(total)}; the limit is ${mb(SKILL_LIMITS.totalBytes)}.`);
  let description = '';
  const skill = files.find((f) => f.path === 'SKILL.md');
  if (!skill) { if (!entries.some((e) => e.path === 'SKILL.md')) add('SKILL.md is missing at the top of the package.'); }
  else {
    const read = readFrontMatter(skill.bytes.toString('utf8'));
    for (const p of read?.problems ?? []) add(p);
    const fm = read?.fields;
    if (!fm || !fm.name || !fm.description) add('SKILL.md needs front matter with name and description.');
    else if (fm.name !== name) add(`SKILL.md names the skill ${fm.name}, but this skill is ${name}.`);
    else description = fm.description.slice(0, 1024);
  }
  if (problems.length) refuse(problems);
  return { files, packageHash: packageHashOf(files), description, totalBytes: total };
}

/** A package from a request body: `files` (a folder upload, or files written in the console) or `zip` (base64). */
export function packageFromBody(b: { files?: { path: string; text?: string; base64?: string }[]; zip?: string }, name: string): Package {
  if (b.zip !== undefined && b.files !== undefined) throw new KeyError('invalid_argument', 'Send either files or a zip, not both.');
  if (b.zip !== undefined) return checkPackage(readZip(Buffer.from(b.zip, 'base64')), name);
  if (!b.files?.length) throw new KeyError('invalid_argument', 'The package is empty: send files or a zip.');
  return checkPackage(b.files.map((f) => ({ path: f.path, bytes: f.text !== undefined ? Buffer.from(f.text, 'utf8') : Buffer.from(f.base64 ?? '', 'base64') })), name);
}
