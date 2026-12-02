import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPermissionModes } from '../../src/extension/permission-modes/index.ts';
import { rememberedShellCommand } from '../../src/extension/permission-modes/shell.ts';
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('session approval is exact, rechecks policy, and clears on branch change', async () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  createPermissionModes({ registerShortcut() {}, on(name: string, handler: any) { handlers.set(name, handler); } } as any);
  const gate = handlers.get('tool_call')!;
  let prompts = 0;
  const ctx = { cwd: process.cwd(), hasUI: true, ui: { select: async () => { prompts++; return 'Allow exact call for session'; } } };
  const call = { toolName: 'write', input: { path: 'unprotected.txt', content: 'one' } };
  assert.equal(await gate(call, ctx), undefined);
  assert.equal(await gate(call, ctx), undefined);
  assert.equal(prompts, 1);
  assert.equal(await gate({ ...call, input: { ...call.input, content: 'two' } }, ctx), undefined);
  assert.equal(prompts, 2);
  assert.equal((await gate({ ...call, input: { path: '.env', content: 'one' } }, ctx)).block, true);
  handlers.get('session_tree')!();
  assert.equal(await gate(call, ctx), undefined);
  assert.equal(prompts, 3);
  const command = { toolName: 'bash', input: { command: 'echo ok' } };
  assert.equal((await gate(command, ctx)).block, true);
});

test('remembered bash approval is exact, session scoped, and creates one-shot execution approval', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'bi-bash-approval-'));
  try {
    const handlers = new Map<string, (...args: any[]) => any>();
    const controller = createPermissionModes({ registerShortcut() {}, on(name: string, handler: any) { handlers.set(name, handler); } } as any);
    let session = 'one', prompts = 0, choice: string | undefined = 'Remember bash command for session';
    const ctx: any = { cwd, hasUI: true, isProjectTrusted: () => true,
      sessionManager: { getSessionId: () => session }, ui: { select: async (_title: string, options: string[]) => {
        prompts++; return options.includes(choice!) ? choice : 'Deny';
      }, notify() {} } };
    const gate = handlers.get('tool_call')!;
    const call = (command: string, toolCallId: string) => ({ toolName: 'bash', input: { command }, toolCallId });
    const first = call('echo hello', '1');
    assert.equal(await gate(first, ctx), undefined);
    assert.equal(controller.consumeCommitApproval('1', ctx, first.input, 'bash'), true);
    assert.equal(controller.consumeCommitApproval('1', ctx, first.input, 'bash'), false);
    const repeat = call('echo hello', '2');
    assert.equal(await gate(repeat, ctx), undefined);
    assert.equal(controller.consumeCommitApproval('2', ctx, repeat.input, 'bash'), true);
    assert.equal(prompts, 1);
    choice = 'Deny';
    assert.equal((await gate(call('echo changed', '3'), ctx)).block, true);
    assert.equal((await gate(call('echo hello && echo changed', '4'), ctx)).block, true);
    session = 'two';
    assert.equal((await gate(call('echo hello', '5'), ctx)).block, true);
    session = 'one';
    await mkdir(path.join(cwd, '.pi'));
    await writeFile(path.join(cwd, '.pi', 'permission-modes.json'), JSON.stringify({ ask: ['bash:echo hello'] }));
    assert.equal((await gate(call('echo hello', '6'), ctx)).block, true);
    await writeFile(path.join(cwd, '.pi', 'permission-modes.json'), JSON.stringify({ deny: ['bash:echo hello'] }));
    assert.equal((await gate(call('echo hello', '7'), ctx)).block, true);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('a cd chain remembers only its standalone command in the target directory', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'bi-bash-chain-'));
  try {
    const target = path.join(cwd, 'target');
    await mkdir(target);
    const handlers = new Map<string, (...args: any[]) => any>();
    const controller = createPermissionModes({ registerShortcut() {}, on(name: string, handler: any) { handlers.set(name, handler); } } as any);
    let prompts = 0, choice = 'Remember bash command for session';
    const ctx: any = { cwd, hasUI: true, isProjectTrusted: () => true, sessionManager: { getSessionId: () => 'session' },
      ui: { select: async (_title: string, options: string[]) => { prompts++; return options.includes(choice) ? choice : 'Deny'; }, notify() {} } };
    const gate = handlers.get('tool_call')!;
    const chain = { toolName: 'bash', input: { command: `cd ${target} && node test.js` }, toolCallId: 'chain' };
    assert.equal(await gate(chain, ctx), undefined);
    assert.equal(controller.consumeCommitApproval('chain', ctx, chain.input, 'bash'), true);
    choice = 'Deny';
    assert.equal((await gate({ ...chain, toolCallId: 'chain-again' }, ctx)).block, true);
    assert.equal((await gate({ toolName: 'bash', input: { command: 'node test.js' }, toolCallId: 'wrong-cwd' }, ctx)).block, true);
    ctx.cwd = target;
    const standalone = { toolName: 'bash', input: { command: 'node test.js' }, toolCallId: 'standalone' };
    assert.equal(await gate(standalone, ctx), undefined);
    assert.equal(controller.consumeCommitApproval('standalone', ctx, standalone.input, 'bash'), true);
    assert.equal(prompts, 3);
    await rename(target, path.join(cwd, 'old-target'));
    await mkdir(path.join(cwd, 'replacement'));
    await symlink(path.join(cwd, 'replacement'), target);
    assert.equal((await gate({ ...standalone, toolCallId: 'changed-cwd' }, ctx)).block, true);
    handlers.get('session_tree')!();
    assert.equal((await gate({ ...standalone, toolCallId: 'after-branch' }, ctx)).block, true);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('only a literal command or an absolute cd followed by a literal command can be remembered', () => {
  assert.deepEqual(rememberedShellCommand('node test.js', '/project'), { command: 'node test.js', cwd: '/project' });
  assert.deepEqual(rememberedShellCommand('cd /project && node test.js', '/other'), { command: 'node test.js', cwd: '/project' });
  for (const command of ['echo ok && node test.js', 'cd ../project && node test.js', 'cd /a/../project && node test.js', 'node $(echo test)', 'echo ok > file', 'echo ok # comment']) {
    assert.equal(rememberedShellCommand(command, '/project'), undefined, command);
  }
});
