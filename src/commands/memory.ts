import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { decidePermission } from '../extension/permission-modes/policy.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import { MAX_MEMORY_NOTE, memoryPath, memoryRelativePath, readMemory, writeMemory } from '../tools/memory-store.ts';
import { show } from './discovery.ts';

export function registerMemoryCommands(pi: ExtensionAPI, permissions: PermissionController): void {
  let busy = false;
  let epoch = 0;
  let active: AbortController | undefined;
  const retire = () => { epoch++; active?.abort(); };
  pi.on('session_start', retire);
  pi.on('session_tree', retire);
  pi.on('session_shutdown', retire);

  async function run(args: string, ctx: ExtensionCommandContext, write: boolean) {
    if (ctx.mode !== 'tui' || !ctx.hasUI) return;
    const mode = permissions.mode, session = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId(), started = epoch;
    const current = () => started === epoch && !ctx.signal?.aborted && ctx.isProjectTrusted() &&
      ctx.isIdle() && !ctx.hasPendingMessages() && !['plan', 'dontAsk'].includes(mode) && permissions.mode === mode &&
      ctx.sessionManager.getSessionId() === session && ctx.sessionManager.getLeafId() === leaf;
    if (busy || !current()) return ctx.ui.notify('Memory requires an idle, trusted terminal outside Plan and No prompts modes.', 'warning');
    const input = args.trim();
    if (write && (!input || input.length > MAX_MEMORY_NOTE)) {
      return ctx.ui.notify(`Usage: /remember <note> (1–${MAX_MEMORY_NOTE} characters).`, 'warning');
    }
    if (!write && input && !/^[1-9][0-9]{0,2}$/.test(input)) return ctx.ui.notify('Usage: /memory [note-number]', 'warning');
    busy = true;
    const stop = active = new AbortController();
    const unsubscribe = permissions.subscribe(() => stop.abort());
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, stop.signal]) : stop.signal;
    try {
      const target = memoryPath(ctx.cwd);
      const allowed = () => {
        if (signal.aborted || !current() || memoryPath(ctx.cwd) !== target) return false;
        const { invalid, rules } = loadPermissionRules(ctx.cwd, () => {});
        const memory = decidePermission(mode, 'memory', write ? { action: 'append', content: input } : { action: 'read' }, ctx.cwd, rules);
        return !invalid && memory.action !== 'deny' && (write || memory.source !== 'rule' || memory.action === 'allow') &&
          decidePermission(mode, 'read', { path: target }, ctx.cwd, rules).action === 'allow' &&
          (!write || decidePermission(mode, 'write', { path: target, content: input }, ctx.cwd, rules).action !== 'deny');
      };
      if (!allowed()) return ctx.ui.notify('Memory access is not permitted by the current rules.', 'warning');
      const snapshot = await readMemory(ctx.cwd, target);
      if (!allowed()) return;
      if (!write) {
        if (!input) {
          const rows = snapshot.entries.map((note, i) => `${i + 1}. ${note.split(/\r?\n/)[0].slice(0, 160) || '(blank first line)'}`);
          await show(ctx, 'Project memory', rows.length ? ['Use /memory <number> to view a note.', ...rows] : ['No saved project notes.']);
        } else {
          const note = snapshot.entries[Number(input) - 1];
          if (note === undefined) return ctx.ui.notify('Memory note not found.', 'warning');
          const rows = note.slice(0, MAX_MEMORY_NOTE).split(/\r?\n/).flatMap(line => line.match(/.{1,160}/gu) ?? ['']);
          await show(ctx, `Project memory — note ${input}`, [
            ...rows.slice(0, 190), ...(note.length > MAX_MEMORY_NOTE || rows.length > 190 ? ['… Note preview truncated.'] : []),
          ]);
        }
        return;
      }
      if (!await permissions.prompter.confirm(ctx, 'Remember this project note?', `Append to ${memoryRelativePath} (local, plain text):\n\n${input}`, signal) || !allowed()) return;
      await writeMemory(ctx.cwd, snapshot, [...snapshot.entries, input], allowed);
      if (current()) ctx.ui.notify('Project memory note saved.', 'info');
    } catch {
      if (current()) ctx.ui.notify(write ? 'Memory note not saved: state was invalid, unsafe, full, or changed.' : 'Unable to read project memory safely.', 'warning');
    } finally { unsubscribe(); active = undefined; busy = false; }
  }

  pi.registerCommand('memory', { description: 'Browse local project memory without a model call', handler: (args, ctx) => run(args, ctx, false) });
  pi.registerCommand('remember', { description: 'Append a local project note after preview and confirmation', handler: (args, ctx) => run(args, ctx, true) });
}
