import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { CONFIG_LIMITS, OUTPUT_TRUNCATION_MARKER } from '../config/limits.ts';
import type { Args, Tool, ToolContext } from '../types/index.ts';
import { resolveExternalExecutable } from './executable.ts';

const modes = ['content', 'files_with_matches', 'count'] as const;
type OutputMode = typeof modes[number];
const MAX_CONTEXT = 10;
const properties = {
  query: { type: 'string', description: 'Literal text to search for' },
  pattern: { type: 'string', description: 'ripgrep regular expression' },
  path: { type: 'string', description: 'Workspace file or directory (default: current directory)' },
  glob: { type: 'string', description: 'ripgrep file glob, e.g. *.{ts,tsx}' },
  type: { type: 'string', description: 'ripgrep file type, e.g. ts' },
  '-i': { type: 'boolean', description: 'Case-insensitive matching' },
  output_mode: { enum: modes, description: 'Matching lines (default), filenames only, or matching line counts per file' },
  context: { type: 'integer', minimum: 0, maximum: MAX_CONTEXT, description: 'Surrounding lines per match; content mode only' },
};
type GrepArgs = Args & { query?: string; pattern?: string; path?: string; glob?: string; type?: string; '-i'?: boolean; output_mode?: OutputMode; context?: number };

export function validGrepArgs(input: unknown): input is GrepArgs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const args = input as GrepArgs;
  return (args.query !== undefined) !== (args.pattern !== undefined) &&
    Object.entries(args).every(([key, value]) => {
      if (!Object.hasOwn(properties, key)) return false;
      if (key === '-i') return typeof value === 'boolean';
      if (key === 'output_mode') return modes.includes(value as OutputMode);
      if (key === 'context') return (args.output_mode === undefined || args.output_mode === 'content') &&
        typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_CONTEXT;
      return typeof value === 'string' && !value.includes('\0');
    });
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

class SearchOutput {
  private rows: string[] = [];
  private size = 0;
  truncated = false;
  hits = 0;

  constructor(readonly mode: OutputMode, readonly limit: number) {}

  get full() { return this.truncated || this.hits >= this.limit; }

  add(line: string) {
    if (this.truncated) return;
    const remaining = CONFIG_LIMITS.maxOutputChars - OUTPUT_TRUNCATION_MARKER.length - this.size;
    if (line.length >= remaining) {
      this.rows.push(line.slice(0, Math.max(0, remaining - 1)).replace(/[\uD800-\uDBFF]$/u, ''));
      this.truncated = true;
    } else {
      this.rows.push(line);
      this.size += line.length + 1;
    }
  }

  format() {
    if (this.hits === this.limit) this.add(`... Search stopped at the configured limit of ${this.limit} ${this.mode === 'content' ? 'matches' : 'files'}.`);
    return this.rows.join('\n') + (this.truncated ? OUTPUT_TRUNCATION_MARKER : '');
  }
}

// Keep the original literal search's traversal of hidden and ignored files.
async function literalSearch(root: string, file: string | undefined, query: string, context: number, result: SearchOutput, signal?: AbortSignal) {
  async function searchFile(full: string) {
    let text: string;
    try { text = await fs.readFile(full, { encoding: 'utf8', signal }); }
    catch { signal?.throwIfAborted(); return; }
    const name = path.relative(root, full);
    const lines = text.split('\n');
    if (result.mode !== 'content') {
      let count = 0;
      for (const line of lines) {
        if (!line.includes(query)) continue;
        count++;
        if (result.mode === 'files_with_matches') break;
      }
      if (count) {
        result.hits++;
        result.add(result.mode === 'count' ? `${name}:${count}` : name);
      }
      return;
    }
    const matches = new Set<number>();
    for (let i = 0; i < lines.length && matches.size < result.limit - result.hits; i++) {
      if (lines[i].includes(query)) matches.add(i);
    }
    let next = 0;
    for (const index of matches) {
      for (let i = Math.max(next, index - context); i <= Math.min(lines.length - 1, index + context); i++) {
        if (!matches.has(i) && lines[i].includes(query)) break; // Beyond the match cap, do not emit more matches as context.
        const sep = matches.has(i) ? ':' : '-';
        result.add(`${name}${sep}${i + 1}${sep}${lines[i]}`);
        if (result.truncated) return;
        next = i + 1;
      }
    }
    result.hits += matches.size;
  }
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (result.full) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) await searchFile(full);
    }
  }
  if (file) await searchFile(file);
  else await walk(root);
}

