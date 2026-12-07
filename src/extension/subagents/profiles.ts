import { opendirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';
import { readWorkspaceText, unlinkedWorkspacePath } from '../../tools/workspace-text.ts';
import { literal } from '../../tui/text.ts';
import { decidePermission, type PermissionRules } from '../permission-modes/policy.ts';

const maxProfiles = 16;
const maxEntries = 256;
const maxBytes = 16 * 1024;
export const agentNamePattern = '[a-z][a-z0-9_-]{0,39}';
const safeName = new RegExp(`^${agentNamePattern}$`);
const modelReference = /^[a-zA-Z0-9][\w.-]{0,63}\/[a-zA-Z0-9][\w./:@+-]{0,190}$/;
export const childTools = ['read', 'glob'] as const;
export type ChildTool = typeof childTools[number];
export interface AgentProfile {
  name: string;
  description: string;
  tools: readonly ChildTool[];
  model: string;
  body: string;
  file?: string;
}

export const bundledAgent: AgentProfile = {
  name: 'worker', description: 'Investigates a focused task and reports findings.', tools: ['read'], model: 'inherit',
  body: 'Investigate the assigned task using only the supplied context and permitted tools. Report findings concisely, with file and line references where possible.',
};

export function profilePermitted(cwd: string, mode: string, rules: PermissionRules, file?: string): boolean {
  const directory = '.pi/agents';
  return decidePermission(mode, 'ls', { path: directory }, cwd, rules).action === 'allow' &&
    decidePermission(mode, 'read', { path: directory }, cwd, rules).action === 'allow' &&
    (!file || decidePermission(mode, 'read', { path: file }, cwd, rules).action === 'allow');
}

export function discoverAgents(cwd: string, mode: string, rules: PermissionRules): AgentProfile[] {
  if (!profilePermitted(cwd, mode, rules)) throw new Error('Access to .pi/agents is restricted by permission rules.');
  const root = realpathSync(cwd);
  const directory = path.join(root, '.pi', 'agents');
  let listing;
  let before;
  try {
    before = unlinkedWorkspacePath(root, directory, true);
    listing = opendirSync(directory);
    const after = unlinkedWorkspacePath(root, directory, true);
    if (before.dev !== after.dev || before.ino !== after.ino) throw new Error('Directory changed');
  } catch (error) {
    listing?.closeSync();
    if (!listing && (error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('.pi/agents must be an unlinked workspace directory.');
  }
  const files: string[] = [];
  try {
    for (let count = 0, entry; (entry = listing.readSync()); count++) {
      if (count === maxEntries) throw new Error(`.pi/agents exceeds ${maxEntries} directory entries.`);
      if (!entry.name.endsWith('.md')) continue;
      if (files.length === maxProfiles) throw new Error(`.pi/agents exceeds ${maxProfiles} Markdown profiles.`);
      files.push(path.join('.pi', 'agents', entry.name));
    }
    const after = unlinkedWorkspacePath(root, directory, true);
    if (before.dev !== after.dev || before.ino !== after.ino) throw new Error('.pi/agents changed during discovery.');
  } finally { listing.closeSync(); }
  const profiles = new Map<string, AgentProfile>();
  for (const file of files.sort()) {
    if (!profilePermitted(cwd, mode, rules, file)) continue;
    const label = literal(file);
    let text;
    try { text = readWorkspaceText(root, path.join(root, file), maxBytes, () => profilePermitted(cwd, mode, rules, file)); }
    catch { throw new Error(`${label}: expected an unlinked UTF-8 Markdown file of at most ${maxBytes} bytes.`); }
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n]/);
    if (lines[0] !== '---' || lines.slice(1).find(line => line.startsWith('---')) !== '---') {
      throw new Error(`${label}: expected YAML frontmatter between --- lines.`);
    }
    let parsed;
    try { parsed = parseFrontmatter(text); }
    catch { throw new Error(`${label}: malformed YAML frontmatter.`); }
    const { frontmatter, body } = parsed;
    if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter) ||
        Object.keys(frontmatter).some(key => !['name', 'description', 'tools', 'model'].includes(key))) {
      throw new Error(`${label}: expected only name, description, tools and model fields.`);
    }
    const { name, description, tools = ['read'], model = 'inherit' } = frontmatter;
    if (typeof name !== 'string' || !safeName.test(name) || typeof description !== 'string' || !description.trim() ||
        description.length > 300 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(description) || !body.trim()) {
      throw new Error(`${label}: expected a safe lowercase name, a short single-line description and a role body.`);
    }
    if (!Array.isArray(tools) || tools.some(tool => !childTools.includes(tool)) || new Set(tools).size !== tools.length) {
      throw new Error(`${label}: tools must be a list of unique read and/or glob entries, or [].`);
    }
    if (typeof model !== 'string' || (model !== 'inherit' && !modelReference.test(model))) {
      throw new Error(`${label}: model must be inherit or provider/model-id.`);
    }
    if (profiles.has(name)) throw new Error(`${label}: duplicate agent name ${name}.`);
    profiles.set(name, { name, description: description.trim(), tools, model, body, file });
  }
  return [...profiles.values()];
}
