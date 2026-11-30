import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decidePermission } from '../../src/extension/permission-modes/policy.ts';
import { createToolSystem } from '../../src/tools/index.ts';

test('grep supports regex and filtered searches alongside literal queries', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'honeycomb grep '));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'a b.ts'), 'foo\nbar\nfoo|bar\nFOO\n-foo\n');
  await writeFile(path.join(cwd, 'view.tsx'), 'bar\n');
  await writeFile(path.join(cwd, 'other.md'), 'bar\n');
  const { dispatcher } = createToolSystem();
  const call = (args: Record<string, unknown>, signal?: AbortSignal) =>
    dispatcher.dispatch({ name: 'grep', arguments: args }, { workingDirectory: cwd, sessionId: 's', signal });
  assert.equal((await call({ query: 'foo|bar' })).output, 'a b.ts:3:foo|bar');
  assert.equal((await call({ query: 'foo|bar', path: 'a b.ts' })).output, 'a b.ts:3:foo|bar');
  const regex = await call({ pattern: '^(foo|bar)$', path: 'a b.ts' });
  assert.equal(regex.success, true, regex.error);
  assert.equal(regex.output, 'a b.ts:1:foo\na b.ts:2:bar');
  assert.deepEqual((await call({ pattern: '^bar$', glob: '*.{ts,tsx}' })).output?.split('\n').sort(),
    ['a b.ts:2:bar', 'view.tsx:1:bar']);
  assert.equal((await call({ pattern: '^bar$', type: 'md' })).output, 'other.md:1:bar');
  assert.equal((await call({ query: 'FoO|bAr', '-i': true })).output, 'a b.ts:3:foo|bar');
  assert.equal((await call({ pattern: '-foo' })).output, 'a b.ts:5:-foo');
  assert.deepEqual(await call({ pattern: 'absent' }), { success: true, output: '' });
  assert.match((await call({ pattern: '[' })).error ?? '', /regex|unclosed/i);
  assert.match((await call({ pattern: 'x', type: 'nonexistent-file-type' })).error ?? '', /type/i);
  for (const args of [{}, { query: 'a', pattern: 'b' }, { pattern: 'a', '-i': 'true' }, { query: 'a', flags: '--help' }]) {
    assert.equal((await call(args)).errorCode, 'INVALID_ARGUMENTS');
    assert.equal(decidePermission('default', 'grep', args, cwd).action, 'deny');
  }
  assert.equal(decidePermission('default', 'grep', { pattern: 'foo' }, cwd).action, 'ask');
  assert.equal(decidePermission('dontAsk', 'grep', { pattern: 'foo' }, cwd).action, 'deny');
  assert.match((await call({ pattern: 'foo', path: '..' })).error ?? '', /outside/);
  await symlink(os.tmpdir(), path.join(cwd, 'outside'), 'junction');
  assert.match((await call({ pattern: 'foo', path: 'outside' })).error ?? '', /outside/);
  await mkdir(path.join(cwd, '.pi'));
  await writeFile(path.join(cwd, '.pi', 'config.json'), '{"filesystem":{"maxGrepMatches":2}}');
  assert.match((await call({ pattern: '.', path: 'a b.ts' })).output ?? '', /^a b.ts:1:foo\na b.ts:2:bar\n\.\.\. Search stopped at the configured limit of 2 matches\.$/);
  assert.equal((await call({ pattern: '.' }, AbortSignal.abort())).errorCode, 'OPERATION_CANCELLED');
});

