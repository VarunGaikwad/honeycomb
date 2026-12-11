import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CONCURRENCY = 4;
const MAX_TASKS = 32;
const MAX_OUTPUT_CHARS = 50_000;
export const SUBAGENT_MODEL_TIERS = ['fast', 'balanced', 'strong'] as const;
const agentsDirectory = fileURLToPath(new URL('../agents/', import.meta.url));

export interface SubagentModelReference {
  provider: string;
  id: string;
}

export interface SubagentModelSettings {
  tierModels: Record<string, unknown>;
  agentModels: Record<string, unknown>;
}

export interface DelegateOptions {
  agent?: string;
  command?: string;
  signal?: AbortSignal;
  workingDirectory: string;
  currentModel?: SubagentModelReference;
  availableModels?: readonly SubagentModelReference[];
  modelSettings?: SubagentModelSettings;
}

export interface AgentProfile {
  modelTier: string;
  prompt: string;
  tools: string[];
}

export interface ResolvedSubagentModel {
  model: SubagentModelReference;
  source: 'agent override' | 'tier' | 'current' | 'available';
  warnings: string[];
}

export interface EnsureSubagentModelSettingsResult {
  status: 'created' | 'updated' | 'unchanged' | 'invalid' | 'unavailable';
  warning?: string;
}

interface TaskResult {
  output: string;
  success: boolean;
}

export async function listBuiltInAgents(): Promise<string[]> {
  const entries = await readdir(agentsDirectory, { withFileTypes: true });
  return entries.filter(entry => entry.isFile() && entry.name.endsWith('.md')).map(entry => entry.name.slice(0, -3)).sort();
}

/** Read Honeycomb's model routing preferences from Pi's effective global/project settings. */
export function readSubagentModelSettings(settings: unknown): SubagentModelSettings {
  const root = record(settings);
  const honeycomb = record(root?.honeycomb);
  return {
    tierModels: record(honeycomb?.subagentModels) ?? {},
    agentModels: record(honeycomb?.subagentModelOverrides) ?? {},
  };
}

/** Merge settings, with values from `preferred` taking precedence over `fallback`. */
export function mergeSubagentModelSettings(
  fallback: SubagentModelSettings,
  preferred: SubagentModelSettings,
): SubagentModelSettings {
  return {
    tierModels: { ...fallback.tierModels, ...preferred.tierModels },
    agentModels: { ...fallback.agentModels, ...preferred.agentModels },
  };
}

/** Read subagent preferences directly from the global Pi settings file. */
export async function readSubagentModelSettingsFile(settingsPath: string): Promise<SubagentModelSettings> {
  try {
    return readSubagentModelSettings(JSON.parse(stripBom(await readFile(settingsPath, 'utf8'))));
  } catch {
    return { tierModels: {}, agentModels: {} };
  }
}

/** Create missing tier mappings without replacing existing user choices. */
export async function ensureSubagentModelSettings(
  settingsPath: string,
  defaultModel: SubagentModelReference,
): Promise<EnsureSubagentModelSettingsResult> {
  return await ensureSubagentModelSettingsOnce(settingsPath, defaultModel, 3);
}

