import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { decidePermission } from '../extension/permission-modes/policy.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import type { ProcessManager } from '../tools/execution.ts';
import { readTodos, todoMark, unmetDependencies } from '../tools/todo.ts';
import { jobLabel, showTasksPanel, type JobsView } from '../tui/tasks-panel.ts';
import { literal } from '../tui/text.ts';
import { readGoalState, goalStatusText } from './goal/state.ts';

export { readTodos, TODO_ENTRY } from '../tools/todo.ts';

interface JobsOptions {
  processManager: Pick<ProcessManager, 'listJobs' | 'get'>;
  permissions: Pick<PermissionController, 'mode'>;
}

function jobsForSession(ctx: ExtensionCommandContext, { processManager, permissions }: JobsOptions, sameLifetime: () => boolean): JobsView {
  const session = ctx.sessionManager.getSessionId();
  const leaf = ctx.sessionManager.getLeafId();
  const mode = permissions.mode;
  const current = () => sameLifetime() && !ctx.signal?.aborted && ctx.isIdle() && !ctx.hasPendingMessages() &&
    ctx.sessionManager.getSessionId() === session && ctx.sessionManager.getLeafId() === leaf && permissions.mode === mode;
  const canRead = (processId: string, rules: ReturnType<typeof loadPermissionRules>['rules']) =>
    decidePermission(mode, 'process', { processId }, ctx.cwd, rules).action === 'allow';
  return {
    current,
    list() {
      if (!current() || mode === 'plan') return;
      const config = loadPermissionRules(ctx.cwd, () => {});
      if (!config.invalid) return processManager.listJobs(session).filter(job => canRead(job.id, config.rules));
    },
    output(id) {
      if (!current()) return;
      const config = loadPermissionRules(ctx.cwd, () => {});
      if (!config.invalid && canRead(id, config.rules)) {
        const job = processManager.get(id, session);
        if (job?.background) return job.output;
      }
    },
  };
}

export function registerTasksCommand(pi: ExtensionAPI, options?: JobsOptions): void {
  let generation = 0;
  if (options) {
    const retire = () => { generation++; };
    pi.on?.('session_start', retire);
    pi.on?.('session_tree', retire);
    pi.on?.('session_shutdown', retire);
  }
  pi.registerCommand('tasks', {
    description: 'Show the current goal, todos and managed jobs without changing them',
    async handler(args, ctx) {
      if (!ctx.hasUI || (ctx.mode !== 'tui' && ctx.mode !== 'rpc')) return;
      if (!ctx.isIdle() || ctx.hasPendingMessages()) return ctx.ui.notify('Wait for the current run before opening /tasks.', 'warning');
      const input = args.trim();
      if (input && input !== 'jobs') return ctx.ui.notify('Usage: /tasks [jobs]', 'warning');
      const started = generation;
      const jobs = options && (ctx.mode === 'tui' || input === 'jobs') ? jobsForSession(ctx, options, () => generation === started) : undefined;
      if (input === 'jobs' && !jobs) return ctx.ui.notify('Managed jobs are unavailable.', 'warning');
      if (input === 'jobs' && ctx.mode === 'rpc') {
        const rows = jobs?.list()?.map(job => literal(jobLabel(job)));
        return ctx.ui.notify(rows === undefined ? 'Jobs unavailable in the current mode or rules.' :
          rows.join('\n').slice(0, 8000) || 'No jobs with permitted status in this session.', 'info');
      }
      const branch = ctx.sessionManager.getBranch();
      const goal = readGoalState(branch);
      const todos = readTodos(branch);
      const verification = goal?.verification;
      const evidence = verification && ['passed', 'failed', 'not_run'].includes(verification.status) && typeof verification.summary === 'string'
        ? `${verification.status.replace('_', ' ')} — ${literal(verification.summary.slice(0, 1000))}` : 'not reported';
      const rows = [
        ...(goal ? [literal(goalStatusText(goal), true), `Remaining in current budget: ${Math.max(0, goal.maxIterations - goal.iteration)}`, `Latest verification (agent-reported): ${evidence}`] : ['No saved goal.']),
        '', `Todos: ${todos.filter(todo => todo.done).length}/${todos.length} complete`,
        ...(todos.length ? todos.flatMap(todo => {
          const blocked = unmetDependencies(todo, todos);
          return [`${todoMark(todo)} ${literal(todo.text)}${blocked.length ? ' (blocked)' : ''}`,
            ...(todo.description ? [`    ${literal(todo.description)}`] : []),
            ...blocked.map(dep => `    Waiting for: ${literal(dep.text)}`)];
        }) : ['No todos on this branch.']),
      ].flatMap(row => row.split('\n'));
      if (ctx.mode !== 'tui') return ctx.ui.notify(rows.join('\n').slice(0, 8000), 'info');
      await showTasksPanel(ctx, rows, jobs, input === 'jobs');
    },
  });
}
