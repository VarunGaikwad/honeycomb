import { constants } from 'node:fs';
import { lstat, open, opendir } from 'node:fs/promises';
import path from 'node:path';
import { parseSessionEntries, type ExtensionAPI, type SessionEntry } from '@earendil-works/pi-coding-agent';
import type { PermissionController } from '../extension/permission-modes/index.ts';
import { permittedMetadataPath } from '../extension/permission-modes/metadata.ts';
import { isProtectedWrite, isWithin, resolvePermissionPath } from '../extension/permission-modes/paths.ts';
import { decidePermission } from '../extension/permission-modes/policy.ts';
import { loadPermissionRules } from '../extension/permission-modes/rules.ts';
import { footerStats } from '../tui/footer-stats.ts';
import { show } from './discovery.ts';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SCAN = 300;
const number = (value: number) => Number.isFinite(value) && value >= 0 ? value : 0;
type Totals = { prompts: number; input: number; output: number; cost: number };

function totals(entries: SessionEntry[]): Totals {
  const usage = footerStats(entries);
  return { prompts: usage.prompts, input: number(usage.input), output: number(usage.output), cost: number(usage.cost) };
}

function rows(value: Totals): string[] {
  return [`Prompts: ${value.prompts}`, `Recorded input (including cache): ${value.input} tokens`, `Recorded output: ${value.output} tokens`,
    `Estimated cost: $${value.cost.toFixed(4)} where reported (not provider billing or quota).`];
}

async function loadSessionStats(file: string, project: string, canRead: (path: string) => boolean): Promise<Totals | undefined> {
  try {
    if (!canRead(file)) return;
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) return;
      const bytes = Buffer.alloc(stat.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const n = (await handle.read(bytes, length, bytes.length - length, length)).bytesRead;
        if (!n) break;
        length += n;
      }
      if (length !== stat.size || !canRead(file)) return;
      const entries = parseSessionEntries(bytes.toString('utf8', 0, length));
      const header = entries[0];
      if (header?.type !== 'session' || typeof header.cwd !== 'string' || path.relative(project, header.cwd) !== '') return;
      return totals(entries.slice(1) as SessionEntry[]);
    } finally { await handle.close(); }
  } catch { /* Do not show session contents or raw I/O/parse errors. */ }
}

export function registerStatsCommand(pi: ExtensionAPI, permissions: PermissionController): void {
  let generation = 0;
  const retire = () => { generation++; };
  pi.on('session_start', retire);
  pi.on('session_tree', retire);
  pi.on('session_shutdown', retire);
  pi.registerCommand('stats', {
    description: 'Summarize recorded local model usage for this session or a few recent logs',
    async handler(args, ctx) {
      if (!ctx.hasUI || !['rpc', 'tui'].includes(ctx.mode)) return;
      const input = args.trim();
      if (!input) {
        const config = loadPermissionRules(ctx.cwd, () => {});
        // The current view uses in-memory metadata only, but honors explicit ask/deny rules.
        if (config.invalid || decidePermission('default', 'session_stats', { action: 'current' }, ctx.cwd, config.rules).source === 'rule') {
          return ctx.ui.notify('Session stats are restricted by the current rules.', 'warning');
        }
        return show(ctx, 'Current session usage', rows(totals(ctx.sessionManager.getEntries())));
      }
      const match = /^recent\s+([1-9]|10)$/.exec(input);
      if (!match) return ctx.ui.notify('Usage: /stats [recent <1–10>]', 'warning');
      const mode = permissions.mode, started = generation, id = ctx.sessionManager.getSessionId(), leaf = ctx.sessionManager.getLeafId();
      const dir = ctx.sessionManager.getSessionDir(), count = Number(match[1]);
      const current = () => started === generation && ctx.mode === 'tui' && ctx.isProjectTrusted() && ctx.isIdle() &&
        !ctx.hasPendingMessages() && !ctx.signal?.aborted && !['plan', 'dontAsk'].includes(mode) && permissions.mode === mode &&
        ctx.sessionManager.getSessionId() === id && ctx.sessionManager.getLeafId() === leaf && ctx.sessionManager.getSessionDir() === dir;
      const allowed = () => {
        if (!current()) return false;
        const config = loadPermissionRules(ctx.cwd, () => {});
        return !config.invalid && decidePermission(mode, 'session_stats', { action: 'recent', count }, ctx.cwd, config.rules).action !== 'deny';
      };
      if (!allowed() || !path.isAbsolute(dir)) return ctx.ui.notify('Recent stats require a permitted, idle, trusted terminal session outside Plan and No prompts.', 'warning');
      const confirm = await permissions.prompter.confirm(ctx, 'Read recent local Pi session logs?',
        `Summarize up to ${count} recent logs for this workspace from Pi's active session directory. No transcript content is shown or sent.`);
      if (!confirm || !allowed()) return;
      try {
        const root = resolvePermissionPath(ctx.cwd, '.');
        if (isProtectedWrite(dir) || resolvePermissionPath(dir, '.') !== dir || !(await lstat(dir)).isDirectory()) {
          return ctx.ui.notify('Recent stats require a non-symlinked Pi session directory.', 'warning');
        }
        const canRead = (file: string) => {
          if (!allowed() || resolvePermissionPath(dir, file) !== file || isProtectedWrite(file) || path.dirname(file) !== dir) return false;
          const config = loadPermissionRules(ctx.cwd, () => {});
          return !config.invalid && decidePermission(mode, 'session_stats', { action: 'recent', path: file }, ctx.cwd, config.rules).action !== 'deny' &&
            (!isWithin(root, file) || !!permittedMetadataPath(ctx.cwd, mode, file, config.rules));
        };
        const candidates: { file: string; updated: number }[] = [];
        let visited = 0, skipped = 0;
        for await (const entry of await opendir(dir)) {
          if (!current()) return;
          if (visited++ === MAX_SCAN) return ctx.ui.notify(`Session directory exceeds the safe scan limit (${MAX_SCAN} entries).`, 'warning');
          if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
          const file = path.join(dir, entry.name);
          const stat = await lstat(file).catch(() => undefined);
          if (stat?.isFile() && stat.nlink === 1) candidates.push({ file, updated: stat.mtimeMs });
        }
        candidates.sort((a, b) => b.updated - a.updated || a.file.localeCompare(b.file));
        const summary: Totals = { prompts: 0, input: 0, output: 0, cost: 0 };
        let included = 0;
        // Do not backfill arbitrarily far into the log directory after a skipped entry.
        for (const { file } of candidates.slice(0, count)) {
          if (!allowed()) return;
          const stat = await loadSessionStats(file, ctx.cwd, canRead);
          if (!stat) { skipped++; continue; }
          included++;
          for (const key of ['prompts', 'input', 'output', 'cost'] as const) summary[key] += stat[key];
        }
        if (allowed()) await show(ctx, 'Recent local session usage', [
          `Included ${included} logs; skipped ${skipped} unsafe, oversized, malformed or other-workspace logs.`, ...rows(summary),
          'Includes saved branches. Forked or cloned logs may count shared history twice.',
        ]);
      } catch { if (current()) ctx.ui.notify('Unable to read local session statistics safely.', 'warning'); }
    },
  });
}