async function ensureSubagentModelSettingsOnce(
  settingsPath: string,
  defaultModel: SubagentModelReference,
  attempts: number,
): Promise<EnsureSubagentModelSettingsResult> {
  let writePath = settingsPath;
  try {
    writePath = await resolveSettingsWritePath(settingsPath);
  } catch (error) {
    return { status: 'unavailable', warning: `Could not read ${settingsPath}: ${errorMessage(error)}` };
  }
  let source: string | undefined;
  try {
    source = await readFile(writePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return { status: 'unavailable', warning: `Could not read ${settingsPath}: ${errorMessage(error)}` };
    }
  }

  let parsed: unknown = {};
  if (source !== undefined) {
    try {
      parsed = JSON.parse(stripBom(source));
    } catch (error) {
      return { status: 'invalid', warning: `Could not update ${settingsPath}: ${errorMessage(error)}` };
    }
  }
  const root = record(parsed);
  if (!root) return { status: 'invalid', warning: `Could not update ${settingsPath}: settings must contain a JSON object.` };
  const honeycomb = record(root.honeycomb);
  if (root.honeycomb !== undefined && !honeycomb) {
    return { status: 'invalid', warning: `Could not update ${settingsPath}: honeycomb must contain a JSON object.` };
  }
  const tierModels = record(honeycomb?.subagentModels);
  if (honeycomb?.subagentModels !== undefined && !tierModels) {
    return { status: 'invalid', warning: `Could not update ${settingsPath}: honeycomb.subagentModels must contain a JSON object.` };
  }

  const missing = SUBAGENT_MODEL_TIERS.filter(tier => !Object.hasOwn(tierModels ?? {}, tier));
  if (!missing.length) return { status: 'unchanged' };
  const defaults = Object.fromEntries(missing.map(tier => [tier, modelLabel(defaultModel)]));

  const updated = {
    ...root,
    honeycomb: {
      ...(honeycomb ?? {}),
      subagentModels: { ...(tierModels ?? {}), ...defaults },
    },
  };
  try {
    await mkdir(path.dirname(writePath), { recursive: true });
    const temporary = path.join(path.dirname(writePath), `.${path.basename(writePath)}.${process.pid}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, `${JSON.stringify(updated, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      const latest = await readFileOrUndefined(writePath);
      if (latest !== source) {
        if (attempts > 1) return await ensureSubagentModelSettingsOnce(settingsPath, defaultModel, attempts - 1);
        return { status: 'unavailable', warning: `Could not update ${settingsPath}: settings changed while saving.` };
      }
      await rename(temporary, writePath);
    } finally {
      await rm(temporary, { force: true });
    }
  } catch (error) {
    return { status: 'unavailable', warning: `Could not update ${settingsPath}: ${errorMessage(error)}` };
  }
  return { status: source === undefined ? 'created' : 'updated' };
}

export async function loadBuiltInAgent(name: string): Promise<AgentProfile> {
  const agents = await listBuiltInAgents();
  if (!/^[a-zA-Z0-9_-]+$/u.test(name) || !agents.includes(name)) {
    throw new Error(`Unknown agent: ${name}. Available agents: ${agents.join(', ')}`);
  }
  const content = await readFile(path.join(agentsDirectory, `${name}.md`), 'utf8');
  const match = /^---\n[\s\S]*?\n---\n([\s\S]*)$/u.exec(content);
  if (!match) throw new Error(`Invalid bundled agent profile: ${name}`);
  const fields = content.slice(4, content.indexOf('\n---\n', 4)).split('\n');
  const field = (key: string) => fields.find(line => line.startsWith(`${key}:`))?.slice(key.length + 1).trim();
  const modelTier = field('modelTier');
  const tools = field('tools')?.match(/^\[(.*)\]$/)?.[1].split(',').map(tool => tool.trim()).filter(Boolean);
  if (!modelTier || !/^[a-z][a-z0-9_-]*$/u.test(modelTier) || !tools?.length) {
    throw new Error(`Invalid bundled agent profile: ${name}`);
  }
  return { modelTier, tools, prompt: match[1].trim() };
}

/** Resolve an agent override, then its tier, then the current session model. */
export function resolveSubagentModel(options: {
  agentName: string;
  tier: string;
  settings?: SubagentModelSettings;
  currentModel?: SubagentModelReference;
  availableModels?: readonly SubagentModelReference[];
}): ResolvedSubagentModel {
  const settings = options.settings ?? { tierModels: {}, agentModels: {} };
  const candidates: { value: unknown; source: 'agent override' | 'tier' }[] = [];
  if (Object.hasOwn(settings.agentModels, options.agentName)) {
    candidates.push({ value: settings.agentModels[options.agentName], source: 'agent override' });
  }
  if (Object.hasOwn(settings.tierModels, options.tier)) {
    candidates.push({ value: settings.tierModels[options.tier], source: 'tier' });
  }

  const warnings: string[] = [];
  for (const candidate of candidates) {
    const parsed = parseModelReference(candidate.value);
    if (!parsed) {
      warnings.push(`Ignored ${candidate.source} model for ${options.agentName}: expected "provider/model".`);
      continue;
    }
    if (!isModelAvailable(parsed, options.availableModels)) {
      warnings.push(`Ignored ${candidate.source} model ${modelLabel(parsed)} for ${options.agentName}: model is unavailable or outside the active model scope.`);
      continue;
    }
    return { model: parsed, source: candidate.source, warnings };
  }

  const fallback = options.currentModel ?? options.availableModels?.[0];
  if (!fallback) throw new Error(`No model is available for subagent ${options.agentName}`);
  const fallbackSource = options.currentModel ? 'current' : 'available';
  if (candidates.length) warnings.push(`Using ${fallbackSource} model ${modelLabel(fallback)} for subagent ${options.agentName}.`);
  return { model: fallback, source: fallbackSource, warnings };
}

/** Run isolated Pi sessions, at most four at a time. */
export async function delegateSubagents(tasks: string[], options: DelegateOptions): Promise<string> {
  if (!tasks.length) throw new Error('Provide task or tasks');
  if (tasks.length > MAX_TASKS) throw new Error(`At most ${MAX_TASKS} subagent tasks may be requested at once`);
  const agentName = options.agent ?? 'implementer';
  const agent = await loadBuiltInAgent(agentName);
  const resolved = resolveSubagentModel({
    agentName,
    tier: agent.modelTier,
    settings: options.modelSettings,
    currentModel: options.currentModel,
    availableModels: options.availableModels,
  });
  const results: TaskResult[] = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, tasks.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= tasks.length) return;
      results[index] = await runSubagent(tasks[index]!, agent, resolved.model, options);
    }
  });
  await Promise.all(workers);
  const succeeded = results.filter(result => result.success).length;
  const output = tasks.length === 1 ? results[0]!.output : `Parallel: ${succeeded}/${tasks.length} succeeded\n\n${results.map((result, index) =>
    `### Task ${index + 1} ${result.success ? 'completed' : 'failed'}\n\n${result.output}`).join('\n\n---\n\n')}`;
  return resolved.warnings.length ? `${resolved.warnings.join(' ')}\n\n${output}` : output;
}