test('grep modes return filenames, matching line counts, and bounded context for literal and regex searches', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'honeycomb grep modes '));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'one.txt'), 'start\nneedle needle\nmiddle\nneedle\nfinish\nlast');
  await writeFile(path.join(cwd, 'two.txt'), 'start\nneedle\nfinish');
  await writeFile(path.join(cwd, 'zero.txt'), 'nothing');
  const { dispatcher } = createToolSystem();
  const call = (args: Record<string, unknown>) => dispatcher.dispatch({ name: 'grep', arguments: args }, { workingDirectory: cwd, sessionId: 's' });
  for (const search of [{ query: 'needle' }, { pattern: 'n[e]+dle' }]) {
    assert.deepEqual((await call({ ...search, output_mode: 'files_with_matches' })).output?.split('\n').sort(), ['one.txt', 'two.txt']);
    assert.deepEqual((await call({ ...search, output_mode: 'count' })).output?.split('\n').sort(), ['one.txt:2', 'two.txt:1']);
    assert.equal((await call({ ...search, path: 'one.txt', context: 1 })).output,
      'one.txt-1-start\none.txt:2:needle needle\none.txt-3-middle\none.txt:4:needle\none.txt-5-finish');
  }
  for (const bad of [{ output_mode: 'unknown' }, { context: 11 }, { context: -1 }, { context: 0.5 }, { context: 1, output_mode: 'count' }]) {
    const args = { query: 'needle', ...bad };
    assert.equal((await call(args)).errorCode, 'INVALID_ARGUMENTS');
    assert.equal(decidePermission('default', 'grep', args, cwd).action, 'deny');
  }
  await mkdir(path.join(cwd, '.pi'));
  await writeFile(path.join(cwd, '.pi', 'config.json'), '{"filesystem":{"maxGrepMatches":1}}');
  for (const search of [{ query: 'needle' }, { pattern: 'needle' }]) {
    assert.equal((await call({ ...search, path: 'one.txt', context: 1 })).output,
      'one.txt-1-start\none.txt:2:needle needle\none.txt-3-middle\n... Search stopped at the configured limit of 1 matches.');
    assert.equal((await call({ ...search, path: 'one.txt', output_mode: 'count' })).output,
      'one.txt:2\n... Search stopped at the configured limit of 1 files.');
  }
});

test('a missing rg leaves plain literal grep available', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'grep-offline-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const { dispatcher } = createToolSystem();
  const oldPath = process.env.PATH;
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  });
  process.env.PATH = cwd;
  process.env.PI_CODING_AGENT_DIR = cwd;
  await writeFile(path.join(cwd, '.hidden'), 'foo|bar');
  // A project-local executable is never the backend for a read tool.
  await writeFile(path.join(cwd, process.platform === 'win32' ? 'rg.exe' : 'rg'), '', { mode: 0o755 });
  const call = (args: Record<string, unknown>) =>
    dispatcher.dispatch({ name: 'grep', arguments: args }, { workingDirectory: cwd, sessionId: 's' });
  assert.equal((await call({ query: 'foo|bar' })).output, '.hidden:1:foo|bar');
  assert.match((await call({ pattern: 'foo|bar' })).error ?? '', /ripgrep.*required/);
  assert.match((await call({ query: 'foo|bar', type: 'ts' })).error ?? '', /ripgrep.*required/);
});

test('cancelling an active regex search terminates ripgrep', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'grep-cancel-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'workspace');
  const bin = path.join(base, 'bin');
  const pidFile = path.join(base, 'pid');
  await mkdir(cwd);
  await mkdir(bin);
  await writeFile(path.join(bin, 'rg'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  });
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  process.env.PI_CODING_AGENT_DIR = base;
  const { dispatcher } = createToolSystem();
  const controller = new AbortController();
  const pending = dispatcher.dispatch({ name: 'grep', arguments: { pattern: 'foo' } },
    { workingDirectory: cwd, sessionId: 's', signal: controller.signal });
  let pid = 0;
  for (let attempt = 0; attempt < 100 && !pid; attempt++) {
    try { pid = Number(await readFile(pidFile, 'utf8')); } catch { /* Waiting for the child to start. */ }
    if (!pid) await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(pid > 0);
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* Already terminated. */ } });
  controller.abort();
  assert.equal((await pending).errorCode, 'OPERATION_CANCELLED');
  for (let attempt = 0; attempt < 100; attempt++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('ripgrep remained running after cancellation');
});
