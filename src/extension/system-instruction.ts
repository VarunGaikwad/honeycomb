import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  stripFrontmatter,
  type ExtensionAPI,
  type NormalizedBuildSystemPromptOptions,
  type Skill,
} from '@earendil-works/pi-coding-agent';
import { BI_CONFIG } from '../config/index.ts';
import { loadProjectConfig } from '../config/project.ts';
import type { PermissionController } from './permission-modes/index.ts';
import { activePathRules } from './scoped-rules.ts';
import type { DelegationRequests } from './subagents/request.ts';

const bundledScopes = new Map([
  ['tldr', 'replies'],
  ['minimal-code', 'coding tasks'],
  ['sherlock', 'unclear requests'],
  ['find-skills', 'skill discovery'],
  ['tailwindcss', 'Tailwind CSS styling'],
  ['vite-react-typescript', 'Vite, React, TypeScript development'],
]);
const bundledBodies = new Map<string, string>();

function skillInstruction(skill: Skill): string {
  const scope = bundledScopes.get(skill.name);
  if (!skill.disableModelInvocation && scope) {
    // A project skill can share the name. Only inline instructions from this package.
    const bundledPath = fileURLToPath(new URL(`../../skills/${skill.name}/SKILL.md`, import.meta.url));
    if (skill.filePath === bundledPath) {
      if (!bundledBodies.has(bundledPath)) {
        bundledBodies.set(bundledPath, stripFrontmatter(readFileSync(bundledPath, 'utf8')).trim());
      }
      return `Apply ${skill.name} by default to ${scope}, unless the user asks otherwise:\n${bundledBodies.get(bundledPath)}`;
    }
  }
  return `  - ${skill.name}: ${skill.description}`;
}

function buildBiSystemPrompt(
  options: NormalizedBuildSystemPromptOptions,
  projectInstructions?: string,
  scoped?: ReturnType<typeof activePathRules>,
): string {
  const parts: string[] = [];

  if (options.customPrompt?.trim()) {
    parts.push(options.customPrompt.trim());
  }
  parts.push(BI_CONFIG.systemPrompt.core.join('\n'));
  if (projectInstructions?.trim()) {
    parts.push(`<project_specific_instructions>\n${projectInstructions.trim()}\n</project_specific_instructions>`);
  }
  if (scoped) {
    parts.push(`<path_scoped_instructions>\nApply these project instructions only when working on ${JSON.stringify(scoped.scope)}:\n\n${scoped.rules.map(rule => rule.instructions).join('\n\n')}\n</path_scoped_instructions>`);
  }
  parts.push(`Working directory: ${options.cwd}`);

  const tools = options.selectedTools.filter((tool) => !options.hiddenTools.includes(tool));
  if (tools.length > 0) {
    const lines = tools.map((name) => {
      const snippet = options.toolSnippets[name];
      const header = `  - ${name}${snippet ? `: ${snippet}` : ''}`;
      const guidelines = (options.toolGuidelines[name] ?? []).map((rule) => `      - ${rule}`);
      return [header, ...guidelines].join('\n');
    });
    parts.push(`<available_tools>\n${lines.join('\n')}\n</available_tools>`);
  }

  if (options.contextFiles.length > 0) {
    const blocks = options.contextFiles
      .map((file) => `<context_file path="${file.path}">\n${file.content}\n</context_file>`)
      .join('\n');
    parts.push(`<project_context>\n${blocks}\n</project_context>`);
  }

  if (options.skills.length > 0) {
    const lines = options.skills.map(skillInstruction);
    parts.push(`<skills>\n${lines.join('\n')}\n</skills>`);
  }

  for (const [tag, content] of Object.entries(options.sections)) {
    if (content.trim()) {
      parts.push(`<${tag}>\n${content.trim()}\n</${tag}>`);
    }
  }

  if (options.appendSystemPrompt.trim()) {
    parts.push(options.appendSystemPrompt.trim());
  }

  return parts.join('\n\n');
}

export function registerSystemInstruction(pi: ExtensionAPI, permissionModes?: PermissionController, delegation?: DelegationRequests) {
  pi.on('before_agent_start', async (event, ctx) => {
    // Project config is repository content. Only inject its prompt when Pi marks
    // the current project as trusted; the core bi prompt always stays in place.
    const configured = ctx.isProjectTrusted() ? (await loadProjectConfig(event.systemPromptOptions.cwd)).systemPrompt : undefined;
    const scoped = activePathRules(ctx, permissionModes?.mode ?? 'default', configured?.pathRules);
    const routing = delegation?.instruction(event, ctx);
    const mode = permissionModes?.mode;
    const guidance = mode === 'plan'
      ? 'Investigate without changing project files. Use plan_note for the current session plan; implementation requires explicit approval.'
      : mode === 'bypassPermissions'
        ? 'Routine Honeycomb permission prompts are bypassed. Platform, host, and tool-integrity checks still apply; do not work around them.'
        : 'Tool calls are subject to the current permission gate and existing tool safety checks.';
    const instruction = permissionModes ? `\n\nCurrent permission mode: ${permissionModes.label}. ${guidance}` : '';
    return { systemPrompt: buildBiSystemPrompt(event.systemPromptOptions, configured?.additional, scoped) + instruction + (routing ? `\n\n${routing}` : '') };
  });
}
