import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPermissionModes } from '../../src/extension/permission-modes/index.ts';
import { decidePermission } from '../../src/extension/permission-modes/policy.ts';
import { registerTools } from '../../src/extension/register-tools.ts';
import { createExecutionTools, ProcessManager } from '../../src/tools/execution.ts';
import { availableShellTool, executionShells } from '../../src/tools/shells.ts';

test('registry and active-tool filtering use the same shell selection', () => {
  const ps = { shell: 'pwsh.exe', args: [] };
  const sh = { shell: 'bash.exe', args: ['-c'] };
  for (const shells of [{ powershell: ps }, { bash: sh }, { bash: sh, powershell: ps }, {}]) {
    const { tools } = createExecutionTools(new ProcessManager(undefined, shells));
    for (const name of ['bash', 'powershell', 'background', 'terminal']) {
      assert.equal(tools.some(tool => tool.name === name), availableShellTool(name, shells));
    }
    assert.equal(tools.some(tool => tool.name === 'bash'), !!shells.bash);
    assert.equal(tools.some(tool => tool.name === 'powershell'), !!shells.powershell);
    if (shells.bash || shells.powershell) {
      assert.match(tools.find(tool => tool.name === 'background')!.description, shells.powershell ? /powershell/i : /bash/i);
    }
  }
});

const native = process.platform === 'win32' && !!executionShells().powershell;
test('approved PowerShell runs in the workspace with Unicode output and an exact exit code', { skip: !native }, async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'honeycomb shell 日本 '));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const tools = new Map<string, any>(), events = new Map<string, Function[]>();
  let choice = 'Deny', prompts = 0;
  const pi = {
    registerTool(def: any) { tools.set(def.name, def); }, registerFlag() {}, registerCommand() {}, registerShortcut() {},
    on(name: string, hook: Function) { events.set(name, [...events.get(name) ?? [], hook]); },
  } as any;
  const controller = createPermissionModes(pi);
  registerTools(pi, controller);
  t.after(() => { for (const hook of events.get('session_shutdown')!) hook({ reason: 'quit' }); });
  const ctx = { cwd, hasUI: true, sessionManager: { getSessionId: () => 'owner' },
    ui: { select: async () => { prompts++; return choice; }, confirm: () => assert.fail('duplicate confirmation') } };
  const args = { command: "(Get-Location).Path\n[Console]::WriteLine('蜂 \"quoted\"')\nexit 17" };
  const gate = (id: string) => events.get('tool_call')![0]({ toolName: 'powershell', toolCallId: id, input: args }, ctx);
  const run = (name: string, id: string, input = args) => tools.get(name).execute(id, input, undefined, undefined, ctx);
  assert.equal((await gate('denied')).block, true);
  assert.equal((await run('powershell', 'denied')).isError, true);
  choice = 'Allow once';
  assert.equal(await gate('changed'), undefined);
  assert.equal((await run('powershell', 'changed', { command: 'exit 0' })).isError, true);
  assert.equal(await gate('other-tool'), undefined);
  assert.equal((await run('background', 'other-tool')).isError, true);
  assert.equal(await gate('approved'), undefined);
  const result = await run('powershell', 'approved');
  assert.equal(result.details.metadata.exitCode, 17);
  assert.ok(result.content[0].text.includes(cwd));
  assert.ok(result.content[0].text.includes('蜂 "quoted"'));
  assert.equal((await run('powershell', 'approved')).isError, true);
  assert.equal(prompts, 4);
  for (const name of ['powershell', 'background', 'terminal']) {
    for (const mode of ['plan', 'dontAsk']) assert.equal(decidePermission(mode, name, args, cwd).action, 'deny');
    assert.equal(decidePermission('bypassPermissions', name, { command: 'pwd' }, cwd).action, 'allow');
    assert.equal(decidePermission('default', name, args, cwd, { deny: ['powershell:*'] }).action, 'deny');
  }
});

test('Windows PowerShell fallback and direct Node execution preserve code and exit status', { skip: !native }, async t => {
  const executable = path.join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const manager = new ProcessManager(undefined, { powershell: { shell: executable, args: [] } });
  t.after(() => manager.clear());
  const { tools } = createExecutionTools(manager);
  const context = { workingDirectory: process.cwd(), sessionId: 'owner', confirmCommand: async () => true };
  const ps = await tools.find(tool => tool.name === 'powershell')!.execute({ command: "[Console]::Write('蜂'); exit 7" }, context);
  assert.equal(ps.output, '蜂');
  assert.equal(ps.metadata?.exitCode, 7);
  const js = await tools.find(tool => tool.name === 'run_code')!.execute({ code: 'console.log("it\'s \\"quoted\\" 蜂")' }, context);
  assert.equal(js.success, true);
  assert.equal(js.output?.trim(), 'it\'s "quoted" 蜂');
});

test('Windows manager cleanup terminates a running shell and its child', { skip: !native, timeout: 20000 }, async t => {
  const manager = new ProcessManager();
  const command = "$p = Start-Process -WindowStyle Hidden -FilePath (Get-Process -Id $PID).Path -ArgumentList '-NoProfile -Command Start-Sleep 60' -PassThru\n[Console]::WriteLine($p.Id)\nStart-Sleep 60";
  const { process: managed } = manager.start(command, { workingDirectory: process.cwd(), sessionId: 'owner' });
  t.after(() => manager.clear());
  const [chunk] = await once(managed.child.stdout!, 'data');
  const pid = Number(chunk.toString().trim());
  assert.ok(Number.isInteger(pid) && pid > 0);
  t.after(() => { try { process.kill(pid); } catch { /* Already terminated. */ } });
  process.kill(pid, 0);
  const closed = once(managed.child, 'close');
  manager.clear();
  await closed;
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});
