import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { permittedMetadataPath } from '../extension/permission-modes/metadata.ts';
import { decidePermission } from '../extension/permission-modes/policy.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import type { UndoJournal } from '../tools/undo-journal.ts';
import { show } from './discovery.ts';

/** Inspect only recorded metadata. This never promises that an older entry can be restored. */
export async function showRewindHistory(ctx: ExtensionCommandContext, permissions: PermissionController, journal: UndoJournal, undoEpoch: number, turn?: number) {
  const mode = permissions.mode;
  if (['plan', 'dontAsk'].includes(mode)) return ctx.ui.notify('Rewind history is unavailable in Plan and No prompts modes.', 'warning');
  const config = loadPermissionRules(ctx.cwd, () => {});
  if (config.invalid || decidePermission(mode, 'undo', {}, ctx.cwd, config.rules).action === 'deny') {
    return ctx.ui.notify('Rewind history is not permitted by the current rules.', 'warning');
  }
  const groups = new Map<number, Map<string, Set<string>>>();
  const changes: string[] = [];
  let visited = 0, limited = false;
  for (const item of journal.history({ workingDirectory: ctx.cwd, sessionId: ctx.sessionManager.getSessionId(), undoEpoch })) {
    if (visited++ >= 200) { limited = true; break; }
    const file = permittedMetadataPath(ctx.cwd, mode, item.file, config.rules);
    if (!file) continue;
    const index = item.turn ?? 0;
    let ops = groups.get(index);
    if (!ops) { ops = new Map(); groups.set(index, ops); }
    let files = ops.get(item.id);
    if (!files) { files = new Set(); ops.set(item.id, files); }
    files.add(file.relative);
    if (index === turn && changes.length < 150) changes.push(`${item.created ? 'Created' : 'Modified'}: ${file.relative}`);
  }
  const rows = turn === undefined ? Array.from(groups, ([index, ops]) =>
    `Turn ${index}${index === 0 ? ' (unattributed)' : ''} — ${ops.size} tracked operation(s), ${new Set([...ops.values()].flatMap(files => [...files])).size} visible file(s)`) : changes;
  await show(ctx, turn === undefined ? 'Rewind history' : `Recorded changes — turn ${turn}`, [
    ...(rows.length ? rows : ['No permitted recorded changes.']),
    ...(limited || changes.length === 150 ? ['Preview reached its entry limit.'] : []),
    ...(turn === undefined && rows.length ? ['Use /rewind history <turn> to preview paths.'] : []),
    'Preview only. /rewind restores the latest eligible operation; /tree navigates the conversation.',
  ]);
}
