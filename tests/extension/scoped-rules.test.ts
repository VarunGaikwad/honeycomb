import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parsePathRules } from '../../src/config/path-rules.ts';
import { registerScopedRulesCommand } from '../../src/extension/scoped-rules.ts';
import { registerSystemInstruction } from '../../src/extension/system-instruction.ts';

const docs = { pattern: 'docs/**', instructions: 'Docs convention' };
const code = { pattern: 'src/**/*.ts', instructions: 'TypeScript convention' };

test('path rules require a bounded list of plain relative patterns and inline instructions', () => {
  assert.deepEqual(parsePathRules([docs, code]), [docs, code]);
  for (const pattern of ['/src/**', '../src/**', 'a/**.ts', 'src/[a]', 'x\\y', '']) {
    assert.equal(parsePathRules([{ pattern, instructions: 'rule' }]), undefined);
  }
  assert.equal(parsePathRules([docs, { ...code, exec: 'no' }]), undefined);
  assert.equal(parsePathRules([{ ...code, instructions: 'a'.repeat(2001) }]), undefined);
});

test('only a trusted, selected and permitted path adds matching rule text to the prompt', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'bi-scoped-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, '.pi'));
  await writeFile(join(cwd, '.pi', 'config.json'), JSON.stringify({ systemPrompt: { additional: 'Global convention', pathRules: [docs, code] } }));
  let branch: any[] = [], handler: any, build: any, trusted = true;
  const pi = { registerCommand: (_: string, command: any) => { handler = command.handler; },
    on: (_: string, fn: any) => { build = fn; },
    appendEntry: (customType: string, data: unknown) => branch.push({ type: 'custom', customType, data }) };
  const ctx = {
    cwd, hasUI: true, mode: 'tui', isIdle: () => true, hasPendingMessages: () => false, isProjectTrusted: () => trusted,
    sessionManager: { getSessionId: () => 's', getLeafId: () => 'b', getBranch: () => branch }, ui: { notify() {} },
  };
  registerScopedRulesCommand(pi as never, { mode: 'acceptEdits' } as never);
  registerSystemInstruction(pi as never);
  const prompt = async () => (await build({ systemPromptOptions: {
    cwd, selectedTools: [], hiddenTools: [], toolSnippets: {}, toolGuidelines: {}, contextFiles: [], skills: [], sections: {}, appendSystemPrompt: '',
  } }, ctx)).systemPrompt;
  assert.doesNotMatch(await prompt(), /TypeScript convention/);
  await handler('src/main.ts', ctx);
  assert.match(await prompt(), /Global convention/);
  assert.match(await prompt(), /TypeScript convention/);
  assert.doesNotMatch(await prompt(), /Docs convention/);
  await symlink(join(cwd, '.pi'), join(cwd, 'docs'), 'junction');
  for (const target of ['docs/unsafe.md', '../src/other.ts', 'unmatched.md']) await handler(target, ctx);
  assert.equal(branch.length, 1);
  trusted = false;
  assert.doesNotMatch(await prompt(), /Global convention|TypeScript convention/);
  trusted = true;
  await writeFile(join(cwd, '.pi', 'permission-modes.json'), '{"deny":["read:*.ts"]}');
  assert.doesNotMatch(await prompt(), /TypeScript convention/);
  await handler('clear', ctx);
  const next = branch;
  branch = [];
  assert.doesNotMatch(await prompt(), /TypeScript convention/);
  assert.equal(next[1].data, null);
});
