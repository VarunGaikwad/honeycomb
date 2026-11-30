import assert from 'node:assert/strict';
import { link, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createPermissionModes } from '../../src/extension/permission-modes/index.ts';
import { decidePermission } from '../../src/extension/permission-modes/policy.ts';
import { registerTools } from '../../src/extension/register-tools.ts';
import { createToolSystem } from '../../src/tools/index.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOfoAAAAASUVORK5CYII=';

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'bi-image-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'pixel.png'), Buffer.from(png, 'base64'));
  return cwd;
}

test('image read uses typed bytes and refuses fake, oversized, linked and ranged image inputs', async t => {
  const cwd = await fixture(t);
  await writeFile(path.join(cwd, 'fake.jpg'), 'not an image');
  await writeFile(path.join(cwd, 'large.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
  const bigHeader = Buffer.from(png, 'base64');
  bigHeader.writeUInt32BE(5000, 16);
  await writeFile(path.join(cwd, 'dimensions.png'), bigHeader);
  await writeFile(path.join(cwd, '.env.png'), Buffer.from(png, 'base64'));
  const { dispatcher } = createToolSystem();
  const read = (file: string, args = {}) => dispatcher.dispatch({ name: 'read', arguments: { path: file, ...args } }, { workingDirectory: cwd, sessionId: 'image' });
  const first = await read('pixel.png');
  assert.deepEqual(first.image, { type: 'image', mimeType: 'image/png', data: png });
  assert.match(first.output!, /1 × 1/);
  assert.doesNotMatch(first.output!, /iVBOR/);
  assert.equal((await read('pixel.png', { limit: 1 })).success, false);
  for (const file of ['fake.jpg', 'large.png', 'dimensions.png', '.env.png', '../pixel.png']) {
    const bad = await read(file);
    assert.equal(bad.success, false, file);
    assert.equal(bad.image, undefined);
  }
  await link(path.join(cwd, 'pixel.png'), path.join(cwd, 'hardlink.png'));
  assert.equal((await read('hardlink.png')).success, false);
  assert.equal(decidePermission('dontAsk', 'read', { path: 'pixel.png' }, cwd).action, 'deny');
  assert.equal(decidePermission('default', 'read', { path: 'pixel.png' }, cwd, { deny: ['read:*.png'] }).action, 'deny');
});

test('Pi bridges PNGs as image blocks only after one-shot approval with a trusted vision model', async t => {
  const cwd = await fixture(t);
  const hooks = new Map<string, Function[]>(), tools = new Map<string, any>();
  const pi = { on: (name: string, fn: Function) => hooks.set(name, [...hooks.get(name) ?? [], fn]),
    registerTool: (tool: any) => tools.set(tool.name, tool), registerCommand() {}, registerShortcut() {}, registerFlag() {},
    getActiveTools: () => ['read'], setActiveTools() {} };
  const permissions = createPermissionModes(pi as never);
  registerTools(pi as never, permissions);
  let trusted = false, decision = 'Allow once';
  const prompts: string[] = [];
  const ctx = { cwd, hasUI: true, mode: 'rpc', isProjectTrusted: () => trusted, model: { input: ['text', 'image'] },
    sessionManager: { getSessionId: () => 'same' }, ui: { notify() {}, select: async (message: string) => { prompts.push(message); return decision; } } };
  const args = { path: 'pixel.png' };
  const gate = () => hooks.get('tool_call')![0]!({ toolName: 'read', input: args, toolCallId: 'image' }, ctx);
  const execute = () => tools.get('read').execute('image', args, undefined, undefined, ctx);
  assert.equal((await gate()).block, true);
  assert.equal(prompts.length, 0);
  trusted = true;
  assert.equal((await execute()).isError, true);
  decision = 'Deny';
  assert.equal((await gate()).block, true);
  decision = 'Allow once';
  assert.equal(await gate(), undefined);
  const approved = await execute();
  assert.equal(approved.content.find((block: any) => block.type === 'image').data, png);
  assert.equal(approved.structuredContent.data, png);
  assert.equal((await execute()).isError, true);
  assert.match(prompts.at(-1)!, /provider/);
  assert.equal(await gate(), undefined);
  for (const fn of hooks.get('session_tree')!) await fn({ reason: 'navigate' }, ctx);
  assert.equal((await execute()).isError, true);
  ctx.model.input = ['text'];
  assert.equal((await gate()).block, true);
});