type RgText = { text: string } | { bytes: string };
function decode(field: RgText) {
  return 'text' in field ? field.text : Buffer.from(field.bytes, 'base64').toString('utf8');
}

async function rgSearch(ctx: ToolContext, root: string, file: string | undefined, args: GrepArgs, result: SearchOutput) {
  const exe = await findRipgrep(ctx.workingDirectory);
  const flags = ['--no-config', '--json'];
  const context = args.context ?? 0;
  if (context) flags.push('--context', String(context));
  if (result.mode === 'files_with_matches') flags.push('--max-count', '1');
  if (args.query !== undefined) flags.push('--fixed-strings');
  if (args['-i']) flags.push('--ignore-case');
  if (args.glob !== undefined) flags.push('--glob', args.glob);
  if (args.type !== undefined) flags.push('--type', args.type);
  flags.push('-e', args.pattern ?? args.query!, '--', file ? `.${path.sep}${path.basename(file)}` : '.');
  ctx.signal?.throwIfAborted();
  const child = spawn(exe, flags, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal: ctx.signal });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostic += chunk.slice(0, 4096 - diagnostic.length); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  async function collect() {
    let trailing = context;
    for await (const line of lines) {
      const { type, data } = JSON.parse(line);
      if (result.full) {
        if (result.truncated || type !== 'context' || trailing === 0) break;
        trailing--;
      }
      if (result.mode === 'content' && (type === 'match' || type === 'context')) {
        const sep = type === 'match' ? ':' : '-';
        if (type === 'match') result.hits++;
        result.add(`${path.normalize(decode(data.path))}${sep}${data.line_number}${sep}${decode(data.lines).replace(/\r?\n$/, '')}`);
      } else if (result.mode === 'files_with_matches' && type === 'match') {
        result.hits++;
        result.add(path.normalize(decode(data.path)));
      } else if (result.mode === 'count' && type === 'end' && data.stats.matched_lines > 0) {
        result.hits++;
        result.add(`${path.normalize(decode(data.path))}:${data.stats.matched_lines}`);
      }
      if (result.full && (!trailing || result.truncated)) break;
    }
    if (result.full) child.kill();
  }
  try {
    const [[code]] = await Promise.all([once(child, 'close'), collect()]);
    ctx.signal?.throwIfAborted();
    if (!result.full && code !== 0 && code !== 1) throw new Error(diagnostic.trim() || `ripgrep exited with code ${code}`);
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

export function createGrepTool(defaultLimit: number, resolvePath: (ctx: ToolContext, input: string) => Promise<string>): Tool<GrepArgs> {
  return {
    name: 'grep',
    description: 'Search file contents with a literal query or regex pattern. Defaults to path:line:text; also supports nearby context, filenames, or per-file matching line counts.',
    parameters: { type: 'object', properties, additionalProperties: false },
    validate: validGrepArgs,
    async execute(args, ctx) {
      const target = await resolvePath(ctx, args.path ?? '.');
      const stat = await fs.stat(target);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('grep requires a regular file or directory');
      const file = stat.isFile() ? target : undefined;
      const root = file ? path.dirname(file) : target;
      const result = new SearchOutput(args.output_mode ?? 'content', ctx.projectConfig?.filesystem?.maxGrepMatches ?? defaultLimit);
      if (args.query !== undefined && args.glob === undefined && args.type === undefined && !args['-i']) {
        await literalSearch(root, file, args.query, args.context ?? 0, result, ctx.signal);
      } else {
        await rgSearch(ctx, root, file, args, result);
      }
      return { success: true, output: result.format() };
    },
  };
}