async function runSubagent(
  task: string,
  agent: AgentProfile,
  model: SubagentModelReference,
  options: DelegateOptions,
): Promise<TaskResult> {
  if (options.signal?.aborted) return { success: false, output: 'Subagent was cancelled before starting' };
  return await new Promise(resolve => {
    // --no-extensions keeps the child identical whether Honeycomb is installed
    // globally or launched through `bee`: without it a child that loads Honeycomb
    // runs its Manual-mode gate without a UI and loses write/edit/bash.
    const child = spawn(options.command ?? 'pi', [
      '--no-session', '--no-extensions', '--mode', 'text', '--print',
      '--provider', model.provider, '--model', model.id,
      '--tools', agent.tools.join(','), '--append-system-prompt', agent.prompt, `Task: ${task}`,
    ], {
      cwd: options.workingDirectory,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let stderr = '';
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const append = (current: string, chunk: Buffer) => current.length >= MAX_OUTPUT_CHARS ? current :
      (current + chunk.toString()).slice(0, MAX_OUTPUT_CHARS);
    const finish = (success: boolean, text: string) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', abort);
      resolve({ success, output: text || '(no output)' });
    };
    const abort = () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    };
    child.stdout.on('data', chunk => { output = append(output, chunk); });
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk); });
    child.on('error', error => finish(false, `Failed to start subagent: ${error.message}`));
    child.on('close', code => {
      if (options.signal?.aborted) return finish(false, 'Subagent was cancelled');
      finish(code === 0, code === 0 ? output : stderr || output || `Subagent exited with code ${code}`);
    });
    options.signal?.addEventListener('abort', abort, { once: true });
  });
}

function parseModelReference(value: unknown): SubagentModelReference | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^([^/\s]+)\/(\S+)$/u.exec(value.trim());
  return match ? { provider: match[1]!, id: match[2]! } : undefined;
}

function isModelAvailable(
  model: SubagentModelReference,
  availableModels: readonly SubagentModelReference[] | undefined,
): boolean {
  if (!availableModels) return true;
  return availableModels.some(candidate => candidate.provider === model.provider && candidate.id === model.id);
}

function modelLabel(model: SubagentModelReference): string {
  return `${model.provider}/${model.id}`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stripBom(value: string): string {
  return value.charCodeAt(0) === 0xFEFF ? value.slice(1) : value;
}

async function readFileOrUndefined(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function resolveSettingsWritePath(settingsPath: string): Promise<string> {
  let stat;
  try {
    stat = await lstat(settingsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return settingsPath;
    throw error;
  }
  if (!stat.isSymbolicLink()) return settingsPath;
  try {
    return await realpath(settingsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return path.resolve(path.dirname(settingsPath), await readlink(settingsPath));
  }
}
