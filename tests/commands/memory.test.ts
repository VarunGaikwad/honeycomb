import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { registerMemoryCommands } from '../../src/commands/memory.ts';
import { createToolSystem } from '../../src/tools/index.ts';

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'bi-memory-command-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const state = join(cwd, '.pi', 'memory.json');
  const hooks = new Map<string, () => void>(), commands = new Map<string, any>();
  const notices: string[] = [], outputs: string[] = [], approvals: string[] = [];
  let approve = async () => false;
  const permissions = { mode: 'acceptEdits', subscribe: () => () => {}, prompter: {
    confirm: (_: unknown, title: string, message: string) => { approvals.push(`${title}\n${message}`); return approve(); },
  } };
  registerMemoryCommands({ on: (name: string, hook: () => void) => hooks.set(name, hook),
    registerCommand: (name: string, command: any) => commands.set(name, command.handler) } as never, permissions as never);
  const ctx = {
    cwd, mode: 'tui', hasUI: true, isIdle: () => true, isProjectTrusted: () => true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 's', getLeafId: () => 'b' },
    ui: { notify: (text: string) => notices.push(text), custom: async (make: any) => {
      outputs.push(make({ terminal: { rows: 20 } }, { fg: (_: string, text: string) => text }, {}, () => {}).render(140).join('\n'));
    } },
  };
  return { cwd, ctx, state, approvals, outputs, notices, approve: (fn: typeof approve) => { approve = fn; },
    run: (command: string, args = '', overrides = {}) => commands.get(command)(args, { ...ctx, ...overrides }),
    branchChange: () => hooks.get('session_tree')!(), permissions,
  };
}

test('/remember requires approval and shares the old memory file with /memory and the tool', async t => {
  const h = await fixture(t);
  await h.run('remember', 'do not save yet');
  await assert.rejects(readFile(h.state), { code: 'ENOENT' });
  assert.match(h.approvals[0]!, /do not save yet/);
  h.approve(async () => true);
  await h.run('remember', 'Run the fixture test\nFrom the root.');
  assert.deepEqual(JSON.parse(await readFile(h.state, 'utf8')), { entries: ['Run the fixture test\nFrom the root.'] });
  await h.run('memory');
  assert.match(h.outputs[0]!, /1\. Run the fixture test/);
  await h.run('memory', '1');
  assert.match(h.outputs[1]!, /From the root\./);
  const { dispatcher } = createToolSystem();
  const value = await dispatcher.dispatch({ name: 'memory', arguments: { action: 'read' } }, { workingDirectory: h.cwd, sessionId: 's' });
  assert.equal(value.output, 'Run the fixture test\nFrom the root.');
});

test('/remember refuses stale snapshots and scope changes; viewers honor backing read rules', async t => {
  const h = await fixture(t);
  const before = '{"entries":["before"]}';
  await mkdir(join(h.cwd, '.pi'));
  await writeFile(h.state, before);
  h.approve(async () => { await writeFile(h.state, '{"entries":["changed"]}'); return true; });
  await h.run('remember', 'unwanted');
  assert.equal(await readFile(h.state, 'utf8'), '{"entries":["changed"]}');
  assert.match(h.notices.at(-1)!, /not saved/);
  h.approve(async () => { h.branchChange(); return true; });
  await h.run('remember', 'stale');
  assert.doesNotMatch(await readFile(h.state, 'utf8'), /stale/);
  await h.run('memory', '', { isProjectTrusted: () => false });
  await writeFile(join(h.cwd, '.pi', 'permission-modes.json'), '{"deny":["read:*.pi*memory.json"]}');
  await h.run('memory');
  assert.deepEqual(h.outputs, []);
  assert.match(h.notices.at(-1)!, /not permitted/);
  h.permissions.mode = 'plan';
  await h.run('remember', 'blocked');
  assert.equal(h.approvals.length, 2);
});
