import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { registerClaudeMigrationPreview } from '../../src/commands/claude-migrate.ts';
import { registerDiscoveryCommands } from '../../src/commands/discovery.ts';
import { registerHooksCommand } from '../../src/commands/hooks.ts';
import { registerStatsCommand } from '../../src/commands/stats.ts';

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'honeycomb-local-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = join(await realpath(base), 'workspace');
  const rules = join(cwd, '.pi', 'permission-modes.json');
  await mkdir(join(cwd, '.pi'), { recursive: true });
  const hooks = new Map<string, Function>(), commands = new Map<string, Function>();
  const notices: string[] = [], panels: string[] = [];
  const pi = { registerCommand: (name: string, command: any) => commands.set(name, command.handler),
    on: (name: string, handler: Function) => hooks.set(name, handler), getActiveTools: () => [],
    sendUserMessage: () => assert.fail('local views must not call the model'), appendEntry: () => assert.fail('must not mutate transcript'),
  };
  const ctx = { cwd, hasUI: true, mode: 'tui', isIdle: () => true, isProjectTrusted: () => true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 'owner', getLeafId: () => 'leaf', getEntries: () => [] as object[], getSessionDir: () => join(base, 'logs') },
    ui: { notify: (msg: string) => notices.push(msg), custom: async (render: Function) => {
      panels.push(render({ terminal: { rows: 30 } }, { fg: (_: string, s: string) => s }, {}, () => {}).render(180).join('\n'));
    } },
  };
  return { ctx, cwd, rules, base: await realpath(base), hooks, notices, panels, pi: pi as never,
    run: (name: string, args: string, overrides?: object) => commands.get(name)!(args, { ...ctx, ...overrides }),
  };
}

test('/context details lists permitted instruction paths without disclosing bodies or outside paths', async t => {
  const f = await fixture(t);
  await writeFile(f.rules, '{"deny":["read:private.md"]}');
  registerDiscoveryCommands(f.pi, { mode: 'plan' } as never);
  await f.run('context', 'details', {
    mode: 'rpc', getContextUsage: () => ({ tokens: 12, contextWindow: 50 }),
    getSystemPromptOptions: () => ({ contextFiles: ['AGENTS.md', 'private.md', '../other.md', '.env.rules'].map(path => ({ path, content: 'sentinel hidden body' })) }),
  });
  assert.match(f.notices[0]!, /AGENTS\.md/);
  assert.match(f.notices[0]!, /not the exact context/);
  assert.doesNotMatch(f.notices[0]!, /sentinel|private\.md|other\.md|\.env\.rules/);
});

test('/claude-migrate previews allowed file mappings and never imports instructions or hooks', async t => {
  const f = await fixture(t);
  registerClaudeMigrationPreview(f.pi, { mode: 'acceptEdits' } as never);
  await mkdir(join(f.cwd, '.claude', 'commands'), { recursive: true });
  await mkdir(join(f.cwd, '.claude', 'skills', 'demo'), { recursive: true });
  await writeFile(join(f.cwd, '.claude', 'commands', 'example.md'), 'SECRET command body');
  await writeFile(join(f.cwd, '.claude', 'commands', 'no.md'), 'denied');
  await writeFile(join(f.cwd, '.claude', 'skills', 'demo', 'SKILL.md'), 'SECRET skill body');
  await writeFile(join(f.cwd, '.claude', 'settings.json'), 'no import');
  await symlink(join(f.cwd, '.claude', 'skills', 'demo'), join(f.cwd, '.claude', 'skills', 'linked'), 'junction');
  await writeFile(f.rules, '{"deny":["read:*no.md"]}');
  await f.run('claude-migrate', '');
  assert.match(f.panels[0]!, /\.claude\/commands\/example\.md → \.pi\/prompts\/example\.md/);
  assert.match(f.panels[0]!, /\.claude\/skills\/demo\/SKILL\.md → \.agents\/skills\/demo\/SKILL\.md/);
  assert.doesNotMatch(f.panels[0]!, /SECRET|no\.md|settings\.json|linked/);
  assert.equal(await readFile(join(f.cwd, '.claude', 'settings.json'), 'utf8'), 'no import');
  await assert.rejects(readFile(join(f.cwd, '.pi', 'prompts', 'example.md')), { code: 'ENOENT' });
});

test('job notification hook is opt-in, respects job policy and clears when leaving a branch', async t => {
  const f = await fixture(t);
  let listener: Function | undefined;
  registerHooksCommand(f.pi, { mode: 'default' } as never, {
    onJobFinished: fn => { listener = fn; return () => { listener = undefined; }; },
  });
  await f.run('hooks', '');
  assert.match(f.notices.at(-1)!, /off/);
  assert.equal(listener, undefined);
  await f.run('hooks', 'jobs on', { isProjectTrusted: () => false });
  assert.equal(listener, undefined);
  await f.run('hooks', 'jobs on');
  assert.ok(listener);
  const finish = listener as Function;
  finish('other', { id: 'foreign' });
  await writeFile(f.rules, '{"deny":["process:*denied*"]}');
  finish('owner', { id: 'denied' });
  finish('owner', { id: 'allowed', exited: { code: 0, signal: null }, output: 'SECRET' });
  assert.match(f.notices.at(-1)!, /Job Exited \(0\) — allowed/);
  assert.equal(f.notices.filter(row => row.startsWith('Job Exited')).length, 1);
  assert.ok(!f.notices.join('\n').includes('SECRET'));
  f.hooks.get('session_tree')!();
  assert.equal(listener, undefined);
});

test('/stats reads only selected recent logs after opt-in and emits aggregate usage without content', async t => {
  const f = await fixture(t);
  const dir = f.ctx.sessionManager.getSessionDir();
  await mkdir(dir);
  const note = { type: 'message', id: 'a', message: { role: 'user', content: 'SECRET from history' } };
  const used = { type: 'message', id: 'b', message: { role: 'assistant', provider: 'test', model: 'test', usage: { input: 40, output: 12, cacheRead: 8, cost: { total: 0.125 } } } };
  const log = (cwd: string) => [ { type: 'session', version: 3, cwd }, note, used ].map(value => JSON.stringify(value)).join('\n');
  await writeFile(join(dir, 'other.jsonl'), log(f.base));
  const good = join(dir, 'good.jsonl');
  await writeFile(good, log(f.cwd));
  await utimes(good, new Date(0), new Date(0));
  let confirm = false, asks = 0;
  const permissions = { mode: 'default', prompter: { confirm: async () => { asks++; return confirm; } } };
  registerStatsCommand(f.pi, permissions as never);
  await f.run('stats', 'recent 11');
  assert.equal(asks, 0);
  await f.run('stats', 'recent 2');
  assert.equal(asks, 1);
  assert.deepEqual(f.panels, []);
  confirm = true;
  await f.run('stats', 'recent 2');
  assert.match(f.panels[0]!, /Included 1 logs; skipped 1/);
  assert.match(f.panels[0]!, /48 tokens/);
  assert.match(f.panels[0]!, /\$0\.1250/);
  assert.doesNotMatch(f.panels[0]!, /SECRET|\.jsonl/);
  await writeFile(f.rules, '{"deny":["session_stats:*good.jsonl"]}');
  await f.run('stats', 'recent 2');
  assert.match(f.panels[1]!, /Included 0 logs; skipped 2/);
  await f.run('stats', '', { mode: 'rpc', sessionManager: { ...f.ctx.sessionManager, getEntries: () => [used, note] } });
  assert.match(f.notices.at(-1)!, /Prompts: 1/);
  assert.doesNotMatch(f.notices.at(-1)!, /SECRET/);
});
