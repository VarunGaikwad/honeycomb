import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CONCURRENCY = 4;
const MAX_TASKS = 32;
const MAX_OUTPUT_CHARS = 50_000;
const DEFAULT_SUBAGENT_TIMEOUT_MS = 120_000;
export const SUBAGENT_MODEL_TIERS = ['fast', 'balanced', 'strong', 'bulk'] as const;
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
  timeoutMs?: number;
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

export interface SubagentDelegationResult {
  success: boolean;
  output: string;
  metadata: Record<string, unknown>;
}

const agentNamePattern = /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/u;

type BuiltInAgent = AgentProfile & { name: string };

async function discoverBuiltInAgents(): Promise<BuiltInAgent[]> {
  const files = await markdownFiles(agentsDirectory);
  const agents = await Promise.all(files.map(async (file): Promise<BuiltInAgent> => {
    const content = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    const match = /^---\n[\s\S]*?\n---\n([\s\S]*)$/u.exec(content);
    const fields = match ? content.slice(4, content.indexOf('\n---\n', 4)).split('\n') : [];
    const field = (key: string) => fields.find(line => line.startsWith(`${key}:`))?.slice(key.length + 1).trim();
    const name = field('name');
    const modelTier = field('modelTier');
    const tools = field('tools')?.match(/^\[(.*)\]$/)?.[1].split(',').map(tool => tool.trim()).filter(Boolean);
    const label = path.relative(agentsDirectory, file).replace(/\.md$/u, '');
    if (!match || !name || !agentNamePattern.test(name) || !modelTier || !/^[a-z][a-z0-9_-]*$/u.test(modelTier) || !tools?.length) {
      throw new Error(`Invalid bundled agent profile: ${label}`);
    }
    return { name, modelTier, tools, prompt: match[1]!.trim() };
  }));
  const names = new Set<string>();
  for (const agent of agents) {
    if (names.has(agent.name)) throw new Error(`Duplicate bundled agent profile: ${agent.name}`);
    names.add(agent.name);
  }
  return agents;
}

async function markdownFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return await markdownFiles(file);
    return entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
  }));
  return files.flat().sort();
}

