import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { registerTasksCommand } from '../../src/commands/tasks.ts';

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'bi-jobs-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, '.pi'));
  const rules = join(cwd, '.pi', 'permission-modes.json');
  let handler: any;
  const reads: string[] = [], notices: string[] = [], hooks = new Map<string, () => void>();
  const permissions = { mode: 'acceptEdits' };
  registerTasksCommand({ registerCommand: (_name: string, command: any) => { handler = command.handler; },
    on: (event: string, hook: () => void) => hooks.set(event, hook) } as never, {
    permissions: permissions as never,
    processManager: {
      listJobs: id => {
        assert.equal(id, 'session-1');
        return [{ id: 'allowed' }, { id: 'denied', exited: { code: 1, signal: null } }];
      },
      get: (id, owner) => {
        assert.equal(owner, 'session-1');
        reads.push(id);
        return { background: true, output: '\x1b[2Jcaptured\n' + 'x'.repeat(8100) } as never;
      },
    },
  });
  let panel: any, closed = false;
  const ctx = {
    cwd, hasUI: true, isIdle: () => true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 'session-1', getLeafId: () => 'main', getBranch: () => [] },
    ui: {
      custom: async (render: any) => { panel = render({ terminal: { rows: 20 }, requestRender() {} }, { fg: (_: string, s: string) => s }, { matches: (a: string, b: string) => a === b }, () => { closed = true; }); },
      notify: (text: string) => notices.push(text),
    },
  };
  return {
    rules, permissions, reads, notices,
    switchBranch: () => hooks.get('session_tree')!(),
    run: (args: string, mode = 'tui') => handler(args, { ...ctx, mode }),
    press: (input: string) => panel.handleInput(input),
    render: () => panel.render(150).join('\n'),
    closed: () => closed,
  };
}

test('/tasks jobs shows permitted status and loads a bounded literal preview on demand', async t => {
  const f = await fixture(t);
  await writeFile(f.rules, '{"deny":["process:*denied*"]}');
  await f.run('');
  assert.match(f.render(), /Goals & todos/);
  f.press('tui.input.tab');
  assert.match(f.render(), /Running — allowed/);
  assert.doesNotMatch(f.render(), /denied|captured/);
  assert.deepEqual(f.reads, []);
  f.press('tui.select.confirm');
  assert.match(f.render(), /\\u001b\[2Jcaptured/);
  assert.match(f.render(), /Preview limited to 8000/);
  assert.deepEqual(f.reads, ['allowed']);
  f.switchBranch();
  assert.doesNotMatch(f.render(), /captured/);
  f.press('tui.select.cancel');
  assert.equal(f.closed(), true);
});

test('/tasks jobs rechecks policy before opening output and never sends output to RPC', async t => {
  const f = await fixture(t);
  await f.run('jobs');
  assert.match(f.render(), /Exited \(1\) — denied/);
  await writeFile(f.rules, '{"ask":["process:*allowed*"]}');
  f.press('tui.select.confirm');
  assert.match(f.render(), /no longer available/);
  assert.deepEqual(f.reads, []);
  await f.run('jobs', 'rpc');
  assert.doesNotMatch(f.notices.at(-1)!, /allowed|captured/);
  assert.match(f.notices.at(-1)!, /Exited \(1\) — denied/);
  f.permissions.mode = 'plan';
  await f.run('jobs', 'rpc');
  assert.match(f.notices.at(-1)!, /Jobs unavailable/);
});
