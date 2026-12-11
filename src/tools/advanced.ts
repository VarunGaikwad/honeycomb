import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isProtectedWrite, resolvePermissionPath } from '../extension/permission-modes/paths.ts';
import { writeUnlinkedFile } from './write-file.ts';
import { MAX_MEMORY_NOTE, memoryPath, readMemory, writeMemory } from './memory-store.ts';
import type { Args, Tool, ToolContext, ToolResult } from '../types/index.ts';

/** Persistent project-local memory and checkpoints, with optional host delegation. */
export function createAdvancedTools(): Tool<Args>[] {
  return [
    makeTool('memory', 'Read, write, or append project-local agent memory', {
      action: 'string', content: 'string?',
    }, async (a, c) => {
      if (!['read', 'write', 'append'].includes(String(a.action))) return { success: false, error: 'action must be read, write, or append' };
      const file = memoryPath(c.workingDirectory);
      const write = a.action !== 'read';
      const permitted = () => !c.signal?.aborted && c.canAccessMemory?.(file, write) !== false;
      if (!permitted()) return { success: false, error: 'Project memory is not permitted' };
      if (write && (typeof a.content !== 'string' || a.content.length > MAX_MEMORY_NOTE)) {
        return { success: false, error: `content must be a string of at most ${MAX_MEMORY_NOTE} characters` };
      }
      const data = await readMemory(c.workingDirectory, file);
      if (!permitted()) return { success: false, error: 'Project memory is not permitted' };
      if (!write) return { success: true, output: data.entries.join('\n') };
      await writeMemory(c.workingDirectory, data, a.action === 'write' ? [a.content as string] : [...data.entries, a.content as string], permitted);
      return { success: true, output: `Memory ${a.action} complete` };
    }),
    makeTool('checkpoint', 'Create or list file-content recovery checkpoints', {
      action: 'string', label: 'string?', paths: 'array?',
    }, async (a, c) => {
      const dir = await stateDir(c, 'checkpoints');
      await fs.mkdir(dir, { recursive: true });
      if (a.action === 'list') {
        const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
        const checkpoints = await Promise.all(files.map((f) => readJson(checkedStatePath(dir, f), null)));
        return { success: true, output: checkpoints.map((p: any) => `${p.id} ${p.label} (${p.files.length} files)`).join('\n') };
      }
      if (a.action !== 'create') return { success: false, error: 'action must be create or list' };
      const targets = Array.isArray(a.paths) ? a.paths as string[] : [];
      if (!targets.length) return { success: false, error: 'paths must contain files to capture' };
      const files: Array<{ path: string; content: string }> = [];
      for (const input of targets) {
        const file = await safeFile(c, input);
        const stat = await fs.stat(file);
        if (!stat.isFile()) return { success: false, error: `${input} is not a file` };
        files.push({ path: path.relative(c.workingDirectory, file), content: (await fs.readFile(file)).toString('base64') });
      }
      const checkpoint = {
        id: randomUUID(),
        label: typeof a.label === 'string' ? a.label : 'checkpoint',
        createdAt: new Date().toISOString(),
        files,
      };
      await writeJson(checkedStatePath(dir, `${checkpoint.id}.json`), checkpoint);
      return { success: true, output: checkpoint.id, metadata: { fileCount: files.length } };
    }),
    {
      name: 'subagent',
      description: 'Delegate one task or up to 32 independent tasks to a bundled specialist profile from src/agents',
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string' },
          task: { type: 'string' },
          tasks: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
      promptGuidelines: [
        'Use this only when the user explicitly asks for subagents or delegation.',
        'Choose tester for tests, planner for investigation, reviewer for review, implementer for focused changes, or a user-named profile from src/agents.',
        'Use tasks for independent work that can run in parallel; at most four run concurrently.',
      ],
      validate: (value): value is Args => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        const args = value as Args;
        const agent = args.agent === undefined || (typeof args.agent === 'string' && args.agent.length > 0);
        const task = typeof args.task === 'string' && args.task.length > 0;
        const tasks = Array.isArray(args.tasks) && args.tasks.length > 0 && args.tasks.every(item => typeof item === 'string' && item.length > 0);
        return agent && (task !== tasks) && Object.keys(args).every(key => key === 'agent' || key === 'task' || key === 'tasks');
      },
      execute: async (a, c) => {
        if (!c.delegateAgent) return { success: false, error: 'Agent delegation is unavailable in this context' };
        const tasks = typeof a.task === 'string' ? [a.task] : a.tasks as string[];
        return { success: true, output: await c.delegateAgent({ agent: a.agent as string | undefined, tasks }) };
      },
    },
  ];
}

function makeTool(
  name: string,
  description: string,
  shape: Record<string, string>,
  execute: (args: Args, context: ToolContext) => Promise<ToolResult>,
): Tool<Args> {
  return {
    name, description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(shape).map(([k, type]) => [
        k, type.startsWith('array') ? { type: 'array', items: { type: 'string' } } : { type: type.replace('?', '') },
      ])),
      required: Object.entries(shape).filter(([, type]) => !type.endsWith('?')).map(([k]) => k),
      additionalProperties: false,
    },
    validate: (value): value is Args => value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.entries(shape).every(([k, type]) => {
        const v = (value as Args)[k];
        return (type.endsWith('?') && v === undefined) ||
          (type.startsWith('array') ? Array.isArray(v) && v.every((item) => typeof item === 'string') :
            typeof v === type.replace('?', ''));
      }),
    execute,
  };
}

async function stateDir(context: ToolContext, name: string): Promise<string> {
  const root = await fs.realpath(context.workingDirectory);
  const dir = path.join(root, '.pi', name);
  const rel = path.relative(root, dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Invalid state directory');
  return checkedStatePath(root, path.relative(root, dir));
}

function checkedStatePath(root: string, name: string): string {
  const target = path.join(root, name);
  if (isProtectedWrite(target) || resolvePermissionPath(root, target) !== target) throw new Error('Unsafe project state path');
  return target;
}

async function safeFile(context: ToolContext, input: string): Promise<string> {
  const root = await fs.realpath(context.workingDirectory);
  const target = path.resolve(root, input);
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('Path is outside the working directory');
  const real = await fs.realpath(target);
  const realRel = path.relative(root, real);
  if (realRel === '..' || realRel.startsWith(`..${path.sep}`) || path.isAbsolute(realRel)) throw new Error('Path is outside the working directory');
  return real;
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe project state file');
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeUnlinkedFile(file, `${JSON.stringify(data, null, 2)}\n`);
}
