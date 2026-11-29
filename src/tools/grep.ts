import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Args, Tool, ToolContext } from '../types/index.ts';
import { resolveExternalExecutable } from './executable.ts';

const properties = {
  query: { type: 'string', description: 'Literal text to search for' },
  pattern: { type: 'string', description: 'ripgrep regular expression' },
  path: { type: 'string', description: 'Workspace file or directory (default: current directory)' },
  glob: { type: 'string', description: 'ripgrep file glob, e.g. *.{ts,tsx}' },
  type: { type: 'string', description: 'ripgrep file type, e.g. ts' },
  '-i': { type: 'boolean', description: 'Case-insensitive matching' },
};
type GrepArgs = Args & { query?: string; pattern?: string; path?: string; glob?: string; type?: string; '-i'?: boolean };

export function validGrepArgs(input: unknown): input is GrepArgs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const args = input as GrepArgs;
  return (args.query !== undefined) !== (args.pattern !== undefined) &&
    Object.entries(args).every(([key, value]) => Object.hasOwn(properties, key) &&
      (key === '-i' ? typeof value === 'boolean' : typeof value === 'string' && !value.includes('\0')));
}

async function findRipgrep(cwd: string): Promise<string> {
  const { getAgentDir } = await import('@earendil-works/pi-coding-agent');
  const dirs = [path.join(getAgentDir(), 'bin'), ...(process.env.PATH ?? '').split(path.delimiter)];
  for (const dir of dirs) {
    if (!path.isAbsolute(dir)) continue;
    const exe = await resolveExternalExecutable(path.join(dir, process.platform === 'win32' ? 'rg.exe' : 'rg'), cwd);
    if (exe) return exe;
  }
  throw new Error('ripgrep (rg) is required for regex or filtered searches. Install it in Pi’s bin directory or on PATH.');
}

// Keep the original literal search's traversal of hidden and ignored files.
async function literalSearch(root: string, file: string | undefined, query: string, limit: number, signal?: AbortSignal) {
  const matches: string[] = [];
  async function searchFile(full: string) {
    let text: string;
    try { text = await fs.readFile(full, { encoding: 'utf8', signal }); }
    catch { signal?.throwIfAborted(); return; }
    const lines = text.split('\n');
    for (let index = 0; index < lines.length && matches.length < limit; index++) {
      if (lines[index].includes(query)) matches.push(`${path.relative(root, full)}:${index + 1}:${lines[index]}`);
    }
  }
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (matches.length >= limit) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) await searchFile(full);
    }
  }
  if (file) await searchFile(file);
  else await walk(root);
  return matches;
}

type RgText = { text: string } | { bytes: string };
function decode(field: RgText) {
  return 'text' in field ? field.text : Buffer.from(field.bytes, 'base64').toString('utf8');
}

async function rgSearch(ctx: ToolContext, root: string, file: string | undefined, args: GrepArgs, limit: number) {
  const exe = await findRipgrep(ctx.workingDirectory);
  const flags = ['--no-config', '--json'];
  if (args.query !== undefined) flags.push('--fixed-strings');
  if (args['-i']) flags.push('--ignore-case');
  if (args.glob !== undefined) flags.push('--glob', args.glob);
  if (args.type !== undefined) flags.push('--type', args.type);
  flags.push('-e', args.pattern ?? args.query!, '--', file ? `.${path.sep}${path.basename(file)}` : '.');
  ctx.signal?.throwIfAborted();
  const child = spawn(exe, flags, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal: ctx.signal });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostic += chunk.slice(0, 4096 - diagnostic.length); });
  const matches: string[] = [];
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  async function collect() {
    for await (const line of lines) {
      const event = JSON.parse(line);
      if (event.type !== 'match') continue;
      const { path: filename, line_number, lines: content } = event.data;
      matches.push(`${path.normalize(decode(filename))}:${line_number}:${decode(content).replace(/\r?\n$/, '')}`);
      if (matches.length === limit) {
        child.kill();
        return;
      }
    }
  }
  try {
    const [[code]] = await Promise.all([once(child, 'close'), collect()]);
    ctx.signal?.throwIfAborted();
    if (matches.length < limit && code !== 0 && code !== 1) throw new Error(diagnostic.trim() || `ripgrep exited with code ${code}`);
    return matches;
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

export function createGrepTool(defaultLimit: number, resolvePath: (ctx: ToolContext, input: string) => Promise<string>): Tool<GrepArgs> {
  return {
    name: 'grep',
    description: 'Search file contents. Supply exactly one of query (literal) or pattern (regex). Returns path:line:text.',
    parameters: { type: 'object', properties, additionalProperties: false },
    validate: validGrepArgs,
    async execute(args, ctx) {
      const target = await resolvePath(ctx, args.path ?? '.');
      const stat = await fs.stat(target);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('grep requires a regular file or directory');
      const file = stat.isFile() ? target : undefined;
      const root = file ? path.dirname(file) : target;
      const limit = ctx.projectConfig?.filesystem?.maxGrepMatches ?? defaultLimit;
      const matches = args.query !== undefined && args.glob === undefined && args.type === undefined && !args['-i']
        ? await literalSearch(root, file, args.query, limit, ctx.signal)
        : await rgSearch(ctx, root, file, args, limit);
      if (matches.length === limit) matches.push(`... Search stopped at the configured limit of ${limit} matches.`);
      return { success: true, output: matches.join('\n') };
    },
  };
}
