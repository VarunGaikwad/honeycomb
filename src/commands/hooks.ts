import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { decidePermission } from '../extension/permission-modes/policy.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import type { ProcessManager } from '../tools/execution.ts';
import { jobLabel } from '../tui/tasks-panel.ts';

/** A built-in notification only; repository settings cannot run code at lifecycle events. */
export function registerHooksCommand(pi: ExtensionAPI, permissions: PermissionController, jobs?: Pick<ProcessManager, 'onJobFinished'>): void {
  let unsubscribe: (() => void) | undefined;
  const clear = () => { unsubscribe?.(); unsubscribe = undefined; };
  pi.on('session_start', clear);
  pi.on('session_tree', clear);
  pi.on('session_shutdown', clear);
  pi.registerCommand('hooks', {
    description: 'View or toggle session-local background job completion notifications',
    async handler(args, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) return;
      const input = args.trim();
      if (!input) return ctx.ui.notify(`Job completion notifications: ${!jobs ? 'unavailable' : unsubscribe ? 'on' : 'off'}. Use /hooks jobs on|off.`, 'info');
      if (input === 'jobs off') { clear(); return ctx.ui.notify('Job completion notifications off.', 'info'); }
      if (input !== 'jobs on') return ctx.ui.notify('Usage: /hooks [jobs on|off]', 'warning');
      if (!jobs || !ctx.isProjectTrusted() || !ctx.isIdle() || ctx.hasPendingMessages() || ['plan', 'dontAsk'].includes(permissions.mode)) {
        return ctx.ui.notify('Job notifications require an idle, trusted terminal with managed jobs enabled, outside Plan and No prompts.', 'warning');
      }
      clear();
      const owner = ctx.sessionManager.getSessionId();
      unsubscribe = jobs.onJobFinished((session, job) => {
        if (owner !== session || ctx.sessionManager.getSessionId() !== owner || !ctx.isProjectTrusted() || ['plan', 'dontAsk'].includes(permissions.mode)) return;
        const config = loadPermissionRules(ctx.cwd, () => {});
        if (!config.invalid && decidePermission(permissions.mode, 'process', { processId: job.id }, ctx.cwd, config.rules).action === 'allow') {
          ctx.ui.notify(`Job ${jobLabel(job)} · /tasks jobs`, 'info');
        }
      });
      ctx.ui.notify('Job completion notifications on for this session branch.', 'info');
    },
  });
}
