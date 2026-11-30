import { lstatSync } from 'node:fs';
import path from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { PathRule } from '../config/path-rules.ts';
import { loadProjectConfig } from '../config/project.ts';
import { literal } from '../tui/text.ts';
import type { PermissionController } from './permission-modes/index.ts';
import { isProtectedWrite, isWithin, resolvePermissionPath } from './permission-modes/paths.ts';
import { decidePermission } from './permission-modes/policy.ts';
import { loadPermissionRules } from './permission-modes/rules.ts';

const SCOPE_ENTRY = 'bi.path-scope';

function pathScope(ctx: ExtensionContext): string | undefined {
  const entry = ctx.sessionManager.getBranch().findLast(item => item.type === 'custom' && item.customType === SCOPE_ENTRY);
  return entry?.type === 'custom' && typeof entry.data === 'string' ? entry.data : undefined;
}

function mayReadConfig(ctx: ExtensionContext, mode: string): boolean {
  if (!ctx.isProjectTrusted() || ctx.signal?.aborted) return false;
  try {
    const root = resolvePermissionPath(ctx.cwd, '.');
    const config = path.join(root, '.pi', 'config.json');
    if (resolvePermissionPath(root, config) !== config) return false;
    const stat = lstatSync(config);
    if (!stat.isFile() || stat.nlink !== 1) return false;
    const { invalid, rules } = loadPermissionRules(ctx.cwd, () => {});
    return !invalid && decidePermission(mode, 'read', { path: config }, ctx.cwd, rules).action === 'allow';
  } catch { return false; }
}

function scopedPath(ctx: ExtensionContext, target: string, mode: string): string | undefined {
  const name = target.replace(/\\/g, '/');
  if (!name || name.length > 4096 || name.startsWith('/') || /[:*?\p{Cc}]/u.test(name) || name.split('/').includes('..')) return;
  try {
    const root = resolvePermissionPath(ctx.cwd, '.');
    const file = path.resolve(root, name);
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (!relative || !isWithin(root, file) || isProtectedWrite(file) || relative.split('/').some(part => ['.pi', '.bi'].includes(part.toLowerCase())) ||
        resolvePermissionPath(root, file) !== file) return;
    const { invalid, rules } = loadPermissionRules(ctx.cwd, () => {});
    if (!invalid && decidePermission(mode, 'read', { path: file }, ctx.cwd, rules).action === 'allow') return relative;
  } catch { /* Invalid or changed targets do not grant a scope. */ }
}

function matchingRules(pathScope: string, rules: PathRule[]): PathRule[] {
  return rules.filter(rule => path.posix.matchesGlob(pathScope, rule.pattern));
}

export function activePathRules(ctx: ExtensionContext, mode: string, rules?: PathRule[]) {
  if (!rules?.length || !mayReadConfig(ctx, mode)) return;
  const target = pathScope(ctx);
  const scope = target && scopedPath(ctx, target, mode);
  if (scope) {
    const selected = matchingRules(scope, rules);
    if (selected.length) return { scope, rules: selected };
  }
}

export function registerScopedRulesCommand(pi: ExtensionAPI, permissions: PermissionController): void {
  pi.registerCommand('rules', {
    description: 'Show, select or clear the trusted path-rule scope on this session branch',
    async handler(args, ctx) {
      if (!ctx.hasUI || ctx.mode !== 'tui') return;
      if (!ctx.isIdle() || ctx.hasPendingMessages() || !ctx.isProjectTrusted()) {
        return ctx.ui.notify('Path rules require an idle, trusted terminal.', 'warning');
      }
      const input = args.trim();
      if (input === 'clear') {
        pi.appendEntry(SCOPE_ENTRY, null);
        return ctx.ui.notify('Path rule scope cleared on this branch.', 'info');
      }
      const mode = permissions.mode, session = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId();
      const current = () => ctx.isIdle() && !ctx.hasPendingMessages() && permissions.mode === mode &&
        ctx.sessionManager.getSessionId() === session && ctx.sessionManager.getLeafId() === leaf && mayReadConfig(ctx, mode);
      if (!current()) return ctx.ui.notify('No readable project config for path rules.', 'warning');
      const config = await loadProjectConfig(ctx.cwd);
      if (!current()) return;
      const rules = config.systemPrompt?.pathRules;
      if (!rules?.length) return ctx.ui.notify('No path rules configured in systemPrompt.pathRules.', 'info');
      const target = input || pathScope(ctx);
      if (!target) return ctx.ui.notify('No scope selected. Use /rules <relative-path> to opt in on this branch.', 'info');
      const scope = scopedPath(ctx, target, mode);
      if (!scope) return ctx.ui.notify('Path rule selection requires a permitted workspace-relative path.', 'warning');
      const selected = matchingRules(scope, rules);
      if (!selected.length) return ctx.ui.notify('No rules match this path; existing selection was not changed.', 'info');
      if (input) pi.appendEntry(SCOPE_ENTRY, scope);
      ctx.ui.notify(`Path scope: ${literal(scope)}. Matching rules: ${selected.map(rule => literal(rule.pattern)).join(', ')}.`, 'info');
    },
  });
}
