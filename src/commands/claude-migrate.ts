import { lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { permittedMetadataPath } from '../extension/permission-modes/metadata.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import { show } from './discovery.ts';

export function registerClaudeMigrationPreview(pi: ExtensionAPI, permissions: PermissionController): void {
  pi.registerCommand('claude-migrate', {
    description: 'Preview manual migration paths for user-owned Claude commands and skills',
    async handler(args, ctx) {
      if (!ctx.hasUI || !['tui', 'rpc'].includes(ctx.mode)) return;
      if (args.trim()) return ctx.ui.notify('Usage: /claude-migrate', 'warning');
      const mode = permissions.mode, session = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId();
      const current = () => !ctx.signal?.aborted && ctx.isIdle() && !ctx.hasPendingMessages() && ctx.isProjectTrusted() &&
        permissions.mode === mode && ctx.sessionManager.getSessionId() === session && ctx.sessionManager.getLeafId() === leaf;
      if (!current()) return ctx.ui.notify('Migration preview requires an idle, trusted session.', 'warning');
      const config = loadPermissionRules(ctx.cwd, () => {});
      if (config.invalid) return ctx.ui.notify('Migration preview is unavailable with invalid permission rules.', 'warning');
      const mayRead = (name: string, tool: 'ls' | 'read' = 'read') => permittedMetadataPath(ctx.cwd, mode, name, config.rules, tool);
      const entries: { source: string; destination: string }[] = [];
      let limited = false;
      for (const kind of ['commands', 'skills'] as const) {
        if (!current()) return;
        const root = mayRead(`.claude/${kind}`, 'ls')?.absolute;
        if (!root) continue;
        let visited = 0;
        try {
          if (!(await lstat(root)).isDirectory() || !mayRead(root, 'ls')) continue;
          for await (const entry of await opendir(root)) {
            if (!current()) return;
            if (visited++ >= 200 || entries.length >= 100) { limited = true; break; }
            let relative: string, destination: string;
            if (kind === 'commands') {
              if (!entry.isFile() || !/^[\w-]{1,64}\.md$/.test(entry.name)) continue;
              relative = entry.name;
              destination = `.pi/prompts/${entry.name}`;
            } else {
              if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.name)) continue;
              relative = `${entry.name}/SKILL.md`;
              destination = `.agents/skills/${relative}`;
            }
            const source = mayRead(path.join(root, relative));
            if (source && (await lstat(source.absolute).catch(() => undefined))?.isFile()) entries.push({ source: source.relative, destination });
          }
        } catch { /* Missing or unreadable folders have no entries to preview. */ }
      }
      if (!current()) return;
      const latest = loadPermissionRules(ctx.cwd, () => {});
      if (latest.invalid) return;
      const rows = entries.filter(({ source }) => permittedMetadataPath(ctx.cwd, mode, source, latest.rules) &&
        permittedMetadataPath(ctx.cwd, mode, source.startsWith('.claude/commands/') ? '.claude/commands' : '.claude/skills', latest.rules, 'ls'))
        .map(({ source, destination }) => `${source} → ${destination}`).sort();
      await show(ctx, 'Claude resource migration preview', [
        'Names only. Review and adapt your own files manually; nothing was read, copied, or executed.',
        'Review arguments, scripts and tool names. Do not import hooks or allowed-tools grants.',
        ...(rows.length ? rows : ['No permitted top-level commands or skill manifests found.']),
        ...(limited ? ['Preview reached its scan or entry limit.'] : []),
      ]);
    },
  });
}
