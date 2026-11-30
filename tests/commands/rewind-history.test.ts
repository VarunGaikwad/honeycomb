import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerTools } from '../../src/extension/register-tools.ts';
import { createUndoJournal } from '../../src/tools/undo-journal.ts';

test('rewind history previews tracked operations by turn and is retired on branch changes', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'bi-rewind-history-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const commands = new Map<string, Function>(), tools = new Map<string, any>(), hooks = new Map<string, Function[]>();
  const pi = { registerCommand: (name: string, command: any) => commands.set(name, command.handler),
    registerTool: (tool: any) => tools.set(tool.name, tool), on: (event: string, hook: Function) => hooks.set(event, [...hooks.get(event) ?? [], hook]),
    registerFlag() {}, getActiveTools: () => [] };
  const panels: string[] = [];
  let confirms = 0;
  const permissions = { mode: 'default', prompter: { confirm: async () => { confirms++; return true; } } };
  registerTools(pi as never, permissions as never);
  const ctx = { cwd, hasUI: true, mode: 'tui', isIdle: () => true, isProjectTrusted: () => true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 's', getLeafId: () => 'b' }, ui: { notify() {}, custom: async (make: Function) => {
      const panel = make({ terminal: { rows: 26 } }, { fg: (_: string, s: string) => s }, {}, () => {});
      panels.push(panel.render(180).join('\n'));
    } },
  };
  const call = (name: string, args: object) => tools.get(name).execute('call', args, undefined, undefined, ctx);
  const emit = async (name: string) => { for (const handler of hooks.get(name) ?? []) await handler({ reason: 'startup' }, ctx); };
  await emit('session_start');
  await emit('turn_start');
  assert.equal((await call('write', { path: 'a.txt', content: 'SECRET body' })).isError, undefined);
  await emit('turn_end');
  await emit('turn_start');
  assert.equal((await call('write', { path: 'a.txt', content: 'new text' })).isError, undefined);
  assert.equal((await call('write', { path: 'other.txt', content: 'other' })).isError, undefined);
  await emit('turn_end');
  await mkdir(join(cwd, '.pi'));
  await writeFile(join(cwd, '.pi', 'permission-modes.json'), '{"deny":["read:other.txt"]}');
  await commands.get('rewind')!('history', ctx);
  assert.match(panels[0]!, /Turn 2 — 1 tracked operation\(s\), 1 visible file\(s\)/);
  assert.match(panels[0]!, /Turn 1 — 1 tracked operation/);
  await commands.get('rewind')!('history 2', ctx);
  assert.match(panels[1]!, /Modified: a\.txt/);
  assert.doesNotMatch(panels[1]!, /other\.txt|SECRET|new text/);
  assert.equal(await readFile(join(cwd, 'a.txt'), 'utf8'), 'new text');
  assert.equal(confirms, 0);
  await emit('session_tree');
  await commands.get('rewind')!('history', ctx);
  assert.match(panels[2]!, /No permitted recorded changes/);
});

test('a retired journal ignores records finishing with an old epoch', () => {
  const journal = createUndoJournal();
  const old = { workingDirectory: process.cwd(), sessionId: 'session', undoEpoch: 1, undoTurn: 1 };
  const record = { id: 'record', file: 'file.txt', before: null, afterHash: 'example' };
  journal.reset(1);
  journal.record(old, [record]);
  assert.equal([...journal.history(old)].length, 1);
  journal.reset(2);
  const current = { ...old, undoEpoch: 2 };
  journal.record(current, [{ ...record, id: 'current' }]);
  journal.record(old, [record]);
  assert.deepEqual([...journal.history(old)], []);
  assert.deepEqual([...journal.history(current)].map(item => item.id), ['current']);
});