export async function listBuiltInAgents(): Promise<string[]> {
  return (await discoverBuiltInAgents()).map(agent => agent.name).sort();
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
  const discovered = await discoverBuiltInAgents();
  const agent = agentNamePattern.test(name) ? discovered.find(candidate => candidate.name === name) : undefined;
  if (!agent) {
    const agents = discovered.map(candidate => candidate.name).sort();
    throw new Error(`Unknown agent: ${name}. Available agents: ${agents.join(', ')}`);
  }
  return { modelTier: agent.modelTier, tools: agent.tools, prompt: agent.prompt };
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

type SubagentWaiter = {
  signal?: AbortSignal;
  finish: (acquired: boolean) => void;
};

// Pi may execute several subagent tool calls concurrently. Share one scheduler
// so separate calls cannot each create another four child processes.
let activeSubagents = 0;
const subagentWaiters: SubagentWaiter[] = [];

function drainSubagentQueue() {
  while (activeSubagents < MAX_CONCURRENCY && subagentWaiters.length) {
    const waiter = subagentWaiters.shift()!;
    if (waiter.signal?.aborted) {
      waiter.finish(false);
      continue;
    }
    activeSubagents++;
    waiter.finish(true);
  }
}

async function acquireSubagentSlot(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (activeSubagents < MAX_CONCURRENCY && !subagentWaiters.length) {
    activeSubagents++;
    return true;
  }
  return await new Promise(resolve => {
    let settled = false;
    const waiter: SubagentWaiter = {
      signal,
      finish: acquired => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', abort);
        resolve(acquired);
      },
    };
    const abort = () => {
      const index = subagentWaiters.indexOf(waiter);
      if (index < 0) return;
      subagentWaiters.splice(index, 1);
      waiter.finish(false);
      drainSubagentQueue();
    };
    subagentWaiters.push(waiter);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function releaseSubagentSlot() {
  activeSubagents--;
  drainSubagentQueue();
}

async function runScheduledSubagent(
  task: string,
  agent: AgentProfile,
  model: SubagentModelReference,
  options: DelegateOptions,
): Promise<TaskResult> {
  if (!await acquireSubagentSlot(options.signal)) {
    return { success: false, output: 'Subagent was cancelled before starting' };
  }
  try {
    return await runSubagent(task, agent, model, options);
  } finally {
    releaseSubagentSlot();
  }
}

/** Run isolated Pi sessions, at most four at a time across all calls. */
export async function delegateSubagents(tasks: string[], options: DelegateOptions): Promise<SubagentDelegationResult> {
  if (!tasks.length) throw new Error('Provide task or tasks');
  if (tasks.length > MAX_TASKS) throw new Error(`At most ${MAX_TASKS} subagent tasks may be requested at once`);
  const timeoutMs = options.timeoutMs ?? DEFAULT_SUBAGENT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('timeoutMs must be a positive integer');
  const agentName = options.agent ?? 'implementer';
  const agent = await loadBuiltInAgent(agentName);
  const resolved = resolveSubagentModel({
    agentName,
    tier: agent.modelTier,
    settings: options.modelSettings,
    currentModel: options.currentModel,
    availableModels: options.availableModels,
  });
  const results = await Promise.all(tasks.map(task => runScheduledSubagent(task, agent, resolved.model, options)));
  const succeeded = results.filter(result => result.success).length;
  const output = tasks.length === 1
    ? `Subagent ${agentName} ${results[0]!.success ? 'completed' : 'failed'}\n\n${results[0]!.output}`
    : `Parallel: ${succeeded}/${tasks.length} succeeded\n\n${results.map((result, index) =>
      `### Task ${index + 1} ${result.success ? 'completed' : 'failed'}\n\n${result.output}`).join('\n\n---\n\n')}`;
  return {
    success: succeeded === tasks.length,
    output: resolved.warnings.length ? `${resolved.warnings.join(' ')}\n\n${output}` : output,
    metadata: { agent: agentName, total: tasks.length, succeeded, failed: tasks.length - succeeded },
  };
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
    // Windows cannot spawn the `pi` .cmd shim without cmd.exe, which would mangle the prompt and task.
    // Re-run the Pi CLI entry hosting this extension with the same Node binary instead.
    const launcher = options.command ? [options.command] : process.platform === 'win32' ? [process.execPath, process.argv[1]!] : ['pi'];
    const child = spawn(launcher[0]!, [
      ...launcher.slice(1), '--no-session', '--no-extensions', '--mode', 'text', '--print',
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
    let termination: 'cancelled' | 'timeout' | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const append = (current: string, chunk: Buffer) => current.length >= MAX_OUTPUT_CHARS ? current :
      (current + chunk.toString()).slice(0, MAX_OUTPUT_CHARS);
    const finish = (success: boolean, text: string) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      options.signal?.removeEventListener('abort', abort);
      resolve({ success, output: text || '(no output)' });
    };
    const terminate = (reason: 'cancelled' | 'timeout') => {
      if (termination || child.exitCode !== null || child.signalCode !== null) return;
      termination = reason;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    };
    const abort = () => terminate('cancelled');
    child.stdout.on('data', chunk => { output = append(output, chunk); });
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk); });
    child.on('error', error => finish(false, `Failed to start subagent: ${error.message}`));
    child.on('close', code => {
      if (termination === 'cancelled' || options.signal?.aborted) return finish(false, 'Subagent was cancelled');
      if (termination === 'timeout') {
        const details = stderr || output;
        return finish(false, `Subagent timed out after ${options.timeoutMs ?? DEFAULT_SUBAGENT_TIMEOUT_MS} ms${details ? `\n\n${details}` : ''}`);
      }
      finish(code === 0, code === 0 ? output : stderr || output || `Subagent exited with code ${code}`);
    });
    timeoutTimer = setTimeout(() => terminate('timeout'), options.timeoutMs ?? DEFAULT_SUBAGENT_TIMEOUT_MS);
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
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
